# ShikshaFlow: Technical and Functional Assessment

| | |
|---|---|
| **Assessed code** | `main` @ `3f185d3` (the live Vercel deployment, status "Deployment has completed") |
| **Live URL** | https://shikshaflow-three.vercel.app (not reachable from the assessment sandbox; the live behaviour below is derived from the same commit built locally) |
| **Date** | 2026-12-06 |
| **Method** | Static review of every module + execution of the real code: 156 existing tests, ~300 new scripted checks against the real parser/planner/commit functions, Playwright end-to-end runs of the production build (phone + desktop, after reload, inspecting localStorage and downloaded files), mocked network for every external API, nginx container test, `npm audit` |
| **Evidence** | [`docs/assessment/evidence/`](assessment/evidence/): the four raw audit reports, every script and its captured output, key screenshots. Finding IDs in brackets (e.g. `[NLU-1]`) point into those raw reports |

---

## 1. Executive summary

**The app builds, type-checks, passes all 156 tests, loads without console errors, and its happy-path demo works end to end.** Typed or demo-chip commands are previewed, saved, survive a reload, and undo exactly. The headteacher overview, the activity log, Excel export, and back-filled dates all produce correct numbers on the demo data.

**But the current state is not safe for real school records.** Testing beyond the demo script found:

| Severity | Count | What it means here |
|---|---|---|
| **Critical** | 4 | The register can silently record the opposite of what the teacher said, or a teacher can destroy/alter data they should not reach |
| **High** | 11 | Wrong child or wrong day written, data silently lost, keys exposed, headline voice feature broken on the live site |
| **Medium** | 21 | Features that work partially, guardrails that only warn, misleading claims, missing safeguards |
| **Low** | 9 | Polish, edge cases, minor UX/accessibility |

The four Critical issues:

1. **Hindi/Telugu negation is inverted.** "Ravi Kumar absent nahi hai" marks Ravi **absent** (`SF-01`).
2. **"All present except Ravi Kumar" marks Ravi present** (`SF-02`).
3. **Any teacher can wipe every class's data and history**, via "Parent messages → Clear Register" (`SF-03`).
4. **A teacher can land in and save to another teacher's class** after a user switch on a shared phone (`SF-04`).

