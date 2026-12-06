# DATA audit: state, persistence and business rules (ShikshaFlow)

Scripts are in `/tmp/claude-0/s/020875640366/scratchpad/audit/data/`.
- Vitest (real source, imported by absolute path): `TZ=<zone> ./run.sh <file>` runs `xlsx.audit.test.ts`, `xlsxdate.audit.test.ts`, `logic.audit.test.ts` and `audit.audit.test.ts`. `setup.ts` supplies an in-memory localStorage with a configurable quota.
- Playwright against `npx vite preview --port 4176` (the built `dist/`): `node pN_*.cjs`, with helpers in `pw.cjs` and test files made by `mkfiles.cjs`.
- Each run started from a fresh browser context, which seeds the demo staff and classes on first load. The preview server has been stopped.

## 1. Verified working

| Feature | How verified | Result |
|---|---|---|
| localStorage keys | `p1_fresh.cjs` lists keys and sizes after first load | 17 `shikshaflow.*` keys. 6A uses about 10.4k chars for the workbook and about 8.8k for 10 days of history; the legacy `workbook.v1` duplicates the active class (10.4k) |
| Corrupt or wrongly typed values are rejected on read | `logic.audit.test.ts` "storage: corrupt" | Corrupt classList gives `[]`; a workbook with a null row gives `null`; bad settings types fall back to defaults; invalid statuses are dropped |
| Recovery from a corrupt active-class workbook | `p11_corrupt.cjs` cuts `class.6A.v1` in half and reloads | The app falls back to the legacy `workbook.v1` mirror and rewrites the class key. No crash and no page errors |
| Offline sync is simulated and sends nothing | `p1`, `p3` record every non-localhost request during login and two attendance saves | `external requests: []`. `useShikshaStore.ts:377-398` only flips `synced:true` after 1.1 s. The UI says "Sync simulated" / "Saved on this phone" (`SmsExportsPanel.tsx:309-331`) and the README (l.206, 251) says the same |
| Attendance %, streaks, 75% rule and below-pass on demo data | `logic.audit.test.ts` compares hand-computed values with `attendanceFor` and `computeRisks` (demo built for Mon 2026-12-07) | All match. Ravi 8P/2A 80% streak 2; Ganesh 7/3 70% streak 3; Imran 5/5 50%; Lokesh 2 subjects below 7/20. The hand lists for <75% and below-pass equal the code's. MDM `Total_Present` matches history on all 10 days |
| Divide-by-zero, empty class, mid-month joiner | same file | `pct:null` when nothing is recorded; empty workbook gives zero totals; a joiner is only counted on the days they have marks |
| Sundays skipped in demo history | `previousSchoolDays` in all 3 TZs | No Sundays generated |
| Day boundary in 3 time zones | `logic.audit.test.ts` with TZ=UTC, Asia/Kolkata, America/Los_Angeles | `todayISO` and `atDate` use local wall-clock time correctly. Excel serial dates go through UTC math (`dates.ts:38-42`) and are the same in every TZ |
| Future dates blocked (UI) | `VoiceHub.tsx:359-360`, `SheetViewer.tsx:428-429` | `max=today` plus a `<= today` check. Voice cannot set a date (`agent/query.ts` is read-only). The store's `selectAttendanceDate` itself does not check (`useShikshaStore.ts:1144-1146`) |
| Undo is scoped to its date | `p9_midnight.cjs`; `useShikshaStore.ts:566-570` | Undo of a commit made on another date is refused with a toast |
| Excel round trip of an app-shaped register | `xlsx.audit.test.ts`: 1,200 students exported with `exportWorkbookXlsx`, re-imported with `parseWorkbookFile` | 0 cell diffs in Attendance (leading-zero rolls, phones, statuses); MDM `0` kept; export took about 40 ms. `"=1+1"` is written as a string cell (`t:"s"`), so no formula injection in .xlsx |
| Excel date cells in Chromium | `p7_upload.cjs` and `p8_datetz.cjs` (SheetJS in Chromium, timezoneId IST/UTC/LA/Dhaka) | Dates are correct in Chromium (see DATA-9 for Node) |
| Audit 3000-event cap | `audit.audit.test.ts` | 3,005 events leave the newest 3,000 (e5..e3004), about 449k chars |
| Audit actor after login | `p1`, `p5`, `p10` | Commits and clears are stamped with the logged-in name and role, e.g. `["Ramesh Sir","Teacher","Cleared all classes…"]` |
| PINs not stored in plain text | `p1` dumps `users.v1` | Only SHA-256 hex is stored. It is still trivially brute-forced (DATA-6) |

