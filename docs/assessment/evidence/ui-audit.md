# UI audit (prefix UI) - ShikshaFlow prod build in a real browser

Setup: `cd /home/user/shikshaflow && npx vite preview --port 4174` (dist/ built 2026-12-06 04:24, no src newer than it). Playwright Chromium headless, phone 390x844 and 360x740, desktop 1366x900, fresh context (empty localStorage) for every script. All scripts, downloads and screenshots are in `/tmp/claude-0/s/020875640366/scratchpad/audit/ui/` (`lib.js` is the shared helper; run any script with `node <script>.js` while preview is up). Repo left unmodified (`git status` clean). Server stopped at the end.

## 1. Verified working

| Feature | How verified | Result |
|---|---|---|
| Login, all 3 demo users | `login.js`: PIN pad, banner, sessionStorage `shikshaflow.session.v1` | OK. Lakshmi sees 6A+3B, Ramesh only 3B, Rao lands on School overview |
| Logout | `login.js` | Back to login screen, session key cleared, logged in audit |
| Wrong PIN x5 lockout | `login.js` | "4..1 tries left", then "Locked · 30s", keypad and keyboard both disabled (but see UI-9) |
| Session per tab | `login.js` | New tab needs its own login |
| Typed command -> review -> Save -> reload | `flow1.js` | "Arjun aur Meena absent, MDM 37": Attendance 38P/2A, attHistory `2026-12-06` has both absent, MDM row `{Total_Present:38, MDM_Count:37}`, all survive reload |
| Cancel | `flow2.js` | Workbook JSON byte-identical after Cancel |
| Undo (Last saved -> Undo) | `confirm.js` | Rahul's absence reverted; still reverted after reload |
| Scripted demo chips | `demos.js` | Hinglish (2 absent, MDM 38, Hindi SMS queued), Tenglish (Telugu SMS), Which Ravi? (Save disabled until a Ravi is picked; picked Ravi Teja saved), Multi-grade (6A + 3B both written, one undo record with `otherClasses:[3B]`), Noisy class ("Audio rejected", nothing staged) |
| Manual attendance screen | `attendance.js` | Tap absent/present, "Mark the rest present (37)", review dialog, meals 41 (>roster) and 37.5 blocked, saved, reload shows 2A/38P, MDM 37 |
| Unsaved-attendance guard | `attendance.js`, `dates2.js` | Dialog on class switch, log out and date change; Cancel keeps 6A |
| Date back-fill, future block | `dates2.js` | 2026-11-24 picked: amber "saving to" banner; save went to attHistory `2026-11-24` + MDM row dated 2026-11-24; today untouched. Future date `2026-12-10` ignored (value reverts) |
| Excel view cell edit / validation | `excel.js` | Maths 18 saved; 25/20 rejected with toast; `abc`, `-5`, `=HYPERLINK` rejected in marks; phone sanitised |
| Add row / add column / delete row | `excel.js`, `excel2.js` | Persist across reload and into `shikshaflow.class.6A.v1`; row delete clears undo stack (safe) |
| Create / rename / delete class (HT) | `manage.js`, `clear.js` | Duplicate (case-insensitive), blank, `../x`, `<img ...>` rejected; rename 3B->3C moves keys and teachers' class lists; delete removes class keys and unassigns teachers |
| Add / remove students | `manage.js` | Saved, marks tab kept in step |
| Upload .xlsx (HT) | `manage.js` | `Class_7C_Register.xlsx` (SheetJS-made) -> class 7C with 3 tabs, voice works on it |
| Download .xlsx | `manage.js` | Captured download, opened with SheetJS: Attendance 40 rows, MDM 10, Marks 40, Diary 3; formula-like strings stored as type `s` (safe in xlsx) |
| Clear register / Load demo (HT) | `clear.js` | Clear wipes class data, keeps users + audit; demo restores 6A/3B |
| Staff: change PIN, add, duplicate, remove self | `staff.js` | Old PIN rejected, new PIN works; "Assign at least one class", "Someone with that name already exists", "You cannot remove yourself" enforced |
| Teacher scoping (normal path) | `ramesh.js`, `head.js` | Ramesh: header shows only 3B; no School overview / Staff / upload / demo in menu; URL `#6A`, `?class=6A` ignored; activity log shows only 3B + logins, no CSV button; Settings hides all API key fields |
| School overview numbers | `head.js` | 6A 38/40 + 36 meals, 3B 29/32 + "Meals not entered", 72 students / 67 present (93%) - all match attHistory and MDM rows |
| Activity log filters + CSV | `head.js`, `csvinj.js` | "Marked absent" lists exactly the 5 absences with who/class; CSV has header + one line per detail; API keys never logged |
| Student profile / call / WhatsApp hrefs | `profile.js` | `tel:+919000000120`, `https://wa.me/919000000120?text=...` (correct E.164 without +, as wa.me requires); Imran 56% = 5/9 days in history |
| Reports | `profile.js`, `naveen.js` | Cumulative register matches history per student |
| SMS panel | `sms.js`, `sms2.js` | Draft from voice, manual compose validates 10-digit 6-9 numbers, delete persists. Href `sms:+919000000101?body=<urlencoded Devanagari>` |
| Settings key storage | `settings.js` | Keys in `localStorage['shikshaflow.settings.v1']` plaintext; audit logs "Groq key set" not the value; outbound LLM request has no phone numbers / marks / roster (checked body via `payload.js`) |
| Voice without mic permission | `voice.js` (getUserMedia + SR `not-allowed` stubbed) | Clear message "The microphone didn't work..." with Type instead / Take attendance |
| Console errors | every script collects `console.error/warning/pageerror` | None in any flow, except expected network errors when fake API keys were set |
| 360px layout | `a11y.js` | `scrollWidth == clientWidth (360)` on login, home, review, attendance, Excel view, Manage |
| Load performance | `perf.js` (CDP CPU throttle + network emulation) | 302 KB gzip JS. No throttle: FCP 92 ms. CPU 4x: 220 ms. CPU 6x + fast 3G: FCP 2.1 s. CPU 6x + slow 3G (400 kbps, 400 ms): FCP 7.2 s, blank page until then. Login->home <0.8 s, heap 12 MB |