> **Status (Phases 0-4).** All four phases are merged to `main` and deployed (Phase 4 in pull requests 19 and 20, 6 December 2026).
> - **Live site:** the school server on Vercel starts (it crashed until pull request 20), but no database or AI key is set there, so the site runs in phone-only mode and commands are understood by the on-device parser. See Phase 4, item 21.
> - **Critical and High:** all 4 Critical and all 11 High findings are fixed and covered by tests. SF-13 (keys) and SF-15 (auth) are fixed by the school server and apply once it is configured (docs/DEPLOYMENT.md); phone-only mode keeps device-level PINs.
> - **Medium:** fixed except SF-25 (Wispr protocol, cannot be checked without the vendor's docs or a key) and the owner's half of SF-36 (making CI a required check on `main`). SF-29 is fixed in server mode only.
> - **Low:** SF-37 to SF-45 fixed; the iOS `sms:` link format (SF-40) is implemented but not tested on a real iPhone.
> - **Owner actions still open:** set the Vercel variables, delete and rotate the old `VITE_*` keys, make CI required.
>
> Section 7 has the details of each phase and what is still open. Sections 1-6 describe the code as first assessed; the status columns in sections 4 and 5 are kept up to date.

**Almost everything traces back to seven root causes (section 3).** The biggest is architectural: **there is no backend**. Because of that, API keys ship to the browser, "roles" and the audit log can be bypassed with devtools, sync is simulated, there is no backup, and two tabs overwrite each other. Patching the symptoms one by one will not fix these; the fix plan in section 7 is ordered by root cause.

**Why the test suite didn't catch this:** the 156 tests are meaningful but happy-path. They use 3-12 student fixtures and the demo sentences, and contain no Hinglish/Telugu negation, near-miss names, date words, "except", role misuse, or two-tab cases. There is also **no CI**, so Vercel deploys whatever is pushed to `main`.

---

## 2. Scope and how each claim was verified

| Area | Modules | How verified |
|---|---|---|
| Command understanding | `src/agent/*` (normalize, localParser, fuzzy, planner, pipeline, turn, followUp, query, multiClass, voiceReply, sms, commit, groqParser, geminiParser, schema, noise) | 77-command battery + 22 unknown names against the real 40-student demo roster through `runTurn → buildPlan → applyPlan/applyUndo`; mocked Gemini/Groq replies (valid, malformed, off-schema, injection, 4xx/5xx); captured request bodies |
| Data and business rules | `src/store/*`, `src/lib/*` (dayAttendance, attendanceDraft, xlsxIO, audit, validation, insights, school, dates), `src/auth/*`, ReportsPanel | Vitest against real source in 3 time zones; Playwright inspecting localStorage after each action; quota filled to 5 MB; two tabs; 1,200-student Excel round trip; hand-computed attendance/risk math |
| UI workflows | `src/App.tsx`, all 23 components | Playwright on the production build at 390, 360 and 1366 px; every flow re-checked after reload; downloads opened with SheetJS; CPU/network throttling; DOM accessibility checks |
| Voice, APIs, deploy, security | `src/voice/*`, transcribers, speech, reading, Settings, `vite.config.ts`, Dockerfile, nginx, `.env.example` | Fake microphone feeding the real recorder; every cloud endpoint intercepted; WAV decoded from the wire; nginx container run; build with fake keys grepped; `npm audit`; CORS preflight where reachable; git history scanned for secrets |

**Not verifiable from the sandbox** (section 9): the live vercel.app site itself, real Sarvam/Groq/Wispr responses, real microphones, real phones' SMS/WhatsApp handoff.

---

## 3. Architecture and the seven root causes

```
Browser only (React SPA, Vite build on Vercel / nginx in Docker)
 ├─ UI (components)  ── hides buttons by role ──┐
 ├─ Store (useShikshaStore, 1,692 lines)        │  no authorization inside
 │    └─ localStorage: whole-object blobs per class, history keyed by student NAME
 ├─ Agent: noise gate → schema → parser (Gemini → Groq → on-device) → planner → diff → commit/undo
 ├─ Voice: Wispr → Sarvam → Groq Whisper → browser speech
 └─ Direct browser calls to Google / Groq / Sarvam / Wispr with keys from build env or localStorage
No server. No database. No CI.
```

| # | Root cause | Findings it explains |
|---|---|---|
| **RC-1** | **No backend.** Secrets, identity, authorization, sync, backup and the audit trail all live in the browser | SF-03, 09, 12, 13, 15, 16, 29; sync and SMS simulated |
| **RC-2** | **Authorization is done in the UI, not the store.** Only `switchClass` checks class scope; every other mutating action trusts the caller | SF-03, 04, 28 |
| **RC-3** | **Storage model.** Whole-object localStorage writes with no versioning, no cross-tab sync and no schema version; student **name** is the primary key; dated history is a separate store that export/import ignores | SF-09, 10, 11, 12, 16, 17, 35 |
| **RC-4** | **The on-device parser is word-list matching with no grammar** for negation, exceptions or dates, a permissive fuzzy matcher, and **guardrails that warn instead of block**, all confirmed by a spoken "ok" | SF-01, 02, 05, 06, 07, 08, 19, 22, 23, 32 |
| **RC-5** | **Deployment drift.** Proxy use decided by a hostname allow-list; the Vercel fix sits unmerged on a side branch; no CI | SF-14, 36, 37 |
| **RC-6** | **Demo stand-ins never replaced.** Simulated noise meter, simulated sync, guessed Wispr protocol, "Sent" recorded on tap, demo reading results saved as real | SF-24, 25, 27, 40 |
| **RC-7** | **Happy-path tests on tiny fixtures, and docs that describe intent rather than behaviour** | SF-20, 36, 45; every RC-4 bug ships green |

---

## 4. Feature status matrix

✅ Working · 🟡 Partial / works with caveats · ❌ Broken · ⛔ Not implemented · **P0 … P4** = changed by that phase's fixes (the rest of the row describes the original state; all phases are on `main`)

| Feature | Status | Notes / finding |
|---|---|---|
| Build, type-check, 156 unit tests | ✅ | Clean. 211 after Phase 1, 233 after Phase 2, 274 after Phase 3, 408 after Phase 4 |
| Login screen, 3 demo users, logout | ✅ | Bypassable on the device (SF-15) |
| 5-wrong-PIN lockout | ✅ P4 | Was 🟡 (reset on reload). Phone-only: kept on the phone, doubles from 30 s to 15 min. Server mode: 15 min on every phone (P3). Devtools can still clear the phone-only count (SF-15) |
| Teacher sees only own classes (normal path) | ✅ P1 | Was 🟡: stale scope (SF-04), ungated clear (SF-03). Now enforced in the store (Phase 1) |
| Typed command → review → save → reload | ✅ | Verified via localStorage after reload |
| Cancel, Undo (same day, LIFO, multi-class, back-dated) | ✅ | Exact deep-equality restore in every case tested |
| Five demo chips (Hinglish, Tenglish, Which Ravi?, Multi-grade, Noisy) | ✅ | All behave as labelled |
| English absences / phonetic names ("Seeta") | ✅ | |
| Ambiguous first name → asks ("Which Ravi?") | ✅ | |
| Names not in roster | ✅ P1 | Was ❌ (SF-05). Now asks; near-misses become "Did you mean…?" |
| Hinglish/Telugu negation | ✅ P1 | Was ❌ inverted (SF-01) |
| "All present except X" | ✅ P1 | Was ❌ (SF-02); Hindi/Telugu forms included |
| Date words ("kal", "yesterday") for writes | ✅ P1 | Was ❌ (SF-06). Now blocks until the teacher confirms today's date |
| Read-only queries ("who was absent yesterday") | ✅ | Yes/no and "how many" questions now answered, not written (Phase 1) |
| Roll numbers in attendance | ✅ P1 | Was ⛔ (SF-22) |
| Hindi/Telugu number words > 20 | ✅ P1 | Was ⛔ (SF-22); up to 59 in Hindi ("saath" left out: it also means "with"), Telugu tens |
| Native-script (Devanagari/Telugu) input offline | ✅ P4 | Was ⛔. Romanised on the phone before parsing (SF-26) |
| Marks entry, out-of-range block | ✅ P1 | Was 🟡 (SF-22). A different spoken "out of" and an ambiguous subject column now ask |
| Diary entry | ✅ P4 | Was 🟡: topic lost when the sentence started with "taught" (SF-44) |
| MDM entry and checks | ✅ P1 | Was 🟡 (SF-19). Meals > roster now needs a deliberate yes |
| Multi-class command | ✅ P4 | Was 🟡: "6A aur 3B dono mein…" dropped 6A; questions across classes were ignored (SF-41) |
| Follow-up corrections ("make that 16", "Which Ravi" answer) | ✅ P4 | Was 🟡: "Sita nahi, Pooja" added instead of replacing (SF-32) |
| Hands-free short replies ("confirm", "undo") via dictation | ✅ P4 | Was ❌: under 8 characters never auto-ran (SF-32) |
| Gemini → Groq → on-device fallback | ✅ | On every error type. P4: each AI call is abandoned after 20 s (was a worst case of about 49 s, SF-44) |
| LLM output validation | ✅ P4 | Was 🟡. Removals, phone overwrites and filled-column deletes need a yes; `setCell` range-checks marks and refuses formulas (P1). Every name, number and removal in an AI answer is now checked against the transcript (SF-21, P4) |
| Manual attendance screen + unsaved guard | ✅ | `beforeunload` guard added (SF-44, P4) |
| Back-fill past date, future date blocked | ✅ | |
| Day-wise history / midnight rollover | ✅ P4 | Repair heuristic removed (SF-10, P2); no longer stuck on yesterday after a draft was open at midnight (SF-38, P4) |
| Excel view edits, add row/column | ✅ P4 | Core columns protected (P1). "Mark all Present" asks before overwriting saved absences; deleting a filled row, column or tab asks first (SF-28, P4) |
| Excel export (.xlsx) | ✅ P2 | Was 🟡 (SF-12). Now includes every recorded day (`Attendance_History`) and can be opened again to restore |
| Excel import | ✅ P4 | Was ❌. Asks for the target class, backs up what it replaces, restores history, never writes the file's status into today (SF-11); title rows, Hindi/Telugu headers, "01" rolls, day-first dates read (SF-18, P2). Column-mapping step added (P4) |
| CSV export | ✅ P2 | Formula-looking text is escaped (SF-31) |
| Class create/rename/delete, students add/remove | ✅ P2 | Roll numbers kept on removal; renames keep history (SF-17 fixed) |
| Staff & PINs | ✅ P4 | Removing a staff member now asks first (SF-28) |
| Headteacher overview numbers | ✅ | Match stored data; the two-tab loss behind the wrong "Marked by" is fixed (SF-09, P2) |
| Activity log, filters, CSV | ✅ P3 | Was 🟡. Server mode: stamped by the server, hash-chained, checkable (SF-29). Phone-only log is still editable |
| Insights / Needs attention math | ✅ P4 | Matches hand calculation. The flag uses the unrounded value and the screen shows 74.5%, not 75% (SF-43) |
| Needs-attention WhatsApp text | ✅ P2 | Was ❌ (SF-30). Built from the student's real reasons (English) |
| Student profile, call / WhatsApp links | ✅ | `tel:+91…`, `wa.me/91…` correct |
| Reports | ✅ P4 | Was 🟡: counted future days and used one max-mark for all rows (SF-43) |
| SMS drafts / "Open in SMS app" | 🟡 P4 | A tap now sets "Opened - not confirmed" and asks "Did you send it?"; "Sent" only on the teacher's yes. iOS link format implemented from Apple's documented forms but not tried on an iPhone (SF-40) |
| Sync | ✅ P3 | Was ⛔ (simulated). Real upload/pull with version checks and conflict handling when a school server is configured |
| Reading check | ✅ P3 | Was 🟡 (SF-27). All engines, long-form mode, demo not saved. Synced with the class register since P4 |
| Voice: browser speech | ✅ P4 | Chrome/Edge only; other browsers now get a plain message and the typing box (SF-42) |
| Voice: Sarvam | ✅ P0 | Was ❌ on Vercel (cross-origin call). Goes through the same-site proxy (SF-14, P0); the Docker proxy now resolves with the container's own DNS (P4). Not tested against the live Sarvam service from the sandbox |
| Voice: Groq Whisper | ✅ P4 | Request format correct; Hindi/Telugu script output is now romanised and read (SF-26) |
| Voice: Wispr Flow | 🟡 | Offline fixed (P0); any 4xx now retires the engine (P4); protocol still unverified, docs host unreachable (SF-25) |
| WAV encoding / resampling | ✅ | Correct at 8-48 kHz. P4: low-pass filter before downsampling (SF-44) |
| Spoken replies (TTS) | ✅ P4 | Was 🟡: now waits for the voice list (`voiceschanged`) before the first reply (SF-44) |
| Noise gate | ✅ P3 | Was ⛔. Measured signal-to-noise from each recording; typed input never gated (SF-24) |
| Offline use of the hosted site | ✅ P3 | Was ⛔. Service worker; offline reload and offline login work (SF-33) |
| Multi-device / school-wide data | ✅ P3 | Was ⛔. Vercel function + Postgres (RC-1); needs the env vars in docs/DEPLOYMENT.md |
| Security headers / CSP | ✅ P3 | Was ⛔. CSP and headers in vercel.json and nginx.conf (SF-37) |
| CI before deploy | 🟡 P0 | Workflow added in Phase 0; needs to be a required check on `main` (SF-36) |

---

## 5. Findings register

| ID | Title | Sev | Status | Layer | RC |
|---|---|---|---|---|---|
| SF-01 | Hindi/Telugu negation inverted | Critical | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-02 | "All present except X" marks X present | Critical | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-03 | Any teacher can wipe the whole school; store has no authorization | Critical | Broken → **Fixed (P1)** | Security / Architecture | 1, 2 |
| SF-04 | Stale class scope: teacher writes to another teacher's class | Critical | Broken → **Fixed (P1)** | Security / Frontend | 2 |
| SF-05 | Unknown names silently resolved to a different child (or two) | High | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-06 | Date words ignored for writes; questions become writes | High | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-07 | "Delete Ravi's maths mark" removes the student | High | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-08 | A head-count command silently flips earlier absentees to Present | High | Broken → **Fixed (P1)** | Business logic | 4 |
| SF-09 | Two open tabs: last writer wins, data and audit lost | High | Broken → **Fixed (P2)** | Storage | 1, 3 |
| SF-10 | "Copied day" repair deletes genuine attendance days | High | Broken → **Fixed (P2)** | Business logic / Storage | 3 |
| SF-11 | Excel upload: writes file's status into today; can overwrite the wrong class | High | Broken → **Fixed (P2)** | Business logic / Frontend | 3 |
| SF-12 | No backup path for dated attendance history | High | Not implemented → **Fixed (P2: file backup; P3: server copy)** | Storage / Architecture | 1, 3 |
| SF-13 | API keys exposed (build-time keys public; Settings keys readable by any role) | High | Risk → **Fixed (P3: server proxy)** | Security / Architecture | 1 |
| SF-14 | Sarvam voice on Vercel calls the API cross-origin; fix is unmerged | High | Broken (likely) → **Fixed (P0)** | Configuration / API | 5 |
| SF-15 | Client-only auth: forged session, editable roles, lockout reset, 10k PIN space | High | Risk → **Fixed in server mode (P3)**; phone-only lockout persists and escalates (P4) | Security | 1 |
| SF-16 | Storage-full failures silent; audit log halves itself | Medium | Partial → **Fixed (P2: reported)** | Storage | 1, 3 |
| SF-17 | Student name is the identity; renames orphan history; roll numbers renumbered | Medium | Broken → **Fixed (P2)** | Storage | 3 |
| SF-18 | Real-world registers import badly (title rows, Hindi headers, CSV zeros) | Medium | Partial → **Fixed (P2 + P4: column mapping)** | Business logic | 3 |
| SF-19 | Guardrails advisory only (meals > roster, wrong class) | Medium | Partial → **Fixed (P1)** | Business logic | 4 |
| SF-20 | Privacy claim "phone numbers and marks never leave the browser" is false | Medium | Broken → **Fixed (P1, docs)** | Security / Docs | 7 |
| SF-21 | LLM replies can stage unrelated destructive changes; `setCell` skips range checks | Medium | Risk → **Fixed (P1 + P4: transcript check)** | Security / Business logic | 4 |
| SF-22 | Parsing gaps: roll numbers, number words > 20, marks routing | Medium | Partial → **Fixed (P1)** | Business logic | 4 |
| SF-23 | Schema picks the first attendance-like tab | Medium | Partial → **Fixed (P4)** | Business logic | 4 |
| SF-24 | Noise gate driven by simulated meter; toggle blocks typed input; false positives | Medium | Not implemented → **Fixed (P3)** | Business logic | 6 |
| SF-25 | Wispr Flow: unverified protocol; sends audio while "offline" | Medium | Broken → **Partial (P0: offline; P4: any 4xx is a hard failure; protocol still unverified)** | API integration | 6 |
| SF-26 | Hindi/Telugu script output unreadable by offline parser | Medium | Partial → **Fixed (P4)** | API integration | 4 |
| SF-27 | Reading check: ignores keys, cuts off slow readers, demo saves fake data | Medium | Partial → **Fixed (P3)** | Frontend / Business logic | 6 |
| SF-28 | Destructive one-tap actions with no confirmation or undo | Medium | Risk → **Fixed (P1 + P4)** | Frontend | 2 |
| SF-29 | Audit log editable and misattributed; undo crosses users | Medium | Risk → **Fixed in server mode (P1: undo; P3: server log)** | Security / Storage | 1 |
| SF-30 | Needs-attention WhatsApp text always claims absence | Medium | Broken → **Fixed (P2)** | Frontend | - |
| SF-31 | CSV export formula injection | Medium | Risk → **Fixed (P2)** | Security | - |
| SF-32 | Spoken corrections and short replies don't work as documented | Medium | Partial → **Fixed (P4)** | Frontend / Business logic | 4 |
| SF-33 | No offline shell; single 935 KB bundle (as measured at the audit; 1,051 KB by Phase 3); blank page on slow 3G | Medium | Not implemented → **Fixed (P3)** | Configuration / Frontend | 5 |
| SF-34 | `xlsx` 0.18.5 high advisories; dev toolchain advisories | Medium | Risk → **Fixed (P2: xlsx; P4: vite 7 / vitest 4, `npm audit` reports 0)** | Security | - |
| SF-35 | Excel dates off by one in some engines; impossible dates accepted | Medium | Risk → **Fixed (P2)** | Business logic | 3 |
| SF-36 | No CI; tests miss every Critical/High parser bug | Medium | Not implemented → **Partial (P0+P1; the required-check setting needs a repository admin)** | Configuration | 5, 7 |
| SF-37 | No CSP or security headers (nginx, Vercel) | Low | Not implemented → **Fixed (P3)** | Security / Configuration | 5 |
| SF-38 | Midnight rollover stuck after a draft was open | Low | Partial → **Fixed (P4)** | Business logic | 3 |
| SF-39 | Voice engine failure bookkeeping gaps | Low | Partial → **Fixed (P4)** | Business logic | 6 |
| SF-40 | SMS marked "Sent" on tap; iOS `sms:` format | Low | Partial → **Fixed (P4; iOS link untested on a device)** | Frontend | 6 |
| SF-41 | Multi-class split drops a class | Low | Partial → **Fixed (P4)** | Business logic | 4 |
| SF-42 | Mic silently disabled without speech support; accessibility gaps | Low | Partial → **Fixed (P4; no screen-reader test)** | Frontend | - |
| SF-43 | Report/insight inconsistencies (rounding, future days, max marks) | Low | Partial → **Fixed (P4)** | Business logic | - |
| SF-44 | Miscellaneous small defects | Low | Partial → **Fixed (P4)** | Various | - |
| SF-45 | README drift from actual behaviour | Low | Partial → **Fixed (P4)** | Documentation | 7 |

---

## 6. Detailed findings

Each finding: **Evidence** (where to reproduce), **Root cause**, **Impact & dependencies**, **Fix** (durable, with effort S < 1 day, M = 1-3 days, L = 1+ week).

### Critical

#### SF-01 Hindi/Telugu negation inverted `[NLU-1]`
- **Evidence:** `evidence/nlu/battery.out`. "Ravi Kumar absent nahi hai" → `ABSENT=Ravi Kumar PRESENTx39 blockers=0`. The same for "Arjun absent ledu" and "Meena absent nahin hai wo present hai". All are confirmable with one "ok".
- **Root cause:** `src/agent/normalize.ts:56`. The plain negators `'nahi hai'`, `'nahin hai'` and `'ledu'` are listed as **synonyms of "absent"** in `ABSENT_RE`, so "absent nahi hai" becomes "absent absent". Only English negation is handled (`normalize.ts:77-79`). The LLM prompt claims this exact sentence works, so behaviour differs depending on whether a key is set.
- **Impact:** The default offline path writes the opposite of what was said. Absence feeds parent SMS drafts, streak alerts and MDM totals.
- **Fix:** Treat `nahi/nahin/ledu/kaadu/not` as a **negation operator** applied to the nearest status word. Keep "nahi aaya" and "raledu" as whole verbs. When negation is ambiguous, ask instead of staging. Add table-driven tests. **M**

#### SF-02 "All present except X" marks X present `[NLU-2]`
- **Evidence:** "All present except Ravi Kumar" → `PRESENTx40`, with `unparsed=["except","ravi kumar"]`. The same for "Sita Devi ko chhod ke sab present". The only signal is a non-blocking "Some words were ignored" note.
- **Root cause:** `localParser.ts:434-447` sets `allPresent`. Exception words are unknown, so the name falls into `unparsed`, and `planner.ts:255` applies all-present to everyone.
- **Impact:** A very common roll-call phrasing produces a false legal record.
- **Fix:** Parse `except / siwaay / chhod(ke|kar) / tappa / minus` into absentees. **General guardrail:** any unparsed token that fuzzy-matches a roster name must block confirmation. **S-M**

#### SF-03 Any teacher can wipe the whole school `[UI-1, DATA-2]`
- **Evidence:** `evidence/ui/screenshots/34-…`, `35-…`, `36-…`, `evidence/data/p5_teacher_wipe.cjs`. Ramesh Sir (teacher, 3B only) goes to Parent messages → Clear Register → confirm. Every class and all attendance history is deleted, and the audit records "Ramesh Sir · Teacher · Cleared all classes".
- **Root cause:** The button is rendered for every role (`SmsExportsPanel.tsx:340-345`, wired in `App.tsx:160,174`). The menu entry is hidden for teachers, but this one isn't. More fundamentally (**RC-2**), the store's mutating actions have no authorization: `resetDemo`, `loadDemoClasses`, `createClass`, `renameClass`, `deleteClass`, `loadUploadedWorkbook`, `updateSettings`, `updateCell`, `addSheet` and `deleteSheet`. Only `switchClass` checks scope (`useShikshaStore.ts:954`).
- **Impact:** Unrecoverable school-wide data loss (there is no backup, SF-12). Any future UI that calls these actions repeats the hole.
- **Fix:** One `authorize(action, classLabel)` guard **inside the store**, reading the logged-in user, called by every mutating action. Gate the panel's reset to headteachers. Make "Clear register" export a backup first. Add a test that runs every destructive action as a teacher. **S-M**

#### SF-04 Stale class scope after user switch `[UI-2]`
- **Evidence:** `evidence/ui/scopeleak.js` and `screenshots/B0-sunita-on-3B.png`. Ramesh (3B) logs out. Sunita (6A only) logs in and lands on **3B**, sees parent phones, and saves "Aarav aur Diya absent". The audit records a "Sunita 3B commit". A reload fixes it.
- **Root cause:** `App.tsx:94-102`. `setClassScope(user.classes)` and `switchClass(allowed[0])` run in the same render. `switchClass`'s closure still holds the previous user's scope (`['3B']`), so it refuses 6A ("Class 6A is not assigned to you"). The effect's dependencies don't change again, so it never retries. Nothing checks that the open workbook is in scope.
- **Impact:** Defeats the purpose of roles on shared phones, especially in one-teacher-per-class schools.
- **Fix:** A single store action `startSession(user)` that sets the scope and the active class atomically. Render nothing class-specific while `workbook.classLabel` is not in scope. **S**

### High

#### SF-05 Unknown names resolved to a different child `[NLU-3, UI-6]`
- **Evidence:** `evidence/nlu/fuzzy_unknown.out`: 8 of 22 names not in the roster were written with no question. Ramesh → Rakesh Singh, Deepa → Deepak Gupta, "Kiran Kumar absent" → **Ravi Kumar and Kiran Rao** both absent. UI: in 3B, "Ravi Kumar absent" saved **Naveen Kumar** (`screenshots/L0-ravi-kumar-to-naveen.png`).
- **Root cause:** `fuzzy.ts:105` accepts a single word at a 0.72 similarity score, and `planner.ts:203-211` turns a non-exact match into a note, not a blocker. `segmentNames` (`fuzzy.ts:147-172`) splits an unmatched two-word name and resolves each word separately, with surnames weighted 0.97.
- **Impact:** Wrong child marked absent, wrong parent messaged. The same resolver is used for marks and removals.
- **Fix:** Auto-accept only exact matches or a score of 0.9 or more with equal phonetic keys on the **first name**; otherwise ask "Did you mean X?". Never split a run into separate students without a conjunction. Show "heard 'Ravi Kumar' → Naveen Kumar" in the review. **M**

#### SF-06 Date words ignored; questions become writes `[NLU-4]`
- **Evidence:** "kal Ravi Kumar absent tha", "yesterday Sita was absent" and "ninna Meena raledu" are all written to **today**, plus 39 others marked present by the first-roll-call rule. "Was Ravi Kumar absent yesterday?" also stages Ravi absent **today**.
- **Root cause:** `kal`, `ninna` and `today` are stop-words (`localParser.ts:245-265`). Only `query.ts` understands day words, and only for who/which/kaun questions (`query.ts:12`).
- **Impact:** Back-dated speech silently rewrites today's roll call for the whole class.
- **Fix:** Extract a date into `ParsedIntent.date` in both parsers. If it differs from the register date, block with "You said yesterday; switch date?". Treat yes/no and how-many questions as read-only. **M**

#### SF-07 "Delete Ravi's maths mark" removes the student `[NLU-5]`
- **Evidence:** "Ravi Kumar ka Maths mark delete karo" → `REMOVE:Ravi Kumar blockers=0`. Confirm deletes his Attendance and Marks rows. Undo restores them.
- **Root cause:** `localParser.ts:800-803`. Removal triggers on any of remove/delete/hatao/nikalo plus any roster name, with no check for the object being deleted. It returns before marks parsing.
- **Fix:** Require an explicit roster object ("student", "register se", "class se"). Make removal a confirmation a bare "ok" cannot satisfy. Route "delete X's mark" to clearing the mark. **S**

#### SF-08 A head-count command flips earlier absentees to Present `[UI-5]`
- **Evidence:** `evidence/ui/flow2.js`. After Arjun, Meena and Kiran were saved absent, "Ravi Teja absent, 39 present" shows "Absent (1): Ravi Teja", and the collapsed list reveals all three flipped to Present. Ravi Kumar's "absent" SMS stays queued after he flips to Present.
- **Root cause:** When the spoken count reconciles only by treating the command as a full roll call, the planner rewrites every other row. The summary hides reversals. This contradicts the README ("later commands change only the students named").
- **Fix:** Never change a saved Absent to Present unless that child is named. If the count requires it, ask. Always list reversals in the summary. **S-M**

#### SF-09 Two open tabs: last writer wins `[DATA-1, UI-3]`
- **Evidence:** `evidence/data/p3_twotabs.cjs` and `evidence/ui/twotab.js`. Tab A saves two absences; a stale tab B saves one. Tab A's absences, sync record **and audit event** disappear.
- **Root cause (RC-3):** Each tab holds the full state and writes whole objects to localStorage (`useShikshaStore.ts:322-341`, `audit.ts:258-272`). There is no `storage` event listener, revision number or merge.
- **Impact:** Silent loss of the "source of truth" history, and the headteacher's "Marked by" line becomes wrong.
- **Fix:** Short term: listen for `storage`/`BroadcastChannel` and lock or reload stale tabs. Durable: store per-day records in IndexedDB with a revision check, and append audit events instead of rewriting them. With a backend (RC-1), the server resolves conflicts. **M**

#### SF-10 "Copied day" repair deletes genuine days `[DATA-3]`
- **Evidence:** `evidence/data/p2_repair.cjs`. On first launch (IST/UTC) the fresh demo history loses 2026-12-05, Ganesh's 3-day absence alert disappears, and the audit actor is "Unknown". Renaming a class and reloading deleted a genuine all-present day.
- **Root cause:** `dayAttendance.ts:100-120` treats "identical to the previous day and no Last_Updated stamp that day" as proof of a copied day. But two all-present days are normal, and Last_Updated keeps only each student's latest stamp. The run-once flag is per class label, so seeding, renaming and clearing re-run it.
- **Fix:** Remove the heuristic, or gate it on a persisted global `schemaVersion` that predates day-wise attendance. Never run it on seeded data. Introduce a versioned migration framework (see SF-16). **S**

#### SF-11 Excel upload corrupts today / overwrites the wrong class `[DATA-4, UI-4]`
- **Evidence:** `evidence/data/p7_upload.cjs`: uploading a file with old marks immediately records them as **today's** attendance. `evidence/ui/manage.js`: uploading `Class_6A_backup.xlsx` while on 7C replaced Class 6A (40 students → 1) without naming it. A file with no class label shows under "Class 6A" and is gone after reload (`screenshots/93-upload-no-class.png`).
- **Root cause:** `loadUploadedWorkbook` (`useShikshaStore.ts:842-885`) skips `hydrateDay`, so the persistence effect saves the file's status column as today. It trusts `detectClassLabel` and silently drops an empty label. The confirm text is generic.
- **Fix:** An import wizard: choose the target class (pre-filled), warn "Replace Class 6A: 40 → 1 students?", back up automatically, map columns, preview, and import the status column only into the date it belongs to. **M**

#### SF-12 No backup of dated attendance history `[DATA-5]`
- **Evidence:** `exportWorkbookXlsx` (`xlsxIO.ts:95-108`) writes only the visible sheets and the SMS queue. History (`attHistory.<class>`) and reading checks are never exported, and re-import puts the status into today (SF-11).
- **Root cause (RC-1, RC-3):** History is a separate store that the file format doesn't model, and there is no server copy.
- **Impact:** Any loss (cleared browser data, new phone, SF-03, SF-09, SF-10, SF-16) is permanent. The "portal-ready" export holds one day.
- **Fix:** Export a day-wise `Attendance_History` sheet plus a metadata sheet with a schema version, and read it back on import. Offer JSON backup/restore. Long term: server storage. **M**

#### SF-13 API keys exposed `[INT-4, UI-12]`
- **Evidence:** Building with fake `VITE_*` keys put all four literally into `dist/assets/index-*.js`, and the Dockerfile bakes them in as build args. Settings keys sit in plaintext in `shikshaflow.settings.v1`; logged in as a teacher, `localStorage` still returns them, and teacher commands spend the headteacher's keys. The current `dist/` and git history contain **no** real keys (verified).
- **Root cause (RC-1):** No server-side secret holder.
- **Impact:** If the Vercel project has any `VITE_*` key set, anyone visiting the site can extract it and run up the bill. Which variables are set on Vercel could not be checked from the sandbox; **check the Vercel dashboard**.
- **Fix:** Vercel serverless functions (or a small service behind nginx) that hold the keys and proxy Gemini, Groq and Sarvam. Never ship `VITE_*` keys in public builds. Keep Settings keys only for a self-hosted single-device mode, with a clear warning. **M**

#### SF-14 Sarvam voice on Vercel: proxy fix unmerged `[INT-1, INT-2]`
- **Evidence:** `sarvamTranscribe.ts:15-18` uses the `/sarvam-api` proxy only on localhost/LAN hosts or in dev, so on `shikshaflow-three.vercel.app` the browser calls `https://api.sarvam.ai` directly. There is no `vercel.json` on `main`. The fix (commit `f61297c`: a `vercel.json` rewrite and always using the proxy path) **exists only on branch `claude/determined-meitner-tq8ljd`**. Docker: on a real domain or a 172.x address the app also bypasses nginx, and with plain `docker run` the nginx resolver `127.0.0.11` refuses (reproduced: 502 after 5 s).
- **Root cause (RC-5):** Proxy use is decided by a hostname allow-list rather than by whether a proxy exists, and the fix was never merged.
- **Impact:** If Sarvam does not allow browser (CORS) calls (unverified; the code's own comments expect a block), the headline "Sarvam for Hindi/Telugu" voice fails on the live site. Every tap pays for a failed call before falling back.
- **Fix:** Merge `f61297c`. Always use the relative path on http(s). In nginx use `${NGINX_LOCAL_RESOLVERS}` and `proxy_ssl_verify on`. Fold it into the SF-13 serverless proxy. **S**

#### SF-15 Client-only auth is bypassable `[DATA-6, UI-9]`
- **Evidence:** Lockout resets on reload (`useAuth.ts:33`, in-memory). `sessionStorage.setItem('shikshaflow.session.v1','u-rao')` + reload logs in as the headteacher. Editing `users.v1` promotes a teacher. The headteacher PIN was cracked from its stored hash in 16 ms (deterministic salt `shikshaflow:<id>`). Deleting `users.v1` restores the published PINs 1111/2222/9999.
- **Root cause (RC-1):** Identity and roles live in editable client storage. The code itself notes it is "not account security" (`users.ts:1-5`).
- **Impact:** Role restrictions, audit attribution (SF-29) and key protection (SF-13) can't be relied on against a curious colleague or pupil.
- **Fix:** Short term (S): persist lockout with backoff, use PBKDF2 with a random salt, 6-digit PINs, never silently re-seed known PINs, hide demo PINs outside demo mode. Real fix (L): server-side auth.

### Medium

| ID | Evidence | Root cause | Fix (effort) |
|---|---|---|---|
| **SF-16** Storage-full silent `[DATA-7]` | `data/p6_quota.cjs`: with storage full, audit/undo/sync writes fail while the toast says "Saved on this phone"; one failed audit write drops 1,500 events | `save()` returns false and callers ignore it (`storage.ts:100`); one blob per object; no budget; no schema version | Single write function that reports failure and prompts an export; move to IndexedDB + `navigator.storage.persist()`; drop the `workbook.v1` mirror; versioned migrations (M) |
| **SF-17** Name is the identity `[DATA-11, UI-11]` | Two "Ravi Kumar" rows collide in history; renaming orphans 3 absences; removing Sita renumbers every roll number (`ManageModal.tsx:120`) | No stable student ID | Hidden `Student_ID`, history keyed by ID, keep Roll_No as entered, cascade renames (M-L) |
| **SF-18** Real registers import badly `[DATA-10]` | Title row → one column; Hindi headers → `role: unknown` (`schema.ts:44-49` strips non-ASCII); CSV turns roll "01" into 1 | Header assumed on row 1; ASCII-only header matcher | Score the first ~10 rows to find the header; Devanagari/Telugu header synonyms; read roll and phone as text (M) |
| **SF-19** Advisory guardrails `[NLU-9]` | "MDM 50" (roster 40) and "Class 3B: …" while 6A is open save with one "ok" | `blocking: false` at `planner.ts:330-349, 385-393, 830-840` | Block meals > roster and a class mismatch, with an explicit override (S) |
| **SF-20** False privacy claim `[NLU-10]` | Captured request: transcript with "Ravi Kumar 18 … 9876543210" sent to Gemini/Groq; follow-up context sends pending marks and full names | README describes only the schema part of the payload | Correct the README and Settings text; optionally redact 10+ digit runs and pending marks (S/M) |
| **SF-21** LLM can stage unrelated changes `[NLU-11]` | Mocked reply turns "Ravi absent" into the removal of 3 other students (trace says "1 absent"); injection sets parent phones; `setCell` mark 999 not blocked | `coerceIntent` checks types, not consistency with the transcript; `setCell` path skips range checks; phone column unprotected | Gate removals/edits on cue words in the transcript; list every change type in the spoken summary; validate `setCell` like marks; protect phone (M) |
| **SF-22** Parsing gaps `[NLU-6/7/8]` | "Roll number 5 absent" → count mismatch; "tees present" → "No student Tees"; "15 out of 25" written into a /20 column; two Maths columns → first chosen | `roll` is a stop-word; number tables stop at 20 (`normalize.ts:13-19`); no `outOf` on marks; `findSubjectColumn` returns `pool[0]` | Roll-number lookup; full 1-100 Hindi/Telugu tables; carry and check `outOf`; ask when several columns match (S each) |
| **SF-23** First attendance tab wins `[NLU-13]` | `Attendance_Nov` before `Attendance` receives today's roll call | `schema.ts:105-114` takes tab order | Prefer the current month or ask once per workbook (S-M) |
| **SF-24** Noise gate not real `[INT-8, NLU-12]` | Meter is random (`useNoiseMeter.ts`); with the saved "noisy" toggle, **typed** commands are rejected; "Ravi absent... Sita absent..." rejected as garbled | Demo stand-in never replaced; gate applied to typed text | Derive dB from recorder RMS; gate mic input only; don't persist the demo toggle; drop "..." as a garble marker (M) |
| **SF-25** Wispr Flow `[INT-11, INT-3]` | Sends `{type:'append', audio, position}`, while current docs describe `audio_packets`; with the app set offline, audio still sent over WebSocket (`useVoice.ts:166` lacks `&& cloud`) | Built before API access; missing online guard | Implement against the official schema with a fixture test; add `&& cloud`; treat any 4xx as a hard failure (S-M) |
| **SF-26** Native script unreadable `[INT-7, NLU-15]` | `parseLocal('रवि नहीं आया')` → no absentees; Groq backup for hi/te returns native script | Roman-only tokenizer; Groq called with `language=hi/te` | Transliterate Devanagari/Telugu → Roman before parsing, or request Roman output (S-M) |
| **SF-27** Reading check `[INT-5, UI-15]` | Only `wisprKey` passed (`ReadingCheck.tsx:60`); recorder stops at 25 s or a 1.4 s pause, and the level-3 passage takes about 68 s at 30 wpm; "2" vs "two" scored missed; "Demo" saves a fake result to the real child | Reuses the short push-to-talk recorder; demo uses the real save path | Pass all keys; long-form recording mode; normalise numbers; don't persist demo runs; manual tap-to-score mode (M) |
| **SF-28** One-tap destructive actions `[UI-10, DATA-12]` | A teacher deletes the `Status` column (voice then says "No attendance tab"); "Mark all Present", "Remove staff" and "Load demo classes" overwrite with no confirm (Load demo wipes real 6A/3B and hides other classes) | Core columns unprotected; no confirm/undo for structural or bulk edits (RC-2) | Protect core columns; route bulk edits through commit/undo; confirm and merge on Load demo (M) |
| **SF-29** Audit log trust `[DATA-8, DATA-14, UI-19f]` | Events editable in localStorage, no hash chain; repair job logs as "Unknown"; actor not reset on logout; Ctrl+Z undoes the previous user's commit, logged as the new user | Mutable client array; module-level actor; device-global undo stack | Hash-chained append-only log; explicit actor; clear the undo stack on logout; server upload for durability (S/L) |
| **SF-30** WhatsApp text claims absence `[UI-8]` | Chandu (100% attendance, reading flag) gets "Chandu has been absent – is everything okay?" | `RiskCard.tsx:24` hard-codes one template | Build the text from `risk.reasons`, per language (S) |
| **SF-31** CSV formula injection `[UI-13]` | Student name `=HYPERLINK(…)` exported verbatim in register CSV and activity CSV (.xlsx export is safe) | No CSV cell escaping (`xlsxIO.ts:122-127`, `ActivityLog.tsx:91-98`) | Prefix `= + - @ \t \r` with `'`; validate imported names (S) |
| **SF-32** Corrections & short replies `[UI-7]` | "Sita nahi, Pooja absent" keeps Sita and adds Pooja; "confirm"/"undo" dictated never auto-run | No "X nahi" removal grammar; auto-run requires ≥ 8 characters (`VoiceHub.tsx:28`) | Auto-run known reply words regardless of length; parse "X nahi / not X" as a removal (S-M) |
| **SF-33** No offline shell / heavy bundle `[UI-17]` | Offline reload → blank page; slow 3G + 6× CPU → 7.2 s blank; one 935 KB chunk including SheetJS | Plain SPA; no service worker; no code-splitting | vite-plugin-pwa precache; inline loading shell; lazy-load SheetJS, Manage, Reports, Excel view (S-M) |
| **SF-34** Dependency advisories `[INT-10]` | `npm audit --omit=dev`: xlsx high (prototype pollution, ReDoS), no npm fix; full audit 7 (2 critical, dev only) | SheetJS stopped publishing to npm at 0.18.5; vite 5 / vitest 2 | Install xlsx from cdn.sheetjs.com (0.20.x); upgrade vite/vitest (S-M) |
| **SF-35** Date parsing `[DATA-9, DATA-14]` | Excel serial dates import a day early under Node in Asia/Kolkata (Chromium fine; Firefox/Safari untested); `"31-02-2026"` accepted; `"12/05/2026"` read as May 12 | Relies on SheetJS local-Date conversion; no date validation | `cellDates:false` + existing UTC conversion; validate by round-trip (S) |
| **SF-36** No CI; tests miss real failures `[NLU-18]` | `.github/` absent, 0 workflows; Vercel deploys every push; 98 agent tests use 3-12 students and demo sentences | Tests built around the demo script | GitHub Action running `tsc`, `vitest` and `build` on PRs, required before merge; turn the 77-command battery into a table-driven test on the 40-student roster (S + M) |

### Low

| ID | Summary | Fix |
|---|---|---|
| **SF-37** `[INT-9]` | No CSP, X-Frame-Options, nosniff, Referrer-Policy or Permissions-Policy (nginx or Vercel); nginx version disclosed; `index.html` cacheable | Add the headers in nginx and `vercel.json`; `server_tokens off`; `no-cache` on `index.html` (S) |
| **SF-38** `[DATA-13]` | A draft open at midnight → app stays on yesterday afterwards (banner warns); `dayRef` updated before the dirty check (`useShikshaStore.ts:1168-1175`) | Update `dayRef` only when the rollover happens (S) |
| **SF-39** `[INT-6]` | A rejected Sarvam key is retried on every tap when Groq succeeds; going offline mid-recording sends to Wispr with an empty key and the stop button stops working | Capture the engine and key at recording start; record dead engines on any hard failure (S) |
| **SF-40** `[UI-14]` | "Open in SMS app" marks "Sent" even if nothing opened; iOS needs `&body=` (unverified) | Status "Opened"; ask "Did you send it?" on return; choose the separator per platform (S) |
| **SF-41** `[NLU-14]` | "6A aur 3B dono mein sab present" marks only 3B; multi-class questions are ignored | Share the predicate across empty segments; pass queries through (S) |
| **SF-42** `[UI-16, UI-18]` | Mic greys out with no reason in Firefox; no focus trap in modals; unlabeled inputs; 15 px buttons; some contrast below WCAG | Inline hint + "Type instead"; shared focus-trapped `<Modal>`; 44 px targets (S-M) |
| **SF-43** `[DATA-14]` | 74.5% shows as 75% and isn't flagged; Reports counts future days and uses row 1's max marks for all rows | Compare unrounded values; filter `<= today`; per-row max (S) |
| **SF-44** misc | Diary topic lost after "taught" (`localParser.ts:601-610`); back-fill stamps the current time; MDM rows out of date order; no `beforeunload` guard for drafts; SheetViewer mounted twice on phones; activity CSV filename uses the UTC date; worst-case LLM wait about 49 s (no global deadline); resampler has no anti-alias filter; no `voiceschanged` listener | Individually S |
| **SF-45** | README drift: demo chip names and "Undo Last Commit" button; "does not do its own speech recognition"; engine order missing Sarvam; "rejects input above 70 dB"; "works fully offline"; privacy statement (SF-20) | Rewrite README sections to match behaviour; mark simulated features clearly (S) |

---

## 7. Dependencies between issues and recommended order of work

```
RC-1 No backend ──► SF-13 keys, SF-15 auth, SF-29 audit, SF-12 backup, SF-09 conflicts, sync
     │
     └─ RC-2 store authorization (SF-03, SF-04, SF-28) can be done now, without a backend,
             and becomes the server-side check later

RC-3 storage model ──► SF-17 stable IDs must come before SF-12 history export and SF-11 import wizard
                       (otherwise exported history is keyed by names that change)
                   └─► schemaVersion/migrations must come before removing SF-10's heuristic safely

RC-4 parser grammar ──► SF-01/02/06/07/32 share one fix: a small intent grammar
                        (negation operator, exception list, date phrase, object of verb)
                   └─► "block when unsure" policy (SF-05, SF-19, SF-21) is a separate small change
                        in the planner that protects against every future parser gap

SF-36 CI + table-driven tests should land FIRST, so each fix above is locked in
```

### Phase 0: today (hours)
1. ✅ Merge the Vercel fix `f61297c` (SF-14). Merged to `main` with Phases 0-3.
2. ✅ Hide "Clear Register" for teachers (SF-03, symptom-level stop-gap) and add `&& cloud` for Wispr (SF-25). Verified in the browser: teacher sees no button, headteacher's clear still works; with the app offline, Wispr is no longer chosen and no WebSocket opens. The store-level authorization followed in Phase 1, item 8 ✅.
3. ⏳ Check the Vercel dashboard: remove any `VITE_*` API keys from the public project (SF-13). Needs the project owner.
4. ✅ Add a CI workflow (`.github/workflows/ci.yml`: tests, type-check + build, single-file build). ⏳ Making it a required check on `main` needs a repository admin. The Docker `resolver 127.0.0.11` problem with plain `docker run` (left open from SF-14) was fixed in Phase 4.

### Phase 1: record correctness (about 1 week)
The rule behind all four items: **a command may be saved with one tap, or one spoken "confirm", only when it says exactly what will happen.** Whenever the agent had to guess, it now stops and asks, or needs a deliberate "yes" tap. A spoken "confirm" cannot skip that step.

5. ✅ **Table-driven tests on the real 40- and 32-student demo registers** (`src/agent/rollCall.test.ts`, 51 cases through the same `runTurn` the app uses, no AI key), plus `coreColumns.test.ts`. The suite went from 156 to 211 tests, and every Critical/High parser finding now has a test that failed before the fix.
6. ✅ **Parser grammar** (`normalize.ts`, `localParser.ts`, `query.ts`, `fuzzy.ts`):
   - Negation: "absent nahi hai", "absent ledu", "is not absent" and "absent tha lekin aa gaya" all mean present (SF-01).
   - Exceptions: "except", "ke siwa", "chhod ke" and "tappa" mark the named children absent and the rest present (SF-02).
   - Day words: kal, parso, ninna, yesterday and tomorrow are detected, and yes/no and "how many" questions are answered instead of written (SF-06).
   - Removal: it needs a remove verb plus a student object, so "Ravi ka Maths mark delete karo" removes nothing (SF-07).
   - Roll numbers: "roll 12 aur roll 14 absent" (SF-22).
   - Number words: Hindi up to 59 and the Telugu tens (muppai, nalabhai, …). A spoken "out of N" is recorded (SF-22).
   - Unknown names: a multi-word unknown name is kept whole, so "Kiran Kumar" is no longer split into Kiran Rao plus Ravi Kumar (SF-05).
7. ✅ **Planner "block when unsure"** (`planner.ts`). Each of these is a blocking item with fixes on the review card; "(you said yes)" marks one the teacher has accepted:
   - a name that was not said clearly → "Did you mean X?"
   - an unknown name → ask, or "Leave X out"
   - unplaced name-like words
   - Present overwriting absences already saved (SF-08)
   - meals more than the roll
   - a command for another class
   - another day
   - removing a student
   - deleting a filled column
   - a spoken maximum that differs from the column's maximum
   - an ambiguous subject column
   - a phone overwrite
   - a mark outside its range
   - a formula string

   The new `acknowledge` fix records the teacher's deliberate yes, and any follow-up resets it (SF-05, 08, 19, 21 in part).
8. ✅ **Store-level authorization** (`useShikshaStore.ts`):
   - Every data-changing action starts with `may('school')` or `may('class', label)`. School-level actions include clear, demo data, upload, create/rename/delete class and API keys. Class-level actions include confirm (every class in a multi-grade plan), undo (every class it touches), cell, row, column and tab edits, manual attendance, meals, MDM sync and reading checks. A refused action changes nothing, shows a message, and is logged as **"Access refused"** (SF-03).
   - The session lives in a ref that `startSession` sets synchronously from a layout effect. `switchClass` reads that ref, so a teacher can no longer inherit the previous user's scope. The UI also shows "Opening your class…" rather than ever rendering another class's register (SF-04).
   - Core columns (name, status, date, meal count, …) can no longer be deleted or renamed (SF-28, in part).
   - Logging out clears the undo stack, so the next person cannot undo the previous person's save (SF-29, in part).
   - API-key changes by a non-headteacher are stripped from `updateSettings` (SF-13, in part).
   - The README and Settings privacy text now say what is really sent (SF-20).

**Verified:**
- `tsc -b`, 211/211 tests, `build` and `build:single` all pass.
- The NLU audit battery was re-run and diffed; every changed outcome was an intended one.
- Playwright on the production build:
  - SF-04 repro: Ramesh logs out and Sunita (6A only) logs in. She now lands on 6A and her save goes to 6A; it went to 3B before. (`evidence/ui/phase1-access.js`)
  - Teacher calls: `resetDemo`, `loadDemoClasses`, `deleteClass`, `createClass` and `switchClass('6A')` all changed nothing and logged "Access refused". A teacher's API-key change was dropped while their mute setting was kept. Their own `markAllPresent` still worked. (`phase1-guards.js`, using a temporary debug build that is not committed)
  - A teacher can still add a student to their own class (`phase1-teacher-students.js`).
  - The headteacher's clear and demo reload still work.

**Known limits at the end of Phase 1** (the last five were closed later: SF-29 in Phase 3 for server mode, the rest in Phase 4):
- This authorization runs in the browser. Someone with devtools can still edit localStorage directly. Only a server closes that (RC-1, SF-15, Phase 3).
- "Remove Ravi absent mark" now stops with "No student matches 'Remove Ravi'". That is safe, but the wording is poor.
- Checking an AI-proposed change against the words actually spoken is not done yet (rest of SF-21).
- "Mark all Present" and "Remove staff" still have no confirmation (rest of SF-28).
- The audit log is still editable (rest of SF-29).
- Spoken corrections such as "Sita nahi, Pooja" and short dictated replies (SF-32) are still open.

### Phase 2: data integrity (about 1-2 weeks)
9. ✅ **Stable identity, versioned storage, no guessing repairs** (SF-17, SF-10).
   - **Storage version and migrations:** a global `shikshaflow.schemaVersion` plus numbered migrations in `src/store/migrations.ts`. They run once per device from `main.tsx`, before anything reads storage, and the version survives "Clear register".
     - Step 1 moves a lone legacy register into class storage and deletes the duplicate `workbook.v1` mirror, which halves storage use.
     - Step 2 gives every student a permanent `Student_ID`.
   - **The copied-day repair heuristic is deleted**, so no attendance day is ever removed by a guess. A fresh install is detected by "no data and no version", so clearing the register no longer re-seeds the demo on reload.
   - **Student identity** (`src/lib/students.ts`):
     - The ID is hidden in the grid, protected as a core column, and kept through export and import.
     - A rename (manage screen or Excel-view edit) carries every day of history, the marks row and reading checks to the new name.
     - Removing a student keeps everyone else's roll numbers.
     - A name already in the class can't be added again, whether by voice, the manage screen, an Excel-view rename or an import.
   - **Design choice:** dated history is still keyed by name. That is equivalent while names are unique per class and every rename cascades, and it avoids rewriting the ten modules that read history. A re-key by ID belongs with the Phase 3 server schema.
10. ✅ **Two tabs and full storage** (SF-09, SF-16), done with revisions on localStorage rather than IndexedDB (see the note below).
   - **Two tabs:**
     - Every class register carries a `rev`. `saveClassWorkbook` refuses to overwrite a revision this tab didn't read and reports `conflict`. The store then shows the newer register and says "NOT saved: … changed in another tab".
     - Tabs listen for `storage` events, so they normally pick up each other's saves within a moment, and a pending voice preview is rebuilt on the fresh register.
     - Registers re-read from storage are never written back.
     - Today's history is written only when this tab's attendance column changed. This closes a race found while verifying: a tab could reload half-way through another tab's save, and a marks edit would then wipe that tab's attendance.
     - The activity log merges with what is stored instead of overwriting it.
   - **Full storage:** every write goes through `lib/persist.ts`, which reports failures.
     - A warning stays on screen with a *Download backup* button until that key saves again.
     - "Saved on this phone" is shown only after the write succeeded.
     - The audit log no longer drops half its events when storage is full.
     - `navigator.storage.persist()` is requested.
11. ✅ **History in export and import, and a safe import** (SF-12, SF-11, SF-18 in part, SF-35).
   - **Export:** the .xlsx now carries `Attendance_History` (every day, one row per student) and `ShikshaFlow_Info`, so the export is a full backup.
   - **Import dialog:**
     - asks which class the file is for and shows "Class 6A will be replaced: 40 → 1 students", in red when the file has fewer students;
     - downloads a backup of the class (with history) before replacing it;
     - restores history from the file;
     - never saves the file's Status column as today's attendance;
     - refuses files with repeated names.
   - **Reading files:**
     - the header row is detected among the first ten rows, so title rows are skipped;
     - Hindi and Telugu column titles are understood;
     - CSV is read as text, so "01" rolls, 10-digit phones and day-first dates survive;
     - Excel date cells are converted in UTC, so the day is the same in every time zone (tested in IST, PST and NZ);
     - impossible dates such as 31-02 are rejected.
12. ✅ **Small items** (SF-31, SF-30, SF-34):
   - CSV cells starting with `= + - @` get an apostrophe, in both the register CSV and the activity CSV.
   - The needs-attention WhatsApp text is built from the student's real reasons.
   - `xlsx` now comes from cdn.sheetjs.com (0.20.3). `npm audit --omit=dev` reports 0 vulnerabilities.

**Verified:**
- `tsc -b`, 233/233 tests, `build` and `build:single` all pass.
- New unit tests cover migrations, quota reporting, audit merging, revision conflicts, identity and renames, xlsx and CSV reading, history round-trip, CSV escaping and parent messages.
- Playwright on the production build (`evidence/ui/phase2-*.js`):
  - **Two tabs:** tab B prepares a marks change, tab A saves attendance and meals, then tab B saves. Both changes are kept and both commits are in the log. The race above reproduced 1 run in 3 before the fix, and 0 in 10 after.
  - **Full storage:** a toast says "NOT saved…", the warning banner stays up, and after space is freed it clears and the next save works. The demo history has all 10 days (SF-10).
  - **Import:** a one-student "Class_6A_backup.xlsx" opened while on 3B names Class 6A, warns 40 → 1 and can be cancelled. Re-importing the export downloads `Backup_Class_6A_…xlsx` first and restores all 10 days exactly. A file opened as a new class 7C does not turn its Status column into today's attendance.
  - **Rename:** "Sana Qureshi" (4 absences) → "Sana Qureshi Rao" keeps all 4 absences, the same ID and the marks row. Removing roll 01 leaves 02, 03, 04… unchanged.
  - The Phase 1 access checks still pass.

**Not done at the end of Phase 2** (column mapping, the dev advisories and the English-only parent message were closed in Phase 4):
- **IndexedDB was not adopted.** The revision checks fix the lost-update bug on localStorage, and a full phone is now reported, but capacity is still about 5 MB per site. Moving storage now would be done twice, because Phase 3 makes the server the source of truth. It is a candidate for the offline cache then.
- **No column-mapping step in the import (rest of SF-18).** A register with unusual headers imports, but the manage screen still assumes English column names.
- **Dev tooling advisories.** `npm audit` still reports 6 dev-only advisories (vite 5, vitest 2, esbuild); upgrading to vite 6/vitest 3 is a separate change (rest of SF-34).
- **English-only parent message.** The WhatsApp text is English only, as before.
- **History is still keyed by name** (see the design choice in item 9).
- **The setup for `npm install` changed.** It now needs cdn.sheetjs.com, which Vercel and GitHub Actions can reach. This sandbox needed a network allowance for it.

### Phase 3: architecture (2-4 weeks)
13. Minimal backend (Vercel functions + a hosted DB such as Supabase or Firebase): key-holding proxy for AI and voice, real accounts and roles, server-side authorization, server copy of records and audit log, real sync (RC-1: SF-13, 15, 29, 12; sync).
14. PWA offline shell, code-splitting, security headers (SF-33, 37).
15. Replace the demo stand-ins: real noise level, verified Wispr protocol, reading-check long-form mode (SF-24, 25, 27).

#### Phase 3 status (done; merged to `main`)

**13. School server (RC-1).** One web-standard handler (`server/app.ts`) runs as a Vercel function (`api/router.ts`), inside `npm run dev`/`vite preview`, and in the tests. Storage is Postgres (`server/store/postgres.ts`, any hosted Postgres) or in memory for development. Setup and every variable: [docs/DEPLOYMENT.md](DEPLOYMENT.md).
- **Accounts and roles (SF-15).** First headteacher created with a one-time `SETUP_TOKEN`. PINs (4-8 digits) hashed with scrypt, per-user salt and a server-secret pepper. 5 wrong PINs lock the account for 15 minutes across all phones; 30 attempts per 15 minutes per address. Signed 12-hour sessions; the staff row is re-read on every request, so a PIN reset, role change or removal ends sessions at once. Teachers can only read and save their own classes; staff, class creation/rename/delete and the full log are headteacher-only. All of this is enforced on the server.
- **Keys (SF-13).** Gemini, Sarvam and Groq keys are server environment variables; phones call `/api/proxy/...` (30 a minute and 1,500 a day per person, 4 MB bodies). `VITE_*` keys are no longer read and no key is in the bundle (checked by Playwright).
- **Server copy and real sync (SF-12, simulated sync).** Each class is stored with a version. A save names the version it was based on; if another phone saved first the server returns 409 and its copy. The phone (`src/lib/serverSync.ts`) keeps a persistent upload queue, works offline, shows the school copy on conflict, re-applies only its own attendance entries for days the other phone did not touch, backs up its version and tells the teacher. Pull at login, every 2 minutes and on focus. The header badge shows what is waiting.
- **Audit log (SF-29).** Events upload to the server, which stamps the logged-in actor (the phone's claimed actor is kept separately), and hash-chains them under a lock. `GET /api/audit/verify` (headteacher) reports the first broken link; the Activity log has a *Check school server log* button.
- **Offline login.** A phone that logged in online keeps a PBKDF2 check of the PIN for 14 days; it grants no server access, and queued changes upload at the next online login.

**14. PWA, splitting, headers (SF-33, SF-37).** A build-generated service worker precaches the app (network-first for pages, cache-first for hashed assets, never `/api`); offline reload works. SheetJS and the menu screens load on demand: the main bundle went from 1,051 KB (338 KB gzip) to 499 KB (162 KB gzip), with an inline loading shell. CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy and HSTS are set in `vercel.json` and `nginx.conf`; no CSP violations in any flow.

**15. Stand-ins (SF-24, 25, 27).**
- **Noise (SF-24).** The random meter and the saved "noisy classroom" switch are gone. Each recording is measured (`src/voice/signal.ts`): the voice level versus the background in the same recording, from 50 ms frames. Under 10 dB above the background, the recording is rejected. Typed text is never gated, and "..." is no longer treated as garble.
- **Reading check (SF-27).** Uses every engine the command mic can use, in long-form mode (5 s pause allowed, 2.5 minute limit). The demo reading is not saved. Number words ("three") match digits.
- **Wispr (SF-25): not done.** The docs host (api-docs.wisprflow.ai) is blocked by this sandbox's network policy, so the protocol could not be checked. The integration is marked experimental in Settings and has request-format tests.

**Verification.** 274 tests pass (28 files), including the server suite against real Postgres 16 and a two-phone sync test against the real handler; CI now runs Postgres too. `npm run build` and `npm run build:single` pass; `npm audit --omit=dev` finds 0 vulnerabilities. Playwright scripts in `docs/assessment/evidence/phase3/` cover: two phones on one server (upload, roll call reaching the other phone, actor stamping, chain check, teacher refused, lockout across phones, no keys in the bundle), phone-only mode unchanged, CSP and offline reload, offline login with later upload, and the stand-in fixes.

**Still open after Phase 3** (reading-check sync, the saved offline toggle and the Docker resolver were closed in Phase 4):
- **Wispr protocol** unverified (above).
- **Reading checks** are not synced to the server.
- **Offline-login checks** on the phone could be brute-forced by someone holding the phone (a 4-digit PIN is weak); they give no server access. Prefer 6-digit PINs.
- **Changing `SESSION_SECRET`** invalidates every stored PIN (it is part of the hash).
- **Docker image** is phone-only (static nginx). Vercel caps request bodies at about 4.5 MB.
- **"Simulate offline"** is still a saved developer toggle in Settings.
- **To do on Vercel:** set the variables in docs/DEPLOYMENT.md, delete the old `VITE_*` keys and rotate them at each provider, and make the CI check required on `main`.

### Phase 4: the remaining Medium and Low findings (merged to `main`, pull requests 19 and 20)

Everything that was still open after Phase 3 and could be fixed in code. Each item has tests that fail without the fix unless marked otherwise.

**16. Understanding what was said.**
- **Hindi and Telugu script (SF-26).** `src/agent/translit.ts` romanises Devanagari and Telugu before any parsing (commands, day words, questions, follow-up replies, multi-class splitting): Hindi schwa deletion, vowel signs, anusvara, number words, and the loan-word spellings speech engines produce ("अब्सेंट", "ఆబ్సెంట్", "एमडीएम"). "रवि कुमार और सीता अब्सेंट हैं" and "మీనా కుమారి మరియు కిరణ్ రావు ఆబ్సెంట్" now give the same plan as their Roman forms on the 40-student register. Names are still matched by sound against the class list, so an unusual spelling leads to a question, not a guess.
- **Corrections and short replies (SF-32).** "Sita nahi, Pooja", "not Sita, Pooja", "Sita ki jagah Pooja" and "instead of Sita, Pooja" take the first child out of the pending preview and put the second in her place. It is handled on the phone before any AI is asked, and only when the first name is actually in the preview. A dictated "confirm", "undo", "cancel" or "haan theek hai" now runs by itself although it is shorter than a normal dictation burst.
- **AI answers are checked against the transcript (SF-21).** `src/agent/verify.ts`: every student name, mark, count, phone number, removal, added student, rename and cell value in a Gemini or Groq answer must be traceable to the words spoken (or to the pending preview on a follow-up). Anything that is not becomes a blocking item, "The AI added something you did not say", that a spoken "confirm" cannot skip. The mocked attacks from the audit (three extra removals, a parent phone overwrite) are now blocked.
- **Which tab (SF-23).** When a workbook has several tabs of the same kind, the one named for the current month wins, then a tab with no month in its name, then other months. `Attendance_Nov` before `Attendance` no longer takes December's roll call.
- **Multi-class (SF-41).** "6A aur 3B dono mein sab present" applies to both classes, and a question across classes ("6A aur 3B mein kaun absent tha") is answered for each instead of being ignored.
- **Smaller parser items (SF-44).** "I taught fractions in period 3" keeps its topic. "Remove Ravi's absent mark" now marks Ravi present instead of stopping with "No student matches 'Remove Ravi'". Each AI call is abandoned after 20 seconds and the next parser is tried.

**17. Data.**
- **Import column mapping (SF-18).** The import dialog shows which tab and columns were read as the student list, with a sample ("Read as: 1 · Asha Kumari · 9848012345"). When the name column is not recognised it asks; otherwise the choices are folded away. Chosen columns are renamed to the standard names on import (`src/lib/importMapping.ts`), a clashing column is kept as `<name>_in_file`, and missing roll numbers are filled in.
- **Reading checks sync.** They travel inside the class register on the server and are merged by check id, so two phones cannot overwrite each other's (two-phone test in `serverSync.test.ts`). No database change. The merge only adds: a check dropped on one phone can come back from another that still holds it.
- **Midnight and back-fill (SF-38, SF-44).** The day no longer sticks on yesterday when a draft was open at midnight. A day filled in later is stamped with the real time of entry. Meal and diary rows are exported in date order (stored order is unchanged, because Undo relies on it). Leaving the page with unsaved taps asks first.
- **"Try it offline" is no longer saved.** It was a saved Settings toggle that could leave a phone silently offline after a reload; it is now a test switch for the current sitting only.
- **Phone-only PIN lockout (SF-15, in part).** Wrong-PIN counts are kept on the phone, so a reload no longer gives five fresh tries, and each lock in a row doubles the wait (30 s up to 15 minutes). Someone with devtools can still clear it; only the school server is a real boundary.

**18. Voice.**
- **Engine bookkeeping (SF-39, SF-25 in part).** A recording keeps the engine and key it started with. Any 4xx retires that engine for the session, including when the backup engine rescued the recording. Going offline mid-recording no longer sends audio, and the stop button always stops.
- **No speech support (SF-42).** Where the browser cannot listen at all, the mic area says so and offers typing.
- **Sound (SF-44).** Downsampling uses a windowed-sinc low-pass filter (a 7 kHz tone no longer folds into the speech band at 16 kHz). Spoken replies wait for the browser's voice list before the first reply.
- **Docker (SF-14 remainder).** `nginx.conf` is installed as a template; the Sarvam proxy uses the container's own DNS servers and now verifies Sarvam's certificate. Checked in containers: plain `docker run` gets the host's resolvers, a Compose-style network gets `127.0.0.11`, and `nginx -t` passes in both.

**19. Screens.**
- **Confirmations (SF-28).** "Mark all Present" asks only when it would overwrite a saved absence, and names the children. Removing a staff member, loading the demo classes over existing classes, and deleting a filled row, column or tab all ask first. Empty rows, columns and tabs go without a question.
- **Parent messages (SF-40).** Tapping the SMS link sets "Opened - not confirmed" and asks "Did you send it?"; a message is "Sent" only on the teacher's yes, and "Not yet" returns it to a draft. Link formats per platform are in `src/lib/smsLink.ts`.
- **Accessibility (SF-42).** One shared hook (`src/hooks/useModalFocus.ts`) gives every dialog and the menu a focus trap, Escape to close and focus back to the opener. Unlabelled inputs and icon buttons have names, touch targets are at least 44 px on phones (in the dense Excel grid the tap areas of neighbouring icons overlap by a few pixels), and the green and amber used behind white text were darkened to pass 4.5:1.
- **Reports and insights (SF-43).** The 75% flag and the number shown agree (74.5% is shown as 74.5%). Reports ignore future days and use each row's own maximum marks.
- **One register view on phones (SF-44).** The Excel view was mounted twice; it is now rendered once for the screen in use. The activity CSV file name uses the local date.

**20. Tooling and docs.**
- **Dev advisories (SF-34).** vite 5 → 7.3, vitest 2 → 4.1, plugin-react 4 → 5. `npm audit` reports 0 vulnerabilities (it was 6, two critical, all dev-only). An `overrides` entry pins every package to the project's own vite; without it npm 10 crashes while resolving vitest's optional peers. Node 20.19 or newer is enough, so CI and the Dockerfile are unchanged.
- **README and deployment guide (SF-45).** Rewritten where they no longer matched: demo buttons, Undo, voice engine order, what works offline, what is sent to AI services, native-script input, reading-check sync, Docker.

**21. Found on the live site after Phase 4 was deployed.** The sandbox could reach `shikshaflow-three.vercel.app` for the first time, so the deployed site was checked directly.
- **The school server never started on Vercel (new, Critical for server mode).** Every `/api/*` request answered `500 FUNCTION_INVOCATION_FAILED`, so the site silently ran in phone-only mode: no accounts, no sync, no server-held AI keys. Cause: `package.json` has `"type": "module"`, so the function runs as native ES modules, and Node does not guess file extensions; `api/router.ts` and `server/*.ts` imported each other without one. Vite and the tests resolve that, which is why Phase 3 passed everywhere except the one place it could not be run. Fix: relative imports in `api/` and `server/` name the compiled file (`./config.js`); `server/esmImports.test.ts` compiles each deployed file and fails on any import without an extension. Reproduced and verified by compiling the files per file to ES modules and loading `api/router.js` in Node: `ERR_MODULE_NOT_FOUND` before, `/api/health` 200 after.
- **Checked on the live site (deployed Phase 4 build):** the page, the service worker and the security headers are served; no API key is in the published JavaScript; `/sarvam-api/speech-to-text` reaches Sarvam (it answers "invalid API key" itself, so the SF-14 proxy works); a demo teacher can log in and a typed Hinglish command gives the right review, handled by the on-device parser. With the server down and no key typed into Settings, **no command reached Gemini or Groq**.
- **Checked again after the fix was deployed (pull request 20):**
  - `/api/health` answers 200: `{"server":true,"configured":false,"reachable":false,…,"ai":{"gemini":false,"groq":false,"sarvam":false}}`. The function starts; no database, session secret or AI key is set in Vercel.
  - `/api/auth/login` and `/api/proxy/gemini/…` answer 503 "The school server is not set up (DATABASE_URL and SESSION_SECRET)" instead of crashing. The login screen says "This phone only: no school server".
  - **The route to the AI works.** With a made-up Gemini key saved in a throwaway browser, a typed command was sent to `generativelanguage.googleapis.com` (key in the header, not the URL), Google answered 400, and the app said "Gemini API key rejected (400) - used the offline parser instead" and still produced the right review. No Content-Security-Policy violation.
  - **Not seen:** a real answer from Gemini, Groq or Sarvam, because no real key exists on the site or in the sandbox.
  - Scripts: `docs/assessment/evidence/phase4/phase4-live-site.cjs` and `phase4-live-ai-route.cjs`.
- **Two leftovers closed:** "Load demo classes" now keeps the school's other classes and asks only when a class with a demo class's name would be overwritten; the needs-attention parent message follows the parent-message language in Settings (Hindi and Telugu texts added, written without gendered verb forms; they should be read once by a native speaker).

**22. API test, 6 December 2026 (after pull request 21).** Every route of the school server and every call to an AI or speech provider was exercised. No real provider key exists anywhere, so each provider was called with a made-up key: the test proves the request reaches the provider and that a refusal is handled, not that a real answer comes back.
- **School server, compiled the way Vercel runs it (ES modules) against Postgres 16: 41 of 41 checks pass.** Health; first-time setup (wrong code 403, create 201, repeat 409); staff add and the public staff list without PIN data; wrong PIN 401 with attempts left; login; `auth/me`; a tampered token 401; a teacher cannot create a class (403) or read another teacher's class (403); class create, save with a reading check, a stale save refused with 409 and the school copy returned; rename; delete; activity-log upload stamped with the logged-in user, refused actions logged, hash chain intact; the Gemini proxy reaches Google (400 "API key not valid"), an odd model name is refused (400), the Groq chat and speech proxies reach Groq (401), the Sarvam proxy reaches Sarvam (403); a proxy call without a login is 401 and no answer contains a key; a PIN reset ends the old session; five wrong PINs lock the account (423); the last headteacher cannot be removed (409); an unknown route answers 404 as JSON.
- **The app against that server (Playwright, production build):** login pulls the class list and the register; a typed command goes to `/api/proxy/gemini/…` (400), then `/api/proxy/groq/chat` (401), then the on-device parser, and the review is correct; Save sends `PUT /api/classes/6A` and `POST /api/audit` (both 200); a recording goes to `/api/proxy/sarvam/stt` (403), then `/api/proxy/groq/stt` (401).
- **Live site:** all 21 routes reach the function and answer JSON (health 200, the rest 503 "not set up" because no Vercel variable is set). In a throwaway browser with made-up keys, a command reaches `generativelanguage.googleapis.com` (400) and `api.groq.com` (401) and falls back to the on-device parser with the correct review; a recording reaches Sarvam through `/sarvam-api/speech-to-text` (403) and Groq Whisper (401). Nothing is blocked by the content security policy or by CORS.
- **One fault found and fixed:** when the speech service refused a recording, the screen said "The microphone didn't work", although the microphone had recorded. It now says "Your words could not be turned into text" and shows the reason (for example "Sarvam rejected the API key") directly beneath. `useVoice` reports whether the microphone or the speech step failed (`errorSource`).
- **Not proven:** a real answer from Gemini, Groq or Sarvam (needs a real key), and server mode on the live site (needs the Vercel variables). Scripts: `docs/assessment/evidence/phase4/api-*.{mjs,cjs}`.

**23. Student identity in the attendance history, and 6-digit PINs (after the API test).**
- **Dated attendance is stored by Student_ID, not by name.** Before, every day was kept under the student's name. Three things followed: a rename had to rewrite every day; a second phone that had not yet seen the rename uploaded its day under the old name, where no report found it; and a new student who took a former student's name inherited that student's days. Now the history on the phone and on the school server is keyed by the permanent Student_ID each row already had (`lib/studentHistory.ts`). A rename changes nothing in it. Reports, the needs-attention list and the agent still read by name, through a view built for the students in the register today.
- **Students who leave keep their record.** Their days stay in the history; `workbook.left` remembers the name and roll number behind each ID, and the Excel backup lists them by name. Re-saving a day no longer drops the mark of a student who has since left. The backup's history tab now carries a `Student_ID` column, so a backup opened after a rename still ties each line to the right student.
- **Old data is converted, not lost.** A one-time step (storage version 3) moves each class's history onto IDs. A name in the old history that is no longer in the register becomes a former student. A copy on the school server last saved by an older version is converted when a phone downloads it, and uploaded again; if two phones convert the same copy before either uploads, the second one's marks are matched to the first one's IDs by name. A plain Excel register that replaces a class keeps each student's ID by name.
- **Mixed versions (school-server mode):** a phone still running the previous version of the app reads the history by name, so it shows no past attendance for a class that a newer phone has converted, until it updates (the app updates itself on the next launch with a connection). Marks it uploads meanwhile are converted by the newer phones.
- **Names must still be different within a class.** Two students with the same name still have to be told apart in the register (an initial, the father's name), because a teacher speaks a name, and marks and reading checks are looked up by it.
- **PINs can be 6 digits.** The app only accepted 4 digits, although the deployment guide already advised 6. A PIN is now 4 or 6 digits, for staff added on the phone and on the school server, and the setup screens ask for 6. The keypad checks the PIN at the last digit when the phone knows the length (phone-only profiles; school-server profiles after one successful login on that phone) and shows an OK button otherwise. After a wrong PIN on a school-server profile the phone stops assuming the length, so a PIN changed from 4 to 6 digits on another phone can still be typed in.
- **A server-mode phone no longer drops to phone-only mode when the database is down.** `/api/health` answering "set up, database unreachable" was treated as "no server": the phone showed its own profiles and registers instead of the school's. It is now treated like no connection. The phone-only login screen also says what phone-only means, and says when the site's school server exists but has not been switched on.
- **Checked:** 408 tests without a database (the two-phone sync tests cover a rename on one phone with an offline day on the other, and an old name-keyed school copy converted by two phones at once). Playwright on the production build: stored days are keyed by ID; version-2 data converts on launch with the same days per student; a rename leaves the history file byte-identical; a removed student is remembered and a new student with her name starts with no days; 4-digit and 6-digit logins in phone-only and school-server mode. Scripts: `docs/assessment/evidence/phase4/student-id-history.cjs`, `pin-lengths.cjs`.

**Verified.**
- `tsc -b`; 408 tests in 36 files (394 without a database), including the server suite against Postgres 16 in a container; `npm run build` and `npm run build:single`.
- Playwright on the production build (`vite preview`): five wrong PINs then a reload is still locked; a typed Devanagari command produces the right review; "Sita nahi, Pooja" swaps the absentee; a dictated "confirm" saves; the offline switch is back online after a reload; a register with the columns "Sr / Pupil / Guardian Mobile" imports as Class 7C with standard columns; focus stays inside the import dialog over 25 Tab presses.
- Playwright on the dev server, desktop and an iPhone profile: confirmations, SMS states, focus traps on six dialogs, touch-target sizes. Scripts: `docs/assessment/evidence/phase4/`.
- The school server still mounts under `vite` and `vite preview` on vite 7 (health, login, security headers).

**Still open after Phase 4.**
- **Owner actions (cannot be done from the code):** set the Vercel variables in docs/DEPLOYMENT.md; delete the old `VITE_*` keys and rotate them at each provider (SF-13); make "CI / check" a required status check on `main` (SF-36).
- **Wispr protocol (SF-25):** still unverified. The docs hosts could not be reached again. Treat the integration as not working until someone with a developer account checks the `WISPR` block in `src/voice/wisprFlow.ts`.
- **Not tested on real services or devices:** the Docker proxy against the live Sarvam service (the sandbox has no outbound DNS from containers, so only the configuration was checked); the iOS `sms:` link forms; screen readers, Firefox and Safari; real microphones.
- **Design limits that remain:** phone-only mode is not a security boundary (SF-15) and its activity log is editable (SF-29); offline-login checks can be brute-forced for a 4-digit PIN by someone holding the phone (6-digit PINs are now accepted and are much harder); two students in one class still need different names.
- **AI on the live site:** no key is set, so every command is handled by the on-device parser. Either type a Gemini key into Settings on one phone (headteacher login), or set `DATABASE_URL`, `SESSION_SECRET`, `SETUP_TOKEN` and `GEMINI_API_KEY` in Vercel and redeploy; `/api/health` should then show `configured: true` and `ai.gemini: true`.
- **Romanisation is rule-based.** It covers register vocabulary and names; free Hindi or Telugu prose outside that vocabulary still needs an AI key.

---

## 8. What was verified as working (evidence summary)

- **Build and tests:** `tsc -b` clean, `vitest` 156/156, production build OK, no console errors in any flow.
- **Commit/undo engine:** never mutates its input; undo is an exact deep-equal restore for attendance + MDM + SMS, marks, diary, add/remove students, column edits, multi-class and back-dated history (`evidence/nlu/commit_undo.out`).
- **Schema detection:** renamed, reordered and extra columns, missing tabs, duplicate exact names (asks) (`noise_schema.out`).
- **Business math:** attendance %, streaks, the 75% rule, below-pass marks and MDM totals all match hand calculation on demo data; day boundaries correct in UTC, IST and LA (`evidence/data/logic.audit.test.ts`).
- **Excel round trip:** 1,200 students exported and re-imported with 0 cell differences; formula strings stored as text in .xlsx.
- **UI flows after reload:** login and logout for all users, typed command → save, cancel, undo, all demo chips, manual attendance + guard, back-fill and future-date block, Excel view edits, class and student management, staff PINs, headteacher overview numbers, activity log filters, `tel:`/`wa.me` links, 360 px layout.
- **Voice plumbing:** WAV encoding correct at 8-48 kHz; Sarvam and Groq request formats match the docs; Gemini endpoint reachable with correct CORS; fallback chain Sarvam → Groq → browser behaves as described; no XSS sinks; `sms:`/`tel:` links not injectable.
- **No secrets** in the current build output or anywhere in git history.

---

## 9. Not verified (and how to close each gap)

| Gap | Why | How to close |
|---|---|---|
| A real Gemini/Groq/Sarvam answer on the live site; server mode on the live site (accounts, sync, proxy with a real key) | The page, headers, bundle, Sarvam proxy, server start-up and the route to Gemini were checked in Phase 4 (item 21), but no database or real key is set there | Set the Vercel variables (docs/DEPLOYMENT.md), check `/api/health`, then log in and say a command with *Details for troubleshooting* open to see which parser answered |
| Whether Sarvam and Groq allow browser CORS | Hosts blocked | Same DevTools check, or `curl -X OPTIONS` from an unrestricted machine |
| Real Gemini/Groq model behaviour on negation/dates | No keys or network | Run the evidence battery with a real key |
| Real Wispr protocol | Invite-only API, docs unreachable (tried again in Phase 4) | Test with an approved key |
| Real microphones, low-end Android performance, iOS `sms:` | No devices | Manual device test pass |
| Firefox/Safari date import (SF-35) | Only Chromium + Node available | Run `evidence/data/xlsxdate.audit.test.ts` logic in those browsers |
| Full `docker compose up --build`; the Docker Sarvam proxy end to end | `npm ci` failed inside the sandbox's Docker (network quirk); containers there have no outbound DNS | Run locally and tap the mic with a Sarvam key; the nginx stage and its resolver template were tested separately |
| Screen readers; iOS `sms:` links (SF-40, SF-42) | Headless Chromium only | Manual pass with TalkBack / VoiceOver and one iPhone |

---

## Appendix A: Mapping to raw audit IDs

| Consolidated | Raw IDs |
|---|---|
| SF-01…08 | NLU-1, NLU-2, UI-1+DATA-2, UI-2, NLU-3+UI-6, NLU-4, NLU-5, UI-5 |
| SF-09…15 | DATA-1+UI-3, DATA-3, DATA-4+UI-4, DATA-5, INT-4+UI-12, INT-1+INT-2, DATA-6+UI-9 |
| SF-16…36 | DATA-7, DATA-11+UI-11, DATA-10, NLU-9, NLU-10, NLU-11, NLU-6/7/8, NLU-13, INT-8+NLU-12, INT-11+INT-3, INT-7+NLU-15, INT-5+UI-15, UI-10+DATA-12, DATA-8+UI-19f, UI-8, UI-13, UI-7, UI-17, INT-10, DATA-9, NLU-18 |
| SF-37…45 | INT-9, DATA-13, INT-6, UI-14, NLU-14, UI-16+UI-18, DATA-14, NLU-16/17+UI-19+INT-12, UI-19i+INT-12 |

## Appendix B: Reproducing the evidence

The scripts were written against absolute paths in the assessment sandbox. To re-run them, adjust the paths at the top of each script to your checkout, then:

```bash
npx vite-node docs/assessment/evidence/nlu/battery.ts
```

```bash
npx vite build && npx vite preview --port 4174
```

```bash
node docs/assessment/evidence/ui/scopeleak.js
```

Each `*.out` / `*.json` file next to a script is the output captured during this assessment.