## 2. Findings

### DATA-1: A second open tab overwrites the first tab's attendance, sync log and audit log
- Status: Broken
- Severity: High
- Layer: Database/Storage
- Evidence: `p3_twotabs.cjs`, same profile in two tabs, both logged in as Lakshmi. Tab A saves Ravi Kumar and Sita Devi absent. Stale tab B then saves Arjun Reddy absent.
  ```
  after A save: history[today] absent = [["Ravi Kumar","Absent"],["Sita Devi","Absent"]]
  after B save: history[today] absent = [["Arjun Reddy","Absent"]]
  after B save: class wb statuses … Ravi Kumar:, Ravi Teja:, Sita Devi:, Arjun Reddy:Absent
  audit commits stored after both saves: ["Attendance: 0 present, 1 absent"]   (A's commit event is gone)
  syncQueue: only B's record
  ```
  Code: `useShikshaStore.ts:322-341` writes whole objects from React state on every change. `audit.ts:258,270-272` writes its in-memory array over storage. Nothing listens for the `storage` event (grep finds no listener).
- Root cause: Each tab keeps its own full copy of every object and writes it back whole. Nothing merges or checks versions, and nothing syncs between tabs.
- Impact & dependencies: Two absences were silently lost, and the audit trail lost the record of who marked them. The headteacher's "Marked by" line is read from syncLog (`HeadteacherView.tsx:31`), so it is wrong too. The same happens with any second tab, a PWA window plus a browser tab, or a reopened tab.
- Recommended fix: Listen for the `storage` event and reload the affected class, or hold a single-writer lock with `BroadcastChannel`/Web Locks. Store data per record (e.g. per date in IndexedDB) with a revision number and compare-and-swap. Append audit events instead of rewriting the array. Effort M.

### DATA-2: Any teacher can wipe every class on the device; role checks exist only in the UI
- Status: Broken
- Severity: High
- Layer: Security / Business logic
- Evidence: `p5_teacher_wipe.cjs`. Ramesh Sir (teacher, 3B only) opens Home → "Parent messages" → "Clear Register" → confirms.
  ```
  keys after: ["shikshaflow.audit.v1","shikshaflow.reading._default.v1","shikshaflow.settings.v1",…,"shikshaflow.users.v1","shikshaflow.workbook.v1"]
  (class.6A, class.3B, attHistory.6A, attHistory.3B all deleted)
  audit: ["Ramesh Sir","Teacher","Cleared all classes and records on this device"]
  screen: "No class is assigned to Ramesh Sir yet."
  ```
  The menu hides reset for teachers (`MenuDrawer.tsx:77`), but `SmsExportsPanel.tsx:340-346` shows it to everyone, and `App.tsx:160,174,256` wires it straight to `store.resetDemo`.
  In the store, only `switchClass` checks `classScope` (`useShikshaStore.ts:954`). These actions take no role or class argument and do no check: `resetDemo` (901), `loadDemoClasses` (888), `createClass` (972), `renameClass` (995), `deleteClass` (1024), `loadUploadedWorkbook` (862), `updateSettings` (411), `updateCell`/`addSheet`/`deleteSheet`.
- Root cause: Authorisation is done by hiding UI controls. The store has no notion of who the actor is.
- Impact & dependencies: One teacher can destroy the whole school's attendance history in one confirm. It is logged, but cannot be undone. Any new UI that calls these actions repeats the bug.
- Recommended fix: Add one `authorize(action, classLabel)` guard inside the store that reads the current user (role and classes) and use it in every mutating action. Gate the `SmsExportsPanel` reset with `isHead`. Make "Clear register" a headteacher action that first offers an export. Effort S-M.