## 2. Findings

### UI-1: Any teacher can wipe the whole school's register from "Parent messages"
- Status: Broken
- Severity: Critical
- Layer: Security
- Evidence: `src/components/SmsExportsPanel.tsx:340-345` always renders "Clear Register" -> `onRequestReset`; `src/components/SheetViewer.tsx:547` passes it through; `src/App.tsx:160,174` give it to every role (the menu entry `MenuDrawer.tsx:85-92` is headteacher-only, this one is not). `ramesh.js`: Ramesh (teacher, 3B) -> Parent messages -> Clear Register -> confirm. Output: `classList null`, localStorage left with only users/audit/settings/sms keys; Ramesh then sees "No class is assigned to Ramesh Sir yet". Screenshots `34-ramesh-clear-register-button.png`, `35-ramesh-clear-confirm.png`, `36-ramesh-after-clear.png`.
- Root cause: The role check sits on the menu entry, not on the action. `resetDemo` (`useShikshaStore.ts:901`) has no role guard, and the panel is shared by all roles.
- Impact & dependencies: Every class, all attendance history, reading checks and the SMS queue are deleted for the whole school. There is no backup or server to restore from. It contradicts the README roles table.
- Recommended fix: Make the store enforce permissions (`resetDemo`, `loadDemoClasses`, `loadUploadedWorkbook`, `createClass/renameClass/deleteClass` take the actor and refuse non-headteachers). Render the panel's reset section only for headteachers. Add a test that walks every destructive action as a teacher. Effort S.

