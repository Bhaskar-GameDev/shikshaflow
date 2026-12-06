# ShikshaFlow

Voice-first school paperwork agent for Indian government school teachers. It sits on top of the
Excel workbook a school already uses. The teacher speaks in Hinglish, Tenglish or English; the agent
inspects the workbook, routes the update to the right tab, validates it, shows a cell-by-cell diff,
and writes **only after the teacher confirms**.

## Start with Docker (one command, no keys needed)

```bash
docker compose up --build
```

Open **http://localhost:8080**. The app starts on its login screen with ready-made demo classes.
Demo logins: Lakshmi Ma'am (teacher) PIN `1111` · Ramesh Sir (teacher) PIN `2222` · Rao Sir (headteacher) PIN `9999`.

- **No secret keys and no `.env` file are required.** Attendance, meals, typed commands, review / save / undo and
  Excel import / export all work without any key. Typed commands are understood on the device.
- **Optional keys** (voice transcription and the AI brain): headteacher login → Settings. They stay on that phone.
  Without a key the app says so ("No AI key is set…") and keeps working.
- The Docker image is a static build, so it runs in **phone-only mode**. For a school server with real accounts,
  one shared copy of every register and sync between phones, see [School server](#school-server-accounts-and-sync).

## Run it without Docker

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # strict type-check + production build in dist/
npm run build:single   # one self-contained dist-single/index.html (works from a pen drive, no server)
npm test               # 274 tests: parser, guardrails, day-wise attendance, storage, server API, two-phone sync
```

No API key is needed. The default parser is deterministic TypeScript and works fully offline.

## School server: accounts and sync

Deployed on Vercel with a Postgres database, the same site becomes a school server (full guide:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). The app detects it at start-up (`/api/health`) and the login screen says
which mode it is in.

- **Real accounts.** The headteacher creates the first account with a one-time `SETUP_TOKEN`, then adds teachers.
  PINs are checked on the server (5 wrong PINs lock the account for 15 minutes on every phone). Roles and class
  access are enforced by the server, not just by hiding buttons.
- **One copy of every register.** Each phone keeps a working copy and keeps working offline; saves upload when online
  and other phones pick them up within two minutes or when the app is reopened. The header badge says honestly what
  has and has not reached the server. If two phones edit the same class, the server keeps the first save, the second
  phone gets the school copy plus its own attendance entries, and its version is kept as a backup.
- **Server activity log.** Every event is stamped with the logged-in person and hash-chained on the server; the
  headteacher can check the chain is unbroken.
- **No keys in the browser.** Gemini, Sarvam and Groq keys are server environment variables; phones call them through
  `/api/proxy`, with per-person limits. `VITE_*` keys are no longer read: they were visible to anyone in the
  published JavaScript.

Local development with the server:

```bash
SHIKSHAFLOW_DEV_MEMORY=1 SESSION_SECRET=dev-secret-dev-secret-dev-secret-00 SHIKSHAFLOW_DEMO_SEED=1 npm run dev
```

## Works offline

After one visit the site opens with no signal (service worker, `/sw.js`). In server mode a teacher who has logged
in online on that phone in the last 14 days can log in offline; their saves upload at the next online login.
The Excel library loads on demand, so the first screen is about half the size it was.

## Try it in 60 seconds

Tap the five **Simulate voice** chips in order:

1. **Hinglish Admin** - marks two students absent, adds today's MDM row, drafts a Hindi parent SMS.
2. **Tenglish Marks** - "Seeta" is matched to Sita Devi; Meena's 25/20 is blocked in amber until fixed.
3. **Ambiguous Name** - "Ravi" matches two students, so the agent asks instead of guessing.
4. **Daily Diary** - appends a diary row and cross-checks the head-count against Attendance.
5. **Noisy Classroom** - garbled audio is rejected before it can be misread.

Then press **Undo Last Commit**, flip the **Online** toggle to see commits queue, or upload your own `.xlsx`.

## Voice: Wispr Flow API

The big mic records the teacher, converts the audio to base64 16 kHz 16-bit mono WAV
(`src/voice/wav.ts`) and sends it to the **Wispr Flow API**: WebSocket first, REST if the socket
fails (`src/voice/wisprFlow.ts`). The card shows "Transcribed by Wispr Flow · 0.42s".

- **Key:** Settings -> Wispr Flow API key (marked *experimental*). There is no build-time key any more.
- **No key = the next engine:** Sarvam, then Groq, then the browser's speech recognition; the badge says which.
- **The protocol is still unverified.** Wispr's API is invite-only and its docs could not be reached when this was
  built. Every endpoint and message field is in the `WISPR` block at the top of `src/voice/wisprFlow.ts`; check them
  against the docs once a developer account is approved. Offline, Wispr is never called.

## Demo

First launch opens straight into **Class 6A** (40 students) and **3B** (32) with two weeks of history
(menu -> *Load demo classes* restores them). The four **Try it** buttons play a full voice flow with
no mic: Hinglish, Tenglish, *Which Ravi?* and *Noisy class*. The header's **min saved** counter is a
conservative estimate per commit (`src/lib/timeSaved.ts`).

## Day-wise register

Attendance is kept per day. The register's single `Status` column shows the selected day; the dated history
(`src/lib/dayAttendance.ts`) is the source of truth.

- **Every day starts fresh.** Opening the app, switching class, or midnight passing (even with the app left open)
  loads that day's roll call - blank if none yet. Yesterday's marks are never carried into today.
- **First roll call of the day:** "Sita aur Arjun absent" marks everyone else present. Later commands that day
  change only the students named. Ambiguous names ("Which Ravi?") are left alone until answered.
- **Back-fill a missed day:** pick a date in the bar above the mic ("Saving to 28-11-2026"). Voice and taps then
  save attendance, MDM and diary to that date. Future dates are blocked.
- **Undo remembers its date:** undoing a change saved to another day asks you to open that day first.

## Roles: teacher and headteacher

The app opens on a **"Who is using the phone?"** screen: pick your profile, enter a 4-digit PIN
(phone-only: 5 wrong tries = 30 s lockout; school server: 15 minutes, on every phone). Demo staff: **Lakshmi Ma'am** 1111 (teacher, 6A + 3B, multi-grade),
**Ramesh Sir** 2222 (teacher, 3B), **Rao Sir** 9999 (headteacher).

| | Teacher | Headteacher |
| --- | --- | --- |
| Classes | only their assigned classes | all classes |
| Voice, reading check, profiles, needs attention | ✓ | ✓ |
| Own students / subjects / tabs | ✓ | ✓ |
| Headteacher view, Staff & PINs | | ✓ |
| Create / rename / delete classes, upload, clear, demo data, API keys | | ✓ |

These rules are checked inside the store, not only by hiding buttons: a refused action changes nothing
and is written to the activity log as "Access refused". Logging in switches the store to the new person
before anything can be saved, and logging out clears the previous person's undo history.

Every commit is stamped with who confirmed it ("Updated by Lakshmi Ma'am · 09:12" in the headteacher view).
In phone-only mode, profiles and salted-hash PINs live only on the device (`src/auth/`): they keep colleagues out
of each other's registers on a shared phone, but they are not online accounts. With a school server they are real
accounts checked by the server (see [School server](#school-server-accounts-and-sync)).

## Activity log: who did what

Menu -> **Activity log** records every action with who, when (to the second), class and the exact change:
voice saves broken down per student ("Ravi Kumar: (empty) → Absent", with what was said), undos, manual
cell edits and attendance taps, mark-all-present, rows and students added or removed, SMS queued / sent /
deleted, reading checks, class and staff changes, uploads, exports, API-key changes (never the key itself),
logins, logouts, wrong PINs and lockouts.

- Filter by class, person or type; **Marked absent** answers "who marked Ravi absent?" in one tap.
- Each student's profile has a **History** section with the changes made to them.
- Teachers see their own classes; the headteacher sees everything and can export it as CSV.
- The log survives *Clear register* (`src/lib/audit.ts`, last 3,000 events on the device).

## Beyond the register

- **Reading check** (home -> *Reading check*, or say "start reading check for Arjun level 2"): the child
  reads a graded passage aloud, words light up green / yellow / red, and words-per-minute and accuracy
  are saved to the child's profile with a spoken "बहुत अच्छा Arjun!" (`src/lib/reading.ts`).
- **Replies in the teacher's language**: Hinglish gets Hindi, Tenglish gets Telugu, with an English
  fallback when the device has no such voice (`src/lib/phrases.ts`).
- **Student profiles** (menu -> *Students & profiles*): attendance %, a 14-day strip, marks, reading
  history, and one-tap call / WhatsApp to the parent.
- **Needs attention**: flags 3+ days absent in a row, attendance under 75%, weak or slipping reading,
  and below-pass marks (`src/lib/insights.ts`).
- **Headteacher view** (menu): every class on one screen - today's attendance, meals logged, classes whose
  roll call is missing, and the children who need follow-up - with a spoken school summary (`src/lib/school.ts`).
- **Multi-grade**: "6A mein Ravi absent, 3B mein Aarav absent" plans each class against its own register,
  saves both with one Confirm, and Undo reverts both (`src/agent/multiClass.ts`).

## Hands-free with Wispr Flow

ShikshaFlow does not do its own speech recognition for this: [Wispr Flow](https://wisprflow.ai) types what the
teacher says into the command box, and the app takes it from there. Wispr Flow needs internet.

1. Install Wispr Flow and set it to dictate in **English / Roman script** (the local parser reads Roman script).
2. Open ShikshaFlow. The command box keeps focus, so the Wispr hotkey always types into it.
3. Hold the hotkey and speak, e.g. "Ravi absent, 11 present, MDM 10". With **Auto-run on** (the default), the agent
   runs by itself about a second after Wispr finishes typing and reads the summary aloud.
4. Keep talking to the card:
   - "confirm" / "haan theek hai" saves, "cancel" discards, "undo" reverts the last commit.
   - When it asks "Which Ravi?", answer with the name ("Ravi Teja"), an ordinal ("pehla wala", "second one",
     "rendava"), or "skip".

Auto-run triggers only when a whole phrase lands at once (dictation or paste); typing by hand never auto-runs.
The last auto-run phrase is shown under the box with an **Edit** link. Answers are matched in
`src/agent/voiceReply.ts`.

## How a command flows

| Step | Module | What it does |
| --- | --- | --- |
| 1. Noise gate | `src/agent/noise.ts` | Rejects recordings where the voice is under 10 dB above the background, garbled transcripts, and low-confidence speech. Typed text is never rejected for noise |
| 2. Inspect workbook | `src/agent/schema.ts` | Works out which tab is attendance / MDM / marks / diary from its columns - no hard-coded names |
| 3. Parse | `src/agent/localParser.ts` or `groqParser.ts` | Turns speech into a structured intent |
| 4. Route + validate | `src/agent/planner.ts`, `fuzzy.ts` | Levenshtein + phonetic name matching, ambiguity detection, range and head-count checks |
| 5. Stage | `src/components/DiffCard.tsx` | `[Tab] Row -> Column: Old -> New`, parent SMS drafts, spoken summary |
| 6. Commit / undo | `src/agent/commit.ts` | The only code that writes to the workbook; every commit is reversible |

The planner is a pure function of *(intent + the teacher's decisions, workbook)*. Tapping a
resolution chip or an auto-fix rebuilds the whole plan, so totals, warnings and SMS drafts stay consistent.

## Project layout

```
src/
  agent/        pipeline, parsers, fuzzy matching, guardrails, planner, commit/undo, SMS templates, tests
  components/   Header, VoiceHub, DiffCard, SheetViewer, SmsExportsPanel, SettingsModal, ...
  data/         default Class 6A workbook, demo chips
  store/        application state, localStorage persistence, undo stack, SMS queue, offline sync queue
  hooks/        Web Speech recognition
  voice/        recorder, WAV encoding, speech engines, noise measurement (signal.ts)
  lib/schoolServer.ts, lib/serverSync.ts   server detection, login, sync queue
server/         the school server: routes, auth, Postgres and in-memory stores, tests
api/router.ts   Vercel function entry point
  lib/          xlsx import/export (SheetJS), dates, speech synthesis
```

## Optional Groq mode

Settings -> paste a Groq API key. Transcripts are then parsed by `llama-3.3-70b-versatile` using the
active workbook's tab/column schema. Groq's token-level `json_schema` mode is not offered for this
model, so the app uses JSON Object Mode and re-validates the reply strictly on the client; any
network error or off-schema reply falls back to the local parser. The model only extracts meaning -
name matching, guardrails and the diff are always deterministic. What is sent: the transcript itself
(so any names, marks or phone numbers the teacher *said* are sent), the tab/column names, and, for a
follow-up reply, the change waiting to be confirmed (names and values included). The class list and
the phone numbers and marks already saved in the register are not sent. The key is kept in this browser's
`localStorage`, which is fine for a demo but not for a shared computer.

## Recommended keys: Sarvam for voice, Gemini for the brain

```
SARVAM_API_KEY=...   # speech to text (Hindi / Telugu / Hinglish in Roman script)
GEMINI_API_KEY=...   # understands the command (src/agent/geminiParser.ts)
```

On a school server these are server environment variables (never sent to phones). In phone-only mode, type them
into Settings (headteacher login). Command parsing order: Gemini -> Groq -> on-device
parser. Gemini only extracts meaning into a strict JSON shape that is re-validated; name matching, guardrails and
the diff stay deterministic, and phone numbers and marks are never sent. If a voice key is rejected or unreachable,
the mic switches to the next engine (in the end the phone's own speech) and says so.

## Daily home and manual attendance

Teachers land on **Today**: the class and register date, one "Speak an update" button (with "Type instead"), and the
real state of Attendance and Mid-day meals ("Attendance not started", "3 students unmarked", "0 meals recorded" vs
"Meals not entered"). Everything else is one labelled list under **More**.

Manual attendance is a draft (`src/lib/attendanceDraft.ts`): tapping Present / Absent and "Mark the rest present"
write nothing. "Review changes" shows the class, date, absentees and every student who will be marked present; one
"Save changes" writes the class through the same commit path as voice, with Undo. A draft belongs to one class and
date; leaving with unsaved taps asks first, and logging out clears the draft, the transcript and any open review.

Headteachers land on **School overview**, which leads with "Needs action today" (attendance not taken, meals not
entered) and opens the class in one tap, with a "School overview" button to come back.

Wording is deliberately literal: a save is "Saved on this phone" until the server has it (the header badge shows
what is still waiting to upload), a parent message is a draft until the teacher sends it from their own SMS app, and with an online
speech or AI key the audio or words spoken are sent to that service.

The spreadsheet view ("Full register (Excel view)") still edits cells directly, like a spreadsheet.

## Follow-up turns

Each turn is read together with the edit that is waiting for Confirm (`src/agent/turn.ts`). The parser is told the
class, the register date, a short summary of the pending preview and any open question - never the whole workbook.

- "Sorry, make that 16" revises the pending value; if it could be several values the app asks which.
- "Also mark Sita absent" adds to the preview and keeps what is there.
- "Ravi Teja" answers "Which Ravi?" without repeating the command.
- "Who was absent yesterday?" is answered from the attendance saved on this phone and changes nothing.
- If the AI fails mid-correction the preview is kept and a recovery message is shown. The card's
  "How this was handled" list shows which parser handled the turn (Gemini, Groq or on-device) and what failed.

## Sarvam AI voice (recommended)

With `SARVAM_API_KEY` on the school server (or Settings -> Sarvam AI speech key), the mic sends audio to Sarvam AI
(`saaras:v3`, `mode: translit`, `src/lib/sarvamTranscribe.ts`). Sarvam writes Hindi, Telugu and Hinglish in Roman
script, which the on-device parser reads. If a Sarvam call fails, the same recording is retried on Groq Whisper.
Engine order: Wispr Flow -> Sarvam AI -> Groq Whisper -> browser speech (cloud engines only when online).

## Groq voice transcription

When there is no Wispr Flow key but there is a Groq key, the mic records with the same recorder
(auto-stops after a pause) and sends a 16 kHz WAV to Groq Whisper (`whisper-large-v3-turbo`,
`src/lib/groqTranscribe.ts`). Engine order: Wispr Flow -> Groq Whisper (online only) -> browser speech.
The badge shows "Groq Whisper" and the card shows "Transcribed by Groq Whisper · 0.6s".

The key is `GROQ_API_KEY` on the school server, or Settings in phone-only mode. A key saved in Settings
overrides the server's.

## Data on this phone: backup, import and two tabs

- **Export .xlsx is also the backup.** Besides the register tabs it contains `Attendance_History` (every
  recorded day, one row per student) and `ShikshaFlow_Info`. Opening that file again (menu: *Open an
  Excel register*, headteacher) restores the class, history included.
- **Opening a file asks which class it is for** and says what it replaces ("Class 6A: 40 → 1
  students"). Before replacing a class, a backup of it (with its history) is downloaded. A plain
  register's Status column is not saved as today's attendance, because the file does not say which day
  it is for. Files whose student names repeat are refused. Title rows above the header, Hindi/Telugu
  column titles, roll numbers like "01" and day-first dates (05/12/2026 = 5 December) are understood.
- **Every student has a hidden permanent `Student_ID`.** Renaming a student carries their attendance
  history, marks and reading checks to the new name. Removing a student no longer renumbers the
  others' roll numbers. A name that is already in the class cannot be added again.
- **Two tabs on the same class** see each other's saves within a moment. A tab may only overwrite the
  version of a register it last read: if it is behind, its save is refused, the newer register is
  shown and the teacher is told. Activity-log events from both tabs are kept.
- **A full phone is reported.** If a save does not fit, a warning stays on screen with a *Download
  backup* button until saving works again. Nothing says "Saved" unless it was.
- Stored data carries a format version (`shikshaflow.schemaVersion`); each format change is a numbered
  migration in `src/store/migrations.ts` that runs once per device.

## What is real and what is not

- **Noise meter** - real. It shows the live mic level while recording and, after, how far the voice rose above the
  background in that recording (`src/voice/signal.ts`). A phone mic cannot give calibrated decibels, so this is a
  signal-to-noise ratio, not a sound level. The *Noisy class* demo uses a simulated recording and says so.
- **Sync** - real when a school server is configured (see above). In phone-only mode nothing is uploaded and the
  badge says "This phone only".
- **Reading check** - uses every voice engine (Sarvam, Groq, browser) in long-form mode: pauses up to 5 s and
  readings up to 2.5 minutes. The demo reading is shown but never saved. Results are not synced to the server yet.
- **Wispr Flow** - protocol unverified (see above).
- **"Simulate offline"** in Settings is a developer toggle for testing the offline path.
- **SMS** - messages are drafted and queued; "Open in SMS app" hands the text to the phone's own
  messaging app. Nothing is sent automatically.

## Notes for production

- Security headers (CSP, frame blocking, HSTS, no-sniff, permissions policy) are set in `vercel.json` and
  `nginx.conf`; `vite preview` serves the same ones.
- `xlsx` comes from SheetJS's own CDN (0.20.3, `https://cdn.sheetjs.com`): the npm package stopped at
  0.18.5, which has known advisories for parsing untrusted files. `npm install` needs that host.
- Browser speech recognition (Chrome/Edge) needs internet. Offline, dictate into the transcript box with
  Wispr Flow or type; the agent itself needs no connection.
- The local parser reads Roman-script Hinglish/Tenglish. Native-script (Devanagari/Telugu) transcripts
  need Groq mode.

## Docker

Build and run the production build served by nginx:

```bash
docker build -t shikshaflow .
docker run -p 8080:80 shikshaflow
```

Or with Docker Compose:

```bash
docker compose up -d --build
```

Then open http://localhost:8080.