### DATA-3: The "carried-over day" repair deletes genuine attendance days, including in fresh demo data
- Status: Broken
- Severity: High
- Layer: Business logic
- Evidence:
  - `p2_repair.cjs`, first launch in IST/UTC on 2026-12-06. The seeded 6A history has 10 days. The repair then rewrites it to 9 days, removing `2026-12-05`. The audit, with actor "Unknown", says "2026-12-05: was a copy of the previous day; nobody marked attendance that day". In LA (local date 12-05) nothing is removed, so the result depends on the date.
  - Effect on the demo story (`demoClasses.ts:47-52`): Ganesh's 3-day streak becomes 2, and he drops out of "Needs attention". The home screen in `p1` shows "Needs attention · 4" and "Imran Khan 56%"; the unrepaired data gives 5 alerts and 50%. Ravi's "3 in a row live" beat can no longer happen.
  - `p10_rename.cjs`: two real all-present days (11-20, 11-21) are added. The headteacher renames 6A to 6X and reloads. Result: `removed: ['2026-11-21']`, audited as actor "Unknown".
  - `logic.audit.test.ts` "repairCarriedOverDays": three identical all-present days with Last_Updated only on the latest give `removed ["2026-12-03"]`.
  - Code: `dayAttendance.ts:453-473`, `useShikshaStore.ts:156-174` (flag `dayRepair.<label>`), `seedDemoClasses` 177-189 (writes history without setting the flag), `renameClass` 995-1022 (does not copy the flag).
- Root cause: "Identical to the previous day and no Last_Updated stamp that day" is treated as proof of a copied day. But Last_Updated holds only each student's latest stamp, so most real days have no stamp left. Any two days with the same marks (e.g. full attendance) qualify. The once-only flag is per label, so new labels, renames and reseeds after "Clear register" (`clearAll` removes the flags) run it again on full histories.
- Impact & dependencies: Real attendance days disappear silently, the % and streak alerts change, and the audit names an "Unknown" actor.
- Recommended fix: Remove the heuristic, or limit it to data that carries a schema version older than day-wise attendance. Persist a global `schemaVersion` key and run migrations once by version, never by label. Never run it on seeded data. Effort S.

### DATA-4: Opening an Excel file records the file's old status column as today's attendance
- Status: Broken
- Severity: High
- Layer: Business logic
- Evidence: `p7_upload.cjs`, headteacher, IST, 2026-12-06. The uploaded `Class_7C_Register.xlsx` holds marks stamped 2026-12-05. Nobody takes attendance.
  ```
  7C history right after upload: {"2026-12-06":{"Ravi Kumar":"Absent","Ravi Teja":"Present","Sita Devi":"Present"}}
  ```
  The same happens in the pure function (`xlsx.audit.test.ts` last test). Code: `loadUploadedWorkbook` → `replaceWorkbook(next)` (`useShikshaStore.ts:842-885`) does not call `hydrateDay`. The persistence effect (329-336) then runs `recordDay(stored, workbook, attendanceDate)`.
- Root cause: The upload path skips the "status column is only a view of the selected date" rule that every other path follows (`dayAttendance.ts:5-12`).
- Impact & dependencies: The headteacher overview shows the class as marked for today and the absentee list is wrong. Today's % and streak alerts are wrong, and today's history in an existing class is overwritten by whatever the file contains.
- Recommended fix: On upload, either import the status column into the date it belongs to (read Last_Updated or ask the user), or hydrate the selected date from the existing history and keep the file's status out of it. Effort S.

### DATA-5: Excel export does not include the dated attendance history, so no backup restores it
- Status: Not implemented
- Severity: High
- Layer: Database/Storage / Architecture
- Evidence: `xlsx.audit.test.ts` round trip: exported tabs are `["Attendance","MDM_Log",…,"SMS_Queue"]`. `exportWorkbookXlsx` (`xlsxIO.ts:95-108`) writes only `workbook.sheets` and the SMS queue. History lives only in `shikshaflow.attHistory.<label>.v1`. Re-importing restores only the status column, and that goes into today (DATA-4). Reading checks are not exported either.
- Root cause: The dated history is a separate store that the export/import format does not model.
- Impact & dependencies: localStorage is the only copy of the records the reports and alerts are built from. Clearing site data, switching phones, or DATA-2, DATA-3 or DATA-7 losses are permanent. The README's "portal-ready export" holds one day.
- Recommended fix: Export a day-wise `Attendance_History` sheet (one column per date, as in a paper register) plus a hidden metadata sheet with the schema version. Read it back in `parseWorkbookFile`. Optionally add a JSON backup/restore. Effort M.