### UI-2: Class scope goes stale when a teacher with non-overlapping classes logs in; they land in, and can write to, another teacher's class
- Status: Broken
- Severity: Critical
- Layer: Security
- Evidence: `scopeleak.js`: Rao adds Sunita (teacher, 6A only). Ramesh (3B) logs in, then out. Sunita logs in and gets banner `Class 3B Sunita`, toast "Class 6A is not assigned to you." She saves "Aarav aur Diya absent" to 3B; `attHistory.3B` today shows both absent; audit says `Sunita 3B commit 64 cells`. Excel view shows the 3B roster with parent phones. Screenshot `B0-sunita-on-3B.png`. A reload fixes it.
- Root cause: `App.tsx:96-103`: the effect calls `store.switchClass(allowed[0])` in the same commit as `setClassScope(user.classes)`. `switchClass` (`useShikshaStore.ts:953-957`) still holds the previous user's `classScope` (['3B']) in its closure, so it refuses 6A. The effect's deps (`user.id, allowedKey, activeClassLabel`) do not change again, so the redirect never retries. Nothing else checks that `workbook.classLabel` is in scope.
- Impact & dependencies: Teachers can see and change other classes on a shared phone, which is exactly what roles are meant to stop. Demo staff rarely hit it (Lakshmi has both classes). One-teacher-per-class schools will.
- Recommended fix: Derive scope from `user` synchronously, e.g. pass `user.classes` into `switchClass`, or set scope and the active class in one store action `startSession(user)`. Also gate rendering: if `!allowed.includes(workbook.classLabel)`, show nothing until the switch is done. Effort S.

### UI-3: Silently loses data when two tabs are open (last writer wins)
- Status: Broken
- Severity: High
- Layer: Database/Storage
- Evidence: `twotab.js`: tab A saves "Arjun absent, MDM 39". Tab B (opened earlier) then saves "Ravi Kumar 18 in Maths UT2". After reload: `Arjun ''`, `present count 0`, `MDM today undefined`, `history today Arjun undefined`. Only Ravi's mark survives. `grep "addEventListener('storage'" src` finds nothing.
- Root cause: Each tab keeps the whole workbook and history in React state and writes the full objects to localStorage on change (`useShikshaStore.ts` save effects, `storage.ts:save`). There is no `storage` event listener, version stamp or merge.
- Impact & dependencies: Attendance, MDM and the dated history (the "source of truth") can be wiped without warning. Undo cannot recover it.
- Recommended fix: Listen for `storage` events and reload or lock stale tabs (e.g. "Opened in another tab - reload"). Or use a BroadcastChannel single-writer lock, or write per-day patches instead of whole blobs, with a revision check before each write. Effort M.

### UI-4: Headteacher upload overwrites a different class with no warning; a file with no class label is lost on reload
- Status: Broken
- Severity: High
- Layer: Frontend
- Evidence: `manage.js`.
  - (a) While on 7C, uploading `Class_6A_backup.xlsx` shows "This replaces the workbook on screen with 1 tab(s)". After confirming, `shikshaflow.class.6A.v1` = `['Attendance:1']` (was 40 students, 4 tabs). The old 6A history stays orphaned.
  - (b) Uploading `register.xlsx` (no class column, no class in the filename) gives `classLabel ""`. The header still shows "Class 6A" (the select has no matching option) and the screen says "No students in this class yet". The success toast "Loaded register.xlsx". After reload the upload is gone (label back to 7C). Screenshot `93-upload-no-class.png`.
  - (c) A sheet whose header is `Name`/`Phone` is not recognised as students at all.
- Root cause: `loadUploadedWorkbook` (`useShikshaStore.ts:862-885`) trusts `detectClassLabel` (`agent/schema.ts:115-126`) and blindly calls `saveClassWorkbook(label)`. The confirm text is generic (`App.tsx:229-232`). An empty label is never persisted to the class list.
- Impact & dependencies: A whole class register can be irreversibly replaced by a mis-named file. Imports also accept invalid phone numbers (`98765`) and formula strings without validation.
- Recommended fix: Add an import wizard. Ask which class the file is for (pre-filled with the detected label), warn explicitly when it exists ("Replace Class 6A: 40 students -> 1 student?"), auto-back up the replaced class, and require a label. Map columns (Name -> Student_Name), validate rows, and show a preview. Effort M.

