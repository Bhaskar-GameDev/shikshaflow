# ShikshaFlow

Voice-first school paperwork agent for Indian government school teachers. It sits on top of the
Excel workbook a school already uses. The teacher speaks in Hinglish, Tenglish or English; the agent
inspects the workbook, routes the update to the right tab, validates it, shows a cell-by-cell diff,
and writes **only after the teacher confirms**.

During roll call, a teacher can keep looking at the children, name the absentees and give the meal count in the same breath. ShikshaFlow checks the names against that class, reads the proposed totals aloud and waits for a decision. The teacher can later ask what was recorded.

## Start with Docker (one command, no keys needed)

```bash
docker compose up --build
```

Open **http://localhost:8080**. The app starts on its login screen with ready-made demo classes.
Demo logins: Lakshmi Ma'am (teacher) PIN `1111` · Ramesh Sir (teacher) PIN `2222` · Rao Sir (headteacher) PIN `9999`.

- **No secret keys and no `.env` file are required.** Attendance, meals, typed commands, review / save / undo and
  Excel import / export all work without any key. Typed commands are understood on the device.
- **Voice without keys.** A compatible browser supplies speech recognition. Optional Sarvam, Gemini and Groq services use keys configured on the school server.
- The Docker image is a static build, so it runs in **phone-only mode**. For a school server with real accounts,
  one shared copy of every register and sync between phones, see [School server](#school-server-accounts-and-sync).

## Run it without Docker

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # strict type-check + production build in dist/
npm run build:single   # one self-contained dist-single/index.html (works from a pen drive, no server)
npm test               # parser, guardrails, attendance, storage, server API and two-phone sync
```

No API key is needed. The on-device parser is deterministic TypeScript and needs no connection: typed commands,
taps, review / save / undo and Excel import / export all work offline. Speech is the part that needs a network
(see [Voice engines](#voice-engines)); offline, type the update or use a dictation keyboard.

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

Log in as **Lakshmi Ma'am** with PIN **1111** and open **Class 6A**. On a fresh demo, today's register has 40 unmarked students. In a browser with speech recognition and spoken replies enabled, tick **Listen for my reply after the preview** and tap **Tap and speak** once.

| Say | What to check |
| --- | --- |
| “Ravi absent, MDM 43” | Two students share the name Ravi. The app asks which one. The saved tally is still blank. |
| “Roll number two” | The preview identifies Ravi Teja. The app flags 43 meals for a class of 40 and reads the suggested correction. |
| “Use 39 meals” | The preview contains 39 present, one absent and 39 meals. |
| “Confirm” | The tally updates and the microphone stops. |
| Tap the mic again and say “Class summary” | The app reads saved attendance and meals for the register date. Try “Was Ravi Teja absent today?” for an individual lookup. |
| Tap the mic and say “Undo” | Attendance and meals return to their previous values. |

For an off-script trial, ask for yesterday's figures while a new edit is waiting. The answer comes from the dated register and you can still confirm the pending edit. With microphone access denied, enter the same commands in the text box. With **Try it offline** enabled, typed commands, lookups, review and undo run locally.

## Scripted demos

Phone-only mode starts with two demo classes: **6A** (40 students) and **3B** (32), with two weeks of history
(menu -> *Load demo classes* restores them and leaves your other classes alone). In Class 6A, open
**Demo and troubleshooting**. The scripted demos play the transcript through the agent with no
mic and no key:

1. **Hinglish** - two students absent, the meal count, and a parent message drafted in Hindi.
2. **Tenglish** - the same in Telugu-English.
3. **Which Ravi?** - "Ravi" matches two students, so the agent asks instead of guessing.
4. **Multi-grade** - one sentence for 6A and 3B; each class is planned against its own register.
5. **Noisy class** - a simulated recording where the voice is barely above the background; it is rejected.

Nothing is written until you press **Save**. After a save, **Undo** (on the result card, or say "undo") puts the
register back. *Try it offline (until reload)* in the same section switches the online services off for that
sitting, to see what works with no signal; it is never saved, so a reload is always back online.

## Voice engines

The mic uses **Sarvam AI** when the school server has `SARVAM_API_KEY` and the phone is online. Otherwise it uses **the browser's own speech recognition** when available. Open **Demo and troubleshooting** to see which engine handled a recording. If Sarvam times out, rejects a request or cannot be reached, the next tap uses browser recognition when available. The teacher can also type the update.

- **Sarvam AI (recommended)**: `saaras:v4`, `mode: translit` (`src/lib/sarvamTranscribe.ts`). It writes Hindi,
  Telugu and Hinglish in Roman script. Each request sends the class's student names (and a few register words such
  as MDM) as `keyterms`, so names are heard as the names in the register. The reading check sends no keyterms, so
  the passage is not hinted. Sarvam takes at most 30 s per request: longer readings are sent in pieces, cut at a
  quiet moment (`src/voice/wav.ts`).
- **Browser speech** (Chrome / Edge): needs internet on most phones. In a browser with no speech recognition
  (Firefox, some in-app browsers) the mic says so and the teacher types instead.

Recordings are resampled to 16 kHz with a low-pass filter first (`src/voice/wav.ts`). A recording keeps the
key it started with, even if Settings change while the teacher is speaking.

**Hindi and Telugu script.** If an engine returns देवनागरी or తెలుగు instead of Roman letters, the transcript is
romanised on the phone before parsing (`src/agent/translit.ts`), so "रवि कुमार और सीता अब्सेंट हैं" is read the
same as "Ravi Kumar aur Sita absent hain". This is a pronunciation-level conversion matched against the class
list by sound; unusual spellings can still miss, and then the agent asks.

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

The app opens on a **"Who is using the phone?"** screen: pick your profile, enter your PIN (4 or 6 digits)
(phone-only: 5 wrong tries lock the profile for 30 s, doubling each time up to 15 minutes, and a reload does not reset it; school server: 15 minutes, on every phone). Demo staff: **Lakshmi Ma'am** 1111 (teacher, 6A + 3B, multi-grade),
**Ramesh Sir** 2222 (teacher, 3B), **Rao Sir** 9999 (headteacher).

| | Teacher | Headteacher |
| --- | --- | --- |
| Classes | only their assigned classes | all classes |
| Voice, reading check, profiles, needs attention | ✓ | ✓ |
| Own students / subjects / tabs | ✓ | ✓ |
| Headteacher view, Staff & PINs | | ✓ |
| Create / rename / delete classes, upload, clear, demo data | | ✓ |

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
deleted, reading checks, class and staff changes, uploads, exports,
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
- **Multi-grade**: “6A mein Ravi absent, 3B mein Aarav absent” prepares one review for both classes.
  Say “confirm” to save the group on this phone. If a register changes during review, repeat the command
  to get a fresh preview. Say “undo” from the class that showed the preview to revert both updates while
  the saved registers still match. Each class uploads to the school server separately.

## Hands-free with a dictation app

Separately from the mic button, any dictation tool that types into the focused box works: the phone keyboard's
mic, or a desktop app such as [Wispr Flow](https://wisprflow.ai). The dictation tool does the speech recognition;
ShikshaFlow reads what it typed.

1. Open ShikshaFlow and choose *Type instead*. The command box keeps focus, so dictation lands in it.
2. Speak, e.g. "Ravi absent, 11 present, MDM 10". With **Dictation auto-run on** (the default), the agent runs by
   itself about a second after the dictation finishes typing and reads the summary aloud.
3. Keep talking to the card:
   - "confirm" / "haan theek hai" saves, "cancel" discards, "undo" reverts the last save.
   - When it asks "Which Ravi?", answer with the name ("Ravi Teja"), an ordinal ("pehla wala", "second one",
     "rendava"), or "skip".

Auto-run triggers when a whole phrase lands at once (dictation or paste), or when one of those reply words is
dictated on its own; typing letter by letter never auto-runs. The last auto-run phrase is shown under the box with
an **Edit** link. Answers are matched in `src/agent/voiceReply.ts`.

## How a command flows

| Step | Module | What it does |
| --- | --- | --- |
| 1. Noise gate | `src/agent/noise.ts` | Rejects recordings where the voice is under 10 dB above the background, garbled transcripts, and low-confidence speech. Typed text is never rejected for noise |
| 2. Inspect workbook | `src/agent/schema.ts` | Works out which tab is attendance / MDM / marks / diary from its columns - no hard-coded names |
| 3. Parse | `geminiParser.ts` -> `groqParser.ts` -> `localParser.ts` | Turns speech into a structured intent. An AI call that takes over 20 s is abandoned and the next parser is used |
| 3b. Check the AI | `src/agent/verify.ts` | Every name, number, phone number and removal in an AI answer must be traceable to what was actually said; anything else is blocked until the teacher says yes |
| 4. Route + validate | `src/agent/planner.ts`, `fuzzy.ts` | Levenshtein + phonetic name matching, ambiguity detection, range and head-count checks |
| 5. Stage | `src/components/DiffCard.tsx` | `[Tab] Row -> Column: Old -> New`, parent SMS drafts, spoken summary |
| 6. Commit / undo | `src/agent/commit.ts` | The only code that writes to the workbook; every commit is reversible |

The planner is a pure function of *(intent + the teacher's decisions, workbook)*. Tapping a
resolution chip or an auto-fix rebuilds the whole plan, so totals, warnings and SMS drafts stay consistent.

## Project layout

```
src/
  agent/        pipeline, parsers, romanisation, AI cross-check, fuzzy matching, planner, commit/undo, SMS templates, tests
  components/   Header, VoiceHub, DiffCard, SheetViewer, ImportDialog, SmsExportsPanel, SettingsModal, ...
  data/         default Class 6A workbook, demo classes and scripted demos
  store/        application state, localStorage persistence, undo stack, SMS queue
  hooks/        Web Speech recognition, modal focus handling
  voice/        recorder, WAV encoding, speech engines, noise measurement (signal.ts)
  lib/          xlsx import/export (SheetJS), import column mapping, dates, speech synthesis,
                schoolServer.ts + serverSync.ts (server detection, login, sync queue)
server/         the school server: routes, auth, Postgres and in-memory stores, tests
api/router.ts   Vercel function entry point
```

## Optional Groq mode

Set `GROQ_API_KEY` on the school server to enable Groq. Transcripts are then parsed by `llama-3.3-70b-versatile` using the
active workbook's tab/column schema. Groq's token-level `json_schema` mode is not offered for this
model, so the app uses JSON Object Mode and re-validates the reply strictly on the client; any
network error or off-schema reply falls back to the local parser. The model only extracts meaning -
name matching, guardrails and the diff are always deterministic. What is sent: the transcript itself
(so any names, marks or phone numbers the teacher *said* are sent), the tab/column names, and, for a
follow-up reply, the change waiting to be confirmed (names and values included). The class list and
the phone numbers and marks already saved in the register are not sent. The key stays on the server.

## Recommended keys: Sarvam for voice, Gemini for the brain

```
SARVAM_API_KEY=...   # speech to text (Hindi / Telugu / Hinglish in Roman script)
GEMINI_API_KEY=...   # understands the command (src/agent/geminiParser.ts)
```

Set these environment variables on the school server. Command parsing order: Gemini -> Groq -> on-device
parser. The AI only extracts meaning into a strict JSON shape that is re-validated and then checked against the
transcript (`src/agent/verify.ts`); name matching, guardrails and the diff stay deterministic. What the AI
service receives is the same as in Groq mode above: the words spoken (including any name, mark or phone number the
teacher said aloud), the tab and column names, and the pending change on a follow-up. The class list and the phone
numbers and marks already in the register are not sent. If a voice key is rejected or unreachable, the mic switches
to the next engine (in the end the phone's own speech) and says so.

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
- "Sita nahi, Pooja" / "not Sita, Pooja" / "Sita ki jagah Pooja" takes Sita out of the preview and puts Pooja in
  her place. This is handled on the phone, before any AI is asked.
- "Ravi Teja" answers "Which Ravi?" without repeating the command.
- "Who was absent yesterday?" is answered from the attendance saved on this phone and changes nothing.
- If the AI fails mid-correction the preview is kept and a recovery message is shown. The card's
  "How this was handled" list shows which parser handled the turn (Gemini, Groq or on-device) and what failed.

## Data on this phone: backup, import and two tabs

- **Export .xlsx is also the backup.** Besides the register tabs it contains `Attendance_History` (every
  recorded day, one row per student) and `ShikshaFlow_Info`. Opening that file again (menu: *Open an
  Excel register*, headteacher) restores the class, history included.
- **Opening a file asks which class it is for** and says what it replaces ("Class 6A: 40 → 1
  students"). Before replacing a class, a backup of it (with its history) is downloaded. A plain
  register's Status column is not saved as today's attendance, because the file does not say which day
  it is for. Files whose student names repeat are refused. Title rows above the header, Hindi/Telugu
  column titles, roll numbers like "01" and day-first dates (05/12/2026 = 5 December) are understood.
- **Columns can be matched by hand.** The dialog shows which tab and columns were read as the student list
  ("Read as: Sr | Pupil | Mobile") with a sample row. If the name column could not be recognised it asks; otherwise
  the choices are under *Change which columns are used*. The chosen columns are renamed to the standard ones on
  import (`src/lib/importMapping.ts`), so voice commands and reports find them.
- **Exports are in date order.** Meal and diary rows saved for an earlier day are stored where they were added
  (Undo depends on that) and sorted by date in the .xlsx and CSV files.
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
- **Reading check** - uses the same mic (Sarvam, else the browser) in long-form mode: pauses up to 5 s and
  readings up to 2.5 minutes. The demo reading is shown but never saved. On a school server, reading checks travel
  with the class register and are merged by check, so two phones never overwrite each other's.
- **"Try it offline (until reload)"** under *Demo and troubleshooting* is a test switch for the offline path. It is
  not saved.
- **Phone-only logins** - PINs on the device keep colleagues out of each other's registers on a shared phone. They
  are not security against someone who can open the browser's developer tools. Only the school server gives real
  accounts.
- **SMS** - messages are drafted and queued; "Open in SMS app" hands the text to the phone's own
  messaging app. Nothing is sent automatically, and the app cannot see whether the teacher pressed send: a message
  shows "Opened - not confirmed" until the teacher answers "Did you send it?".

## Notes for production

- Security headers (CSP, frame blocking, HSTS, no-sniff, permissions policy) are set in `vercel.json` and
  `nginx.conf`; `vite preview` serves the same ones.
- `xlsx` comes from SheetJS's own CDN (0.20.3, `https://cdn.sheetjs.com`): the npm package stopped at
  0.18.5, which has known advisories for parsing untrusted files. `npm install` needs that host.
- Browser speech recognition (Chrome/Edge) needs internet. Offline, type or use the keyboard's own dictation;
  the agent itself needs no connection.
- The on-device parser reads Roman-script Hinglish / Tenglish and romanised Devanagari / Telugu
  (`src/agent/translit.ts`). It knows the register vocabulary (attendance, meals, marks, diary, SMS), not free
  conversation; anything else needs an AI key.
- A month-named tab ("Attendance_Dec") is preferred over other months' tabs when a workbook has several of the
  same kind (`src/agent/schema.ts`).

## Docker

Build and run the production build served by nginx:

```bash
docker build -t shikshaflow .
```

```bash
docker run -p 8080:80 shikshaflow
```

Or with Docker Compose:

```bash
docker compose up -d --build
```

Then open http://localhost:8080.

`nginx.conf` is installed as a template: when the container starts, the Sarvam proxy (`/sarvam-api/`) is pointed
at the DNS servers the container itself uses, so it works with plain `docker run` as well as Compose, and it
checks Sarvam's certificate before forwarding a recording.