### DATA-6: PIN protection can be bypassed on the device itself (forged session, editable users, lockout reset by reload, 10k-PIN space)
- Status: Risk
- Severity: High (as access control; the code itself says it is "not account security", `users.ts:1-5`)
- Layer: Security
- Evidence: `p4_auth.cjs` and `logic.audit.test.ts` "PIN brute force":
  ```
  after 5 wrong: "Locked · 30s" → reload → correct PIN → session u-rao   (lockout lives in useRef, useAuth.ts:33)
  sessionStorage.setItem('shikshaflow.session.v1','u-rao') + reload → "School overview" as Rao Sir, no PIN
  users.v1 edited: Ramesh role=headteacher → reload → Ramesh sees "School overview"
  cracked headteacher PIN offline from localStorage hash: 9999 in 16 ms (node); full 10k keyspace via WebCrypto 412 ms
  ```
  - Salt = `shikshaflow:<userId>`, which is public and stored next to the hash (`users.ts:30-34`).
  - With `users.v1` deleted or corrupted, the demo staff are re-created with the published PINs 1111/2222/9999 (`useAuth.ts:36-48`; `p11` "corrupt users -> login screen" shows the demo staff again).
  - The login screen prints "Demo PIN: 9999".
- Root cause: All auth state lives in client storage the user can edit, and nothing on a server checks it. The PIN space is 10^4 with a fast unsalted-in-practice hash.
- Impact & dependencies: The role and class restrictions (DATA-2) and the audit-log actor (DATA-8) cannot be relied on against a curious colleague with devtools. This matters if the README or judges take "role-based access" as security.
- Recommended fix:
  - Short term: persist lockout counters with timestamps; derive keys with PBKDF2 (100k+ iterations) and a random per-user salt; use 6-digit PINs; do not silently re-seed known PINs; hide demo PINs outside demo mode.
  - Real fix: server-side auth and authorisation. Effort S (hardening) / L (server).

### DATA-7: Storage-full failures are mostly silent; the audit log drops half its history on one failed write
- Status: Partial
- Severity: Medium
- Layer: Database/Storage
- Evidence:
  - `p6_quota.cjs` fills localStorage to the 5,242,879-char limit (`p6b.cjs`), then saves attendance 3 times.
    ```
    failed writes: audit.v1, undoStack.v1, syncQueue.v1 (×3 each) — QuotaExceededError
    toasts seen: "Saved on this phone: Attendance: 39 present, 1 absent." (every time, no warning)
    after reload: audit key missing (in-memory only)
    ```
  - `storageOk` reflects only the legacy `workbook.v1` write (`useShikshaStore.ts:323`). `saveAttendanceHistory`, `saveClassWorkbook`, undo, sms, sync and settings ignore the boolean (`storage.ts:100-102`, `useShikshaStore.ts:325,333,338-341`). The warning toast fires only when `storageOk` changes (353-357), so repeated failures warn at most once.
  - `audit.audit.test.ts`: with 3,000 events and storage full, one more event gives `memory 1500 stored 1500` (`audit.ts:270-285`). In `p6` this freed space before the workbook write, so the attendance write then succeeded.
  - Sizing: 40 students cost about 880 chars per day of history, about 3.6k chars per full-class commit audit event, and about 10k per workbook (duplicated by `workbook.v1`). A 15-class school reaches about 3M chars of history per year plus up to about 3k audit events. Quota exhaustion within 1-2 school years is plausible (estimate, not measured).
- Root cause: `save()` returns false but callers ignore it. The design is one localStorage blob per object with no size budget or eviction policy apart from the audit's halving.
- Impact & dependencies: The user is told "Saved on this phone" while undo, sync and audit (and possibly history) are not persisted. Loss shows up only after a reload.
- Recommended fix: Move to IndexedDB (far larger quota; `navigator.storage.persist()`). Make every write go through one function that reports failure and blocks with a clear "export now" prompt. Drop the `workbook.v1` mirror. Cap the audit by archiving to an export, not by deleting. Effort M.

### DATA-8: The audit log can be edited and is wrongly attributed in some paths
- Status: Risk
- Severity: Medium
- Layer: Security / Database/Storage
- Evidence:
  - `p4_auth.cjs`: all `lockout` events are deleted and every actor rewritten to "Lakshmi Ma'am" in localStorage; the app loads it without complaint (`audit.ts:261-268`). Events carry no hash chain or signature (`audit.audit.test.ts` prints the fields).
  - The repair job logs before login as actor "Unknown" (`p2`, `p10`). The actor is set during render (`App.tsx:34`) and never reset on logout, so events after logout are attributed to the last user.
  - DATA-1 erases events across tabs; DATA-7 halves the log on quota.
  - "Clear register" keeps the audit (`storage.ts:127`), but anyone can remove the key.