### UI-5: A later command with a head-count silently flips earlier absentees to Present
- Status: Partial
- Severity: High
- Layer: Business logic
- Evidence: `flow2.js`. After saved absences Arjun, Meena, Kiran, "Ravi Teja absent, 39 present" shows the summary `Absent (1): Ravi Teja | Present: 39 of 40` with no warning. The collapsed "All changes (5)" reveals `Arjun Reddy Absent -> Present`, `Meena Kumari Absent -> Present`, `Kiran Rao Absent -> Present`. The same happened in `demos.js` (Tenglish reversed Hinglish's Ravi Kumar/Sita; "Which Ravi?" reversed Arjun/Meena). Ravi Kumar's "absent" SMS stays queued after he flips to Present. README: "Later commands that day change only the students named."
- Root cause: When the spoken present count matches "only the named are absent", the planner treats the command as a full roll call and rewrites every other row. The review card's summary hides reversals of already-saved marks.
- Impact & dependencies: Wrong attendance and MDM claims, and absent-SMS drafts that contradict the register.
- Recommended fix: Never change a saved Absent to Present unless that child is named. If the count only reconciles by doing that, show a blocking question: "Mark Arjun, Meena, Kiran present?". Always list status reversals in the summary. Effort S-M.

### UI-6: Unknown first name silently matched to a different child by surname
- Status: Broken
- Severity: High
- Layer: Business logic
- Evidence: `naveen.js`: Ramesh in 3B (no Ravi) types "Ravi Kumar absent". Review shows `Absent (1): Naveen Kumar` with Save enabled and no "did you mean". Saved: `['Naveen Kumar']`. Screenshot `L0-ravi-kumar-to-naveen.png`. The same happened in the multi-class command `ramesh.js` (`33-ramesh-multi-command.png`).
- Root cause: The fuzzy roster match accepts a surname-only match as exact (agent/matcher, not UI). The review card gives no hint that the spoken name differs from the matched one.
- Impact & dependencies: The wrong child is marked absent. With "... ke parents ko message" the SMS draft would go to the wrong parent.
- Recommended fix: Require the first name to match (or a phonetic match on the first name) for auto-acceptance. Otherwise raise the existing "No exact match - did you mean" question. In the review, show "heard 'Ravi Kumar' -> Naveen Kumar" whenever the strings differ. Effort S.

### UI-7: Spoken corrections and short voice replies don't work as README describes
- Status: Partial
- Severity: Medium
- Layer: Frontend
- Evidence: `flow2.js`, `confirm.js`.
  - "Sita absent" then "nahi, Sita nahi, Pooja absent" -> "No exact match for 'Nahi'", Sita still absent, Pooja added, header says `Absent (6)` but lists 5 names.
  - "Sita nahi, Pooja" -> no change at all.
  - "not Sita, Pooja absent" -> Sita still absent.
  - Typing/dictating "confirm" (7 chars) while a review is open never auto-runs (`DICTATION_BURST_CHARS = 8`, `VoiceHub.tsx:28,471`), so "confirm", "cancel", "undo", "skip", "haan" via Wispr do nothing until the teacher taps Review. "haan theek hai" (14 chars) would work.
- Root cause: Negation phrases are not parsed as removals. The auto-run heuristic is length-based.
- Impact & dependencies: The hands-free flow breaks at the confirm step, and corrections add a child instead of replacing one.
- Recommended fix: Auto-run when the box text matches a known reply word (voiceReply.ts list) regardless of length. Parse "X nahi / not X" as removing X from the pending card. Effort S-M.

### UI-8: "Needs attention" WhatsApp message always says the child "has been absent"
- Status: Broken
- Severity: Medium
- Layer: Frontend
- Evidence: `src/components/RiskCard.tsx:24` hardcodes `${first} has been absent - is everything okay?`. `profile.js` home hrefs: Chandu Naik (flag "Reading accuracy 52%", 100% attendance) and Kavya Nair (flag "Reading speed dropped") both get `...Chandu has been absent...`.
- Root cause: One template used for every risk reason.
- Impact & dependencies: A false absence claim is sent to parents from the teacher's own phone.
- Recommended fix: Build the text from `risk.reasons` (absence / reading / marks templates per language), as the profile already does with its neutral "Please call me". Effort S.

### UI-9: PIN lockout resets on page reload; session can be forged
- Status: Risk
- Severity: Medium
- Layer: Security
- Evidence: `login.js`: 5 wrong PINs -> locked; `page.reload()` -> first wrong PIN says "4 tries left", and the correct PIN logs in immediately. `sessionStorage.setItem('shikshaflow.session.v1','u-rao')` + reload opens the School overview. The lockout map is `useRef` memory only (`src/auth/useAuth.ts:35`). PIN hashes use a deterministic salt (`users.ts:31`), so 10^4 SHA-256 hashes brute-force them offline instantly.
- Root cause: Client-only auth with state in memory (the README admits it is not account security).
- Impact & dependencies: A pupil or colleague can get a teacher's or the headteacher's access in about 2,000 reloads, or instantly with devtools. That access includes UI-1-level actions and the API keys (UI-12).
- Recommended fix: Persist failure counters and lockout time in localStorage with exponential backoff. Accept that devtools bypass is inherent and document it in-app. For real roles, server-side auth is needed (L). Persisting the lockout is S.

### UI-10: Destructive one-tap actions with no confirmation and no undo
- Status: Risk
- Severity: Medium
- Layer: Frontend
- Evidence:
  - `misc.js`: a teacher (Ramesh) removes the core `Status` column from Attendance in Excel view with one click, with no dialog. After that, voice says "No attendance tab in this workbook" and it persists after reload (`J0-status-removed.png`). Column removal clears the undo stack (`useShikshaStore.ts:1510-1511`).
  - `excel.js`: "Mark all Present" overwrote Arjun's saved Absent with no confirmation.
  - `staff.js`: "Remove Lakshmi Ma'am" deletes the staff profile instantly.
  - `clear.js`: "Load demo classes" silently replaced today's saved 6A attendance and history (Arjun's absence gone).
  - Excel row delete has no confirmation (it is only shown on hover, so it is unreachable on phones).
