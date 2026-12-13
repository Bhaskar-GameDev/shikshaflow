# ShikshaFlow — Test Credentials & Local Setup

## Demo Logins

Available in phone-only mode (`npm run dev` without server env vars) and in school-server mode when `SHIKSHAFLOW_DEMO_SEED=1` is set:

| Name | Role | Assigned Classes | PIN |
| --- | --- | --- | --- |
| Lakshmi Ma'am | Teacher | 6A, 3B | `1111` |
| Ramesh Sir | Teacher | 3B | `2222` |
| Rao Sir | Headteacher | All classes | `9999` |

## Local School-Server Dev Variables (`.env.local`)

- `SHIKSHAFLOW_DEV_MEMORY=1` (in-memory store for local dev; mounts `/api` in Vite)
- `SESSION_SECRET=<32+ character secret>`
- `SHIKSHAFLOW_DEMO_SEED=1`
- Optional AI/voice proxy keys: `SARVAM_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`