- Root cause: The log is a mutable client-side array with a module-level actor.
- Impact & dependencies: The log cannot serve as evidence of "who marked X absent" (README / ActivityLog claim).
- Recommended fix: Append-only storage with a hash chain (each event stores the hash of the previous one) so tampering is detectable. Pass the actor explicitly from the store's auth context. Call `setAuditActor('', '')` on logout. A durable trail needs server upload. Effort S (chain, actor) / L (server).

### DATA-9: Excel date cells import one day early in Asia/Kolkata on Node (and possibly non-Chromium browsers)
- Status: Risk
- Severity: Medium
- Layer: Business logic
- Evidence:
  - `xlsxdate.audit.test.ts` runs the real `parseWorkbookFile` on an Excel serial date (46361 = 2026-12-05, `dd-mm-yyyy`):
    ```
    UTC          ["2026-12-05","2026-12-01","2026-12-05"]
    Asia/Kolkata ["2026-12-04","2026-11-30","2026-12-05"]   ← off by one
    LA / Sydney  correct
    ```
  - `nodedate.cjs` shows the cause: SheetJS returns `Fri Dec 04 2026 23:59:50 GMT+0530`, a 10 s error from the 1899 LMT offset (+05:21:10).
  - `p8_datetz.cjs`: Chromium returns 00:00:00, so the deployed app in Chrome is correct.
  - Code: `xlsxIO.ts:53` (`cellDates:true`) and `xlsxIO.ts:10` (`toISODate` of a local Date).
- Root cause: The code relies on SheetJS converting serials to local `Date`s. That conversion depends on how each engine handles historical seconds-level time-zone offsets.
- Impact & dependencies: MDM and diary dates shift by a day, so `mealsRecorded` and the headteacher's meal totals miss the day. Firefox/Safari are UNVERIFIED.
- Recommended fix: Read with `cellDates:false` and convert numeric cells that have a date format (`XLSX.SSF.is_date(cell.z)`) using the existing UTC formula in `normalizeDateCell`. Or round Dates to the nearest minute before `toISODate`. Effort S.

### DATA-10: Real-world registers import badly: title rows, Hindi headers and files with no class label
- Status: Partial
- Severity: Medium
- Layer: Business logic
- Evidence:
  - `xlsx.audit.test.ts` and `p7_upload.cjs`. A sheet with a merged title row ("GOVT PRIMARY SCHOOL - CLASS 5 ATTENDANCE") imports as a single column named after the title. Name, mobile and status are lost. classLabel was detected as `"Roll No"` (vitest) or `""` (browser). `xlsxIO.ts:29` takes the first non-empty row as the header.
  - Hindi headers (`नाम`, `उपस्थिति`) give `role:"unknown", cols:{}`, because `normHeader` strips non-ASCII (`agent/schema.ts:44-49`).
  - A workbook with empty classLabel is never added to classList (`useShikshaStore.ts:866`) and its history is never recorded (329: `if (workbook.classLabel)`). In `p7`, classList stayed `["6A","3B","7C"]` and the screen shows "No class yet".
  - CSV import turns roll "01" into 1 and phone "09000000102" into 9000000102.
- Root cause: Header detection assumes the header is on row 1, and the schema matcher only knows ASCII names.
- Impact & dependencies: Typical government registers (title or school-name rows, Hindi headings) cannot be onboarded. The agent, attendance, reports and history all depend on detected roles.
- Recommended fix:
  - Pick the header row by scoring the first ~10 rows against known column patterns, including Devanagari/Telugu synonyms.
  - Ask for the class label when it cannot be detected.
  - Read CSV with `raw:false` / text types for roll and phone columns.
  - Effort M.

### DATA-11: History is keyed by student name: duplicates collide and a rename orphans the history
- Status: Broken
- Severity: Medium
- Layer: Database/Storage / Business logic
- Evidence: `logic.audit.test.ts`.
  ```
  two "Ravi Kumar" rows (Present, Absent) → history {"Ravi Kumar":"Absent"} → re-hydrated ["Absent","Absent"]
  rename "Ravi Kumar" → "Ravi Kumar Reddy": 3 absences → pct null, streak 0
  ```
  Code: `types.ts:156`, `dayAttendance.ts:393-397,427-428`, `insights.ts:26`, `ReportsPanel.tsx:35`. The draft UI knows about duplicates (`attendanceDraft.ts:444-451`), but the history does not.