- Root cause: No confirm or undo path for structural and bulk operations. Core columns are not protected (core tabs are, via `CORE_SHEETS`).
- Impact & dependencies: Easy accidental data loss on a shared phone.
- Recommended fix: Protect core columns (Student_Name, Status, Roll_No...) like core tabs. Route bulk and structural edits through `commitDirect` with sheet snapshots so Undo works, or use ConfirmDialog. Confirm Load demo when data exists. Effort M.

### UI-11: Renaming a student or removing one breaks identity (names are keys, roll numbers are rewritten)
- Status: Partial
- Severity: Medium
- Layer: Database/Storage
- Evidence:
  - `excel.js`: editing Attendance `Ravi Kumar` -> `Ravi Kumaar` leaves Marks_PMR as `Ravi Kumar` and attHistory keyed `Ravi Kumar` (`history keys still old name? true false`), so the profile and reports lose his history.
  - `manage.js`: removing Sita re-sequences every roll number (`Arjun Reddy` 04 -> 03 in Attendance and Marks). The code comment says "Re-sequence roll numbers" (`ManageModal.tsx:120-121`).
  - Renaming class 3B->3C leaves `MDM_Log.Class = '3B'` inside 3C.
- Root cause: No stable student ID. Name strings join Attendance, Marks, history, reading and audit.
- Impact & dependencies: Official roll numbers change, which school portals do not tolerate. History is orphaned. SMS templates quote the new roll number.
- Recommended fix: Add a hidden stable `Student_ID`, keep Roll_No as entered, and cascade renames through history, marks, reading and SMS. Rewrite the `Class` column on class rename. Effort M-L.

### UI-12: API keys stored in plaintext localStorage, readable by teachers
- Status: Risk
- Severity: Medium
- Layer: Security
- Evidence: `settings.js`: after Rao saves keys, `shikshaflow.settings.v1` = `{"groqKey":"sk-test-SECRET-3",...,"geminiKey":"sk-test-SECRET-1"}`. Logged in as Ramesh (teacher), the Settings UI hides the keys, but `localStorage` returns `sk-test-SECRET-3`. Teacher commands use the headteacher's keys (requests to generativelanguage.googleapis.com, then api.groq.com). The README describes keys as a headteacher-only setting.
- Root cause: Frontend-only app. Keys are bearer secrets in browser storage.
- Impact & dependencies: Any user of the phone (or any XSS) can copy paid API keys.
- Recommended fix: Proxy the LLM and STT calls through a small server that holds the keys, or use per-device short-lived tokens. At minimum, say so in the Settings copy. Effort M (server).

