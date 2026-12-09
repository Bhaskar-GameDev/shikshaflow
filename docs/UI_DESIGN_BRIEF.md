# ShikshaFlow — UI design brief (teacher & headmaster)

## What this product is

ShikshaFlow is a **voice-first** register assistant for Indian government school teachers. The teacher *speaks* to the school register — "Ravi aur Sita absent, MDM 32" — and the app understands it (Hinglish, Telugu-English or English), shows a preview of exactly which cells will change, and writes to the register only after the teacher confirms. It replaces daily paperwork: attendance, mid-day meal (MDM) counts, test marks, the teaching diary, and SMS updates to parents.

**Voice is the primary input. Touch is the fallback, never the other way around.** Every screen should answer: "what can I say right now, and what did the app just hear?" Typing and tapping must always work too (noisy classrooms, shy speakers), but the design hierarchy puts the mic and the spoken conversation first.

## Who uses it, where

- Teachers in Indian government schools, often on low-end Android phones, outdoors or in bright sunlight, with patchy internet. It is a PWA that must feel native and work offline.
- Users may not be tech-confident. One hand is often busy. Sessions are 30 seconds long, many times a day.
- Languages on screen: English UI with Hindi/Telugu phrases spoken back. Commands come in Hinglish/Tenglish.
- Big touch targets (current app uses 48px minimum), high contrast, minimal text, no jargon.

## The core loop (design this before anything else)

1. **Speak** — teacher taps the mic (or types). The app shows live interim text of what it is hearing.
2. **Think** — a brief "understanding..." state (AI parse takes 2–10 s; on-device fallback is instant).
3. **Preview** — a card shows the changes in plain words, grouped the way a teacher thinks: *Attendance* (who's absent), *Mid-day meals* (count), *Other changes* (marks, diary, phone). Old value → new value for every cell. Nothing is saved yet.
4. **Confirm** — by voice ("confirm" / "haan save karo") or a big button. Then a success state + spoken readback.
5. **Undo** — always one tap/phrase away after saving.

Extra conversational states that need designs:
- **Clarify**: the app asks ONE question ("Which Ravi? 1. Ravi Kumar 2. Ravi Teja") and waits — answerable by voice or tap.
- **Warning chips on the preview**: e.g. "32 meals but only 28 students on the roll", "mark 25 is out of 20" — amber/red, some block saving until the teacher says yes explicitly.
- **Earlier-day mode**: saying "kal Ravi absent tha" (yesterday) flips the register to that date — the whole screen gets an unmissable amber "you are editing an earlier day" treatment.
- **Not understood / AI unavailable**: friendly, with example phrases to try; the app still works offline with simpler commands.
- **Noise-gate rejection**: "too noisy, try again closer to the phone."

## Role 1 — Teacher (the main user)

Logs in by picking their name and typing a 4-digit PIN (design a staff picker + PIN pad). A teacher sees **only the classes assigned to them** and can switch between them.

Screens the teacher uses:
- **Voice Hub (home)**: today's date + class, attendance status at a glance (present/absent counts, meals recorded or not), the mic button (the hero of the whole app), a type-a-command box, and the preview card when something is staged.
- **Roll-call / attendance screen**: tap-based fallback — a grid of student chips to mark absent/present quickly, plus a "meals served" number input with a one-tap "same as present" shortcut.
- **Register view**: the actual spreadsheet tabs (Attendance, MDM log, Marks, Diary) rendered mobile-friendly; cells the agent just changed are highlighted; a date picker to view/backfill earlier days.
- **Reading check**: a guided flow where a child reads aloud and the app scores fluency — needs a calm, child-friendly recording screen.
- **SMS queue**: parent messages drafted by the app (absence notes), reviewed and sent by the teacher.
- **Troubleshooting trace**: a collapsible "what did the app do with my words" step list (noise gate → understood → routed → validated) — for trust, keep it accessible but out of the way.
- **Settings (teacher)**: microphone language, parent-SMS language. Nothing about API keys — keys live on the school server.

## Role 2 — Headmaster / Headteacher (oversight + everything a teacher has)

Same login flow. The headmaster can open **every class**, and gets extra screens:

- **School overview (headmaster home)**: all classes on one board — attendance % and present counts, meals recorded or missing, whose roll call hasn't been done today, and children flagged for follow-up (repeated absences). This is a "morning glance" screen: who needs a nudge before 11am.
- **Staff management**: add/remove teachers, assign classes, reset PINs.
- **Activity log**: a tamper-evident audit trail of everything saved (who changed what, when, by voice or tap) with a "verify" action. Design for scanning, not reading.
- **Reports**: monthly attendance/MDM summaries generated from the register, exportable.
- **Destructive actions** (clear register, delete class) belong to the headmaster only and need strong confirm patterns.

## Visual direction already in the app (evolve, don't fight it)

- Indigo "ink" as the primary color, green for confirmed/saved, amber for warnings/earlier-day, red for blockers.
- Bottom-sheet modals on mobile; sticky headers; chip-based choices; cards with rounded corners.
- States worth polishing: listening (waveform/level), thinking, staged-preview, saved, offline (on-device brain badge vs "AI brain: Gemini" badge).

## Deliverables we'd love

Mobile-first flows (360×800) for: login → teacher voice hub → speak → preview → confirm → undo; clarify question; earlier-day mode; roll-call fallback; headmaster overview → drill into a class; activity log. Plus a small component sheet: mic states, preview card, warning chips, staff picker, PIN pad.