- Root cause: There is no stable student ID; the display name is used as the primary key.
- Impact & dependencies: Two students with the same name get the same mark when a day is re-opened, and the % and streak alerts are wrong for both. Fixing a spelling mistake erases that student's attendance record.
- Recommended fix: Give each row a stable `studentId` (hidden column, generated on create or import) and key history by it. Migrate existing history by name once. Effort M.

### DATA-12: "Load demo classes" overwrites real 6A/3B data and hides every other class, with no confirmation
- Status: Broken
- Severity: Medium
- Layer: Business logic
- Evidence: `p12_demo_overwrite.cjs`, headteacher.
  ```
  before: classes ["6A","3B","7C"], 6A has 2026-10-01: true
  confirmation dialog shown before overwrite? false
  after: classes ["6A","3B"], 7C workbook still in storage: true, 6A has 2026-10-01: false
  ```
  Code: `useShikshaStore.ts:177-189` (`saveClassList(metas)` replaces the list); `MenuDrawer.tsx:80` calls it directly.
- Root cause: Demo seeding assumes an empty device.
- Impact & dependencies: Real classes named 6A or 3B are wiped. Other classes are orphaned in storage, invisible in the UI and still taking quota.
- Recommended fix: Confirm first. Merge into the existing list. Refuse, or use labels like "Demo 6A", when real labels collide. Effort S.

### DATA-13: Midnight rollover stops after a draft was open at midnight; the app stays on yesterday
- Status: Working-with-caveat
- Severity: Low
- Layer: Business logic
- Evidence: `p9_midnight.cjs` with Playwright clock, IST. Mon 23:57: save Ravi absent, tap Sita (unsaved), clock passes midnight, then save. Saves go correctly to 12-07. At Tue 01:04 the screen still shows "Mon, 7 Dec … Anything you save now goes to Mon, 7 Dec, 2026, not today." The register shows yesterday's marks.
  Code: `useShikshaStore.ts:1168-1175` updates `dayRef` even when the rollover was skipped because of the draft, so later checks return early.
- Root cause: `dayRef` is updated before the dirty check.
- Impact & dependencies: Next-morning taps and voice save to yesterday unless the teacher notices the amber banner. Mitigated by the banner and "Back to today".
- Recommended fix: Update `dayRef` only when the rollover actually happens, or compare `attendanceDate` with the current day on each check. Effort S.

### DATA-14: Smaller business-rule inconsistencies
- Status: Partial
- Severity: Low
- Layer: Business logic
- Evidence and fixes (all S):
  - `normalizeDateCell` accepts impossible dates and reads US order silently: `"31-02-2026"`→`2026-02-31`, `"13-13-2026"`→`2026-13-13`, `"12/05/2026"`→`2026-05-12` (`dates.ts:43-47`, `logic.audit.test.ts`). Validate by round-tripping through `Date`.
  - `ReportsPanel.tsx:28` counts every history day, including future ones (`insights.ts:20-22` filters `<= today`). The report's pass threshold uses `rows[0].Max_Marks` for every row (`ReportsPanel.tsx:56`); insights uses each row's own max (`insights.ts:53`).
  - Rounding: 74.5% is shown as 75% and is not flagged by the <75 rule (`insights.ts:41,94`). Compare unrounded values.
  - The undo stack is device-global and survives logout (`clearSession`, `useShikshaStore.ts:1383-1392`). The next teacher of the same class can Ctrl+Z the previous teacher's commit, and it is logged under the new teacher.
  - API keys (Gemini/Groq/Sarvam/Wispr) are stored in plain text in `shikshaflow.settings.v1` and can be read by any teacher with devtools (`storage.ts:178-196`).
  - There is no schema-version key or migration framework. Only the ad-hoc legacy `workbook.v1` → class-list migration exists (`useShikshaStore.ts:200-215`), and the `.v1` suffixes are never checked.

## 3. Not verified / out of reach
- Firefox and Safari behaviour of DATA-9 (only Chromium and Node were available).
- The deployed Vercel build (network blocked); everything was run on the local `dist/` preview.
- Calling store actions directly as a teacher in the browser: the store is not reachable from `window`. Store-level bypass is shown by code reading (DATA-2) plus the reachable UI path (teacher "Clear Register").
- Real Excel-authored files (all test workbooks were generated with SheetJS). Formula cells were only tested as a cached value in the vitest run (it imported with the title-row problem, so no separate result).
- Multi-year quota growth: estimated from measured per-day and per-event sizes, not simulated end-to-end with a full workbook-save failure. In the quota run the workbook write happened to succeed because the audit write freed space.