### UI-13: CSV exports are open to formula injection
- Status: Risk
- Severity: Medium
- Layer: Security
- Evidence: `csvinj.js`: a student name `=HYPERLINK("http://x.test","click")` (from an uploaded file; also typeable in diary and SMS text) is exported by "Export .csv" as `3,"=HYPERLINK(""http://x.test"",""click"")",98765,` (`dl/Class_7C_Register_Attendance_2026-12-06.csv`). The .xlsx export is safe (cell type `s`). The activity-log CSV (`ActivityLog.tsx:91-98`) and `exportSheetCsv` (`xlsxIO.ts:122-127`) do not escape `= + - @`.
- Root cause: No CSV cell sanitisation.
- Impact & dependencies: Exports are meant to be opened in Excel and portals.
- Recommended fix: Prefix cells starting with `= + - @ \t \r` with `'` in both CSV writers. Validate imported names. Effort S.

### UI-14: "Open in SMS app" marks the message Sent on tap; the href may not work on iOS
- Status: Working-with-caveat
- Severity: Low
- Layer: Frontend
- Evidence: `sms2.js`: on desktop Chromium (no SMS handler), tapping "Open in SMS app" did nothing visible, yet `smsQueue[0].status` became `Sent` (`SmsExportsPanel.tsx:55` `onClick={() => store.markSmsSent(item.id)}`). Hrefs use `sms:+91XXXXXXXXXX?body=`. Bulk uses comma-separated recipients (`SmsExportsPanel.tsx:25-28`). iOS expects `&body=` and does not reliably support multi-recipient `sms:` (UNVERIFIED, no device).
- Root cause: The app cannot know whether the SMS was sent and records intent as fact.
- Impact & dependencies: Records say "Sent" when the parent got nothing.
- Recommended fix: Use status "Opened in SMS app", and ask "Did you send it?" on return (visibilitychange). Pick the `?`/`&` separator by user agent. Effort S.

### UI-15: Reading-check "Demo" writes a fabricated result into the real child's profile; no way to do a reading check without a mic
- Status: Partial
- Severity: Medium
- Layer: Business logic
- Evidence: `voice.js`, no-SR run: "Start reading" is disabled. "Demo: student reads" saved `{wordsCorrect:13, accuracy:0.93, wpm 58}` to `shikshaflow.reading.6A.v1` under Ravi Kumar ("Saved to Ravi Kumar's profile"). This feeds "Needs attention" insights and reports. There is no manual-entry fallback when the mic is missing or denied.
- Root cause: The demo path uses the real save path.
- Impact & dependencies: Fake reading data mixed with real assessments.
- Recommended fix: Do not persist demo runs (or tag and exclude them). Offer a tap-to-mark-words manual mode when there is no mic. Effort S-M.

### UI-16: Mic button just greys out when the browser has no SpeechRecognition
- Status: Partial
- Severity: Low
- Layer: Frontend
- Evidence: `voice.js` no-SR (`webkitSpeechRecognition` deleted, as in Firefox): "Speak an update" is disabled and the card shows no reason (`E-voice-no-SR.png`). The reason ("not available in this browser") is only inside the collapsed "Demo and troubleshooting". In default headless Chromium the button stays at "Listening..." indefinitely with no timeout feedback.
- Root cause: `VoiceHub.tsx:391` `disabled={voice.engine === 'none'}` with no message.
- Impact & dependencies: Teachers on unsupported browsers don't know to type or use Wispr.
- Recommended fix: Show an inline hint plus a "Type instead" focus when the engine is `none`. Add a listening timeout with an error. Effort S.

### UI-17: No offline shell (no service worker); blank screen on slow networks
- Status: Not implemented
- Severity: Medium
- Layer: Configuration
- Evidence: `twotab.js`: `ctx.setOffline(true)` + reload gives `net::ERR_INTERNET_DISCONNECTED`, a blank page (`I0-offline-reload.png`). There is no `serviceWorker` or manifest in src, index.html or public. `perf.js`: CPU 6x + slow 3G -> 7.2 s of empty `#root` (302 KB gzip, 939 KB raw, a single chunk including SheetJS).
- Root cause: The hosted build is a plain SPA. Only `build:single` (pen drive) works offline.
- Impact & dependencies: The README's "works fully offline" holds only while the tab stays open.
- Recommended fix: Add vite-plugin-pwa (precache), an inline loading shell in index.html, and lazy-load SheetJS, Manage, Reports and the Excel view. Effort S-M.

