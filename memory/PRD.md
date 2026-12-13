# ShikshaFlow — Architecture & Flow Notes

## Voice & Agent Flow (AI-First with Deterministic Guardrails)

1. **Voice capture (`src/voice/useVoice.ts`, `src/voice/useRecorder.ts`, `src/hooks/useSpeechRecognition.ts`):**
   - When `SARVAM_API_KEY` is configured on the school server and the app is online, audio is recorded locally as 16 kHz mono WAV and sent via `/api/proxy/sarvam/stt` (`saaras:v4`, `mode: 'translit'`).
   - If Sarvam fails with a hard error (4xx/5xx, rate limit, timeout, network), the mic falls back to the browser's Web Speech API and retries Sarvam automatically after `SARVAM_RETRY_MS` (60 s).
2. **Command pipeline (`src/agent/pipeline.ts`, `src/agent/turn.ts`):**
   - `confirm`, `undo`, and `cancel` short-circuit immediately.
   - When a Gemini or Groq key is set and online, the transcript goes to the AI brain first (including register questions and replies to open questions, with pending preview context).
   - On-device readers (`detectRegisterQuery`, `parseWithdrawal`, `parseLocalTurn`, `answerOpenQuestion`) run when no AI key is set, the phone is offline, or the AI fails — including `unavailable` fallback for replies to open questions.
   - Read-only queries mentioning another class trigger the `"Open Class <X> to ask about its register"` check even when answered by the AI.
3. **Deterministic planner & commit (`src/agent/planner.ts`, `src/agent/commit.ts`, `src/store/useShikshaStore.ts`):**
   - `buildPlan` computes exact cell mutations, blockers/warnings, and `plan.unchanged` (`describeUnchanged(plan)`), tracking named students (`namedRows`) without listing roll-call auto-fill rows.
   - Follow-ups that produce no register changes keep the pending preview (`Your preview is unchanged`).
   - `confirmStaged` checks for nothing-to-save plans, register stamp conflicts, and verifies all staged cells landed after `applyPlan`.

## Cache & Storage Notes

- **Service worker (`build/serviceWorker.ts`):** Production builds emit `/sw.js`, precaching the app shell and hashed `/assets/*` while bypassing `/api/*` and `/sarvam-api/*` so server data and auth are never stale-cached.
- **Local storage (`src/store/storage.ts`, `src/store/registerBatch.ts`):** Each class register and dated attendance history are stored under per-class keys with revision stamps (`rev`) and atomic rollback (`saveRegisterBatch`).
- **School server sync (`src/lib/serverSync.ts`, `server/app.ts`):** In school-server mode (`DATABASE_URL` or `SHIKSHAFLOW_DEV_MEMORY=1`), `GET /api/health` advertises available AI providers; API keys stay server-side behind `/api/proxy/*`.