### UI-18: Accessibility gaps
- Status: Partial
- Severity: Low
- Layer: Frontend
- Evidence (`a11y.js`, own DOM checks; axe-core could not be used, see section 3):
  - The Menu drawer and modals do not move focus inside or trap it. Tab after opening the menu goes to "Register date", "Speak an update"... (all `OUT:`).
  - Manage > Students name and phone inputs have no label (placeholder only), x80.
  - Excel view search input has no label. Column rename/remove buttons are 15x15 px (92 targets <24 px).
  - Contrast: white on `#059669` "WhatsApp parent" 3.77:1. Slate-400 roll numbers and diff labels 2.45-2.56:1.
  - Activity log CSV button is icon-only on phones (`ActivityLog.tsx:125-128`, label `hidden sm:inline`).
  - Excel row delete is hover-only (`SheetViewer.tsx:102`).
  - Positives: no 360 px horizontal overflow, visible 3 px focus outlines, labelled PIN pad, review card and attendance toggles.
- Root cause: Ad-hoc dialogs without a shared focus-managed modal component.
- Impact & dependencies: Keyboard and screen-reader users.
- Recommended fix: One `<Modal>` with focus trap and restore, `aria-label` on row inputs, 44 px targets, darker greens and slates. Effort S-M.

### UI-19: Smaller defects
- Status: Working-with-caveat
- Severity: Low
- Layer: Frontend
- Evidence:
  - (a) A mixed command "Arjun aur Sita absent, MDM 30, period 2 fractions" was parsed purely as a diary row (`Topic_Covered: "Arjun aur Sita absent"`, `Present_Count: 40`), with attendance and MDM dropped (`dates.js`).
  - (b) Back-filled rows get `Last_Updated: "2026-11-24 04:37"` (past date + current time), and the MDM row is appended out of date order.
  - (c) The unsaved attendance draft has no `beforeunload` guard; reload or tab close drops it silently (`attendance.js`: `beforeunload prevented with draft? false`).
  - (d) SheetViewer is mounted twice on phones (hidden desktop column + panel, `App.tsx:159-161,174`): duplicate DOM, double renders (`sms2.js`: `SheetViewer instances in DOM 2`).
  - (e) The login screen keeps printing "Demo PINs: Lakshmi 1111 ..." even after Lakshmi is deleted or PINs are changed (`A1-login-after-staff.png`).
  - (f) Global Ctrl+Z undoes the last commit without confirmation, including another user's commit after a user switch (`undo_cross.js`: Ramesh undid Lakshmi's 3B save, 64 cells).
  - (g) Audit actor "Unknown" for the automatic day-repair event.
  - (h) The activity CSV filename uses the UTC date (`toISOString`, `ActivityLog.tsx:102`) while everything else uses the local date.
  - (i) README drift: README lists chips "Hinglish Admin / Tenglish Marks (Meena 25/20) / Ambiguous Name / Daily Diary / Noisy Classroom" and an "Undo Last Commit" button. The UI has Hinglish / Tenglish (attendance, no marks) / Which Ravi? / Multi-grade / Noisy class, and "Undo".
- Root cause: Various.
- Impact & dependencies: Minor data quality and UX issues.
- Recommended fix: Fix individually. Effort S each.

## 3. Not verified / out of reach
- Deployed Vercel site (blocked by the network). Only the local prod build was tested.
- Real microphone / Wispr Flow / Sarvam / Groq / Gemini transcription. No keys or mic; external hosts failed via the proxy (`ERR_TUNNEL_CONNECTION_FAILED`). Spoken replies (TTS) were not audible.
- Actual SMS / WhatsApp / tel handoff on Android or iOS devices. The iOS `sms:` `?body=` incompatibility is UNVERIFIED.
- axe-core automated audit: downloading and running the npm package was denied by the sandbox, so contrast, labels and focus were checked with custom DOM scripts (`a11y.js`). WCAG coverage is partial.
- Real low-end Android performance. Only CDP CPU and network throttling of desktop Chromium was measured.
- Midnight rollover with the app left open (would need clock mocking; not done).
- `npm run build:single` pen-drive build was not tested.
