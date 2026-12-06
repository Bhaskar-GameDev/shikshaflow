# INT audit: voice, external APIs, deployment, security

Repo HEAD `3f185d3` (branch `claude/jolly-galileo-axqfrj`). Scripts are in `/tmp/claude-0/s/020875640366/scratchpad/audit/int/`:
- `units.test.ts`: WAV, reading, noise, Sarvam URL, request formats. Run with `cd /home/user/shikshaflow && npx vitest run --root . --dir <int>`.
- `deva.test.ts`, `speech.test.ts`: other unit-level checks.
- `voice-e2e.cjs`: 13 end-to-end scenarios. It drives the real built app (vite preview :4175) with a fake mic fed from `fake-mic.wav` (Chromium `--use-file-for-fake-audio-capture`). Every cloud endpoint is intercepted with `page.route` / `routeWebSocket`. Results are in `voice-e2e.out.json`.
- `midswitch.cjs`, `noisy-typed.cjs`: two more end-to-end checks.

The preview server and docker containers were stopped after testing.

## 1. Verified working

| Feature | How verified | Result |
|---|---|---|
| WAV encoder (RIFF/fmt/data header, 16-bit PCM mono 16 kHz) | units.test.ts: 2 s 1 kHz sine at 48k/44.1k/22.05k/16k/8k → resample → encode → decode | All 5 rates: rate=16000, byteRate=32000, align=2, riffSize=total-8, 32000 samples (2.0000 s), zero-crossing freq 999.8 Hz, peak 0.4997–0.5000 |
| Clipping, empty input, base64 of a 25 s recording | units.test.ts | [2,-2,0.5] → [1.0,-1.0,0.5]; empty → 44-byte header; 25 s → 1,066,728 base64 chars, no stack overflow |
| Real recorder → WAV on the wire | voice-e2e A/B/D: parsed the RIFF inside the intercepted multipart body | `{"rate":16000,"ch":1,"bits":16,"secs":3.34}`. Recorder stopped about 1.4 s after the tone ended, as designed |
| Sarvam request format | units.test.ts mock fetch; e2e A | POST multipart, header `api-subscription-key`, fields file=speech.wav (audio/wav), model=saaras:v3, mode=translit, language_code=hi-IN/te-IN/unknown. Docs (search snippets) agree: header name, multipart, 403 on bad key, `unknown` = auto-detect, translit supported on saaras:v3 |
| Sarvam error mapping | units.test.ts | 403 → "Sarvam rejected the API key: Invalid API key"; 429 → rate limit; TypeError → "Could not reach Sarvam" |
| Groq STT request | units.test.ts; e2e D | POST `https://api.groq.com/openai/v1/audio/transcriptions`, `Authorization: Bearer`, model whisper-large-v3-turbo, verbose_json, temperature 0, language en/hi/te, prompt only for en/other |
| Groq chat JSON mode | static groqParser.ts:435-449; e2e B/D show the call goes out after STT | `response_format:{type:'json_object'}`, Bearer auth, standard OpenAI-compatible body |
| Gemini endpoint, auth, CORS | curl from sandbox (Gemini was the only reachable provider) | OPTIONS preflight from Origin `https://shikshaflow-three.vercel.app` → 200, `access-control-allow-origin` echoed, `allow-headers: content-type,x-goog-api-key`. POST with bogus key → 400 "API key not valid", which geminiParser.ts:102 maps to "API key rejected (400)" |
| Engine chain: Sarvam ok | e2e A | Sarvam used; "You said: Ravi absent" |
| Sarvam 5xx → same recording on Groq | e2e B | Sarvam, then Groq with the identical WAV (same byte count); text accepted |
| Sarvam 403 + Groq 401 → hard fail → next engine | e2e C | Alert: "Sarvam: … rejected the API key … Backup (Groq): … (401). Switched to the next voice option"; 2nd tap engine = browser speech |
| Groq-only key | e2e D | Groq used |
| Sarvam key + app offline toggle | e2e G | Browser speech (cloud skipped) |
| Wispr via WebSocket (mocked server) | e2e H | ws URL `...?api_key=…`, sends append + commit, transcript parsed from `{status:'text', body:{text}}` |
| Wispr unreachable → WS then REST → mark failed → browser | e2e E | "Wispr Flow unavailable (socket: …; REST: Failed to fetch) Switched…"; 2nd tap uses browser speech |
| No keys | e2e I | Browser speech |
| Rate limit (429) is not a hard failure | e2e J | Sarvam retried on the next tap (correct for a transient error) |
| Empty Sarvam transcript | e2e K | "No speech heard"; Groq not tried (by design) |
| Speech synthesis fallback | speech.test.ts with stubbed voices | No hi voice → English fallback text at en-IN; hi-IN or Android `hi_IN` voice → Hindi text at rate 0.95; te missing → English |
| Reading scoring: alignment edge cases | units.test.ts | perfect 1.0; skipped first word 0.929 (only word 1 missed, no shift); repeats/self-corrections 1.0; caps/punctuation 1.0; reversed 0.5; garbage 0; empty 0 |
| wpm math | units.test.ts | 14 correct words in 60 s → 14 wpm; 30 s → 28. Close words count fully in wpm but half in accuracy (documented) |
| VITE_ placeholders ignored | types.ts:109 `envKey` | `your_*_here` treated as unset |
| No secrets in shipped dist | `grep -E 'gsk_…|AIza…|sk_…' dist/assets/*.js` | None. `import.meta.env` compiled to `{}` (`const ha={}`) |
| XSS sinks | `grep -rn dangerouslySetInnerHTML\|innerHTML\|eval\|new Function src` | None. All text is rendered through React escaping |
| sms:/tel:/wa.me hrefs | SmsExportsPanel.tsx:8-27, StudentProfile.tsx:9-13 | Phone is reduced to digits (and `+`); body/text goes through `encodeURIComponent`. No scheme or param injection |
| nginx config valid, SPA fallback, gzip, asset caching | built `nginx:1.27-alpine` + repo nginx.conf + dist; `nginx -t`, curl | syntax ok; `/x/y` → 200 text/html; JS served gzip with `Cache-Control: public, immutable` (plus a duplicate `max-age` header from `expires`) |
| PIN storage | auth/users.ts:30-38 | SHA-256(`shikshaflow:<id>:<pin>`); no plaintext |

## 2. Findings

### INT-1: On the deployed Vercel site, Sarvam is called cross-origin from the browser; the fix (vercel.json) is not on this branch
- Status: Broken (likely). The CORS part is UNVERIFIED.
- Severity: High
- Layer: Configuration / API integration
- Evidence:
  - The URL rule is in `src/lib/sarvamTranscribe.ts:15-18`. It uses `/sarvam-api/...` only if `import.meta.env.DEV` or the hostname matches `/^(localhost|127\.|192\.168\.|10\.)/`. In units.test.ts, `https://shikshaflow-three.vercel.app` → `https://api.sarvam.ai/speech-to-text`.
  - No `vercel.json` exists at HEAD.
  - `git log --all -- vercel.json`: commit `f61297c` ("forward Sarvam calls on Vercel…") adds the rewrite `/sarvam-api/:path*` → `https://api.sarvam.ai/:path*` and makes every http(s) origin use the proxy path. That commit exists only on `origin/claude/determined-meitner-tq8ljd` (`git branch -a --contains f61297c`), not on main or this branch.
  - CORS preflight to api.sarvam.ai from the sandbox: `403 Forbidden (agent proxy: no rule …)`. docs.sarvam.ai does not resolve here. A web search found no Sarvam CORS statement, although Sarvam's FAQ reportedly shows a browser `fetch` example. Whether api.sarvam.ai returns `Access-Control-Allow-Origin` for `api-subscription-key` is therefore UNVERIFIED.
  - The code itself expects a block ("A TypeError here is a network failure or a browser CORS block", sarvamTranscribe.ts:76). The project added the dev proxy (vite.config.ts:9-12) because of this.
- Root cause: Whether the proxy is used is decided by a hostname allow-list, not by whether the host has a proxy. The Vercel rewrite was written on a side branch and never merged.
- Impact & dependencies: If Sarvam blocks CORS, every Sarvam call on Vercel fails at once with a TypeError, which counts as a hard failure. If a Groq key exists, each tap pays for a failed Sarvam call and falls back to Groq, and Sarvam is never marked dead (INT-6). If there is no Groq key, the mic drops to browser speech after the first tap. The headline "Sarvam for Hindi/Telugu" feature then does not work on the hosted demo. The same rule hits Docker on any non-RFC1918 hostname (INT-2).
- Recommended fix: Merge the `vercel.json` rewrite. Always use the relative `/sarvam-api` path on http(s), with an opt-out flag only for the single-file build. Better: proxy through a serverless function that also holds the key (see INT-4). Effort S.

### INT-2: The Docker/nginx Sarvam proxy is skipped on real hostnames, and its resolver breaks outside compose
- Status: Partial
- Severity: Medium
- Layer: Configuration
- Evidence:
  - URL rule (units.test.ts output):
    - `https://school.example.in` → direct `https://api.sarvam.ai/...`
    - `http://172.17.0.1` → direct. 172.16/12 is a private range, but the rule does not treat it as local.
    - `http://10.example.com` → `/sarvam-api` (unanchored `10\.` regex)
  - So the nginx `location /sarvam-api/` (nginx.conf:13-22) is only used when the app is opened via localhost, 127.x, 192.168.x or 10.x.
  - Resolver: built `nginx:1.27-alpine` with the repo nginx.conf and ran it the way README:272-273 says (`docker run -p 8080:80`, default bridge network). POST `/sarvam-api/speech-to-text` → 502 after 5.0 s. Log: `recv() failed (111: Connection refused) while resolving, resolver: 127.0.0.11:53` then `api.sarvam.ai could not be resolved`.
  - On a user-defined network (as compose creates), 127.0.0.11 answered at once. Name resolution itself fails in the sandbox, so the end-to-end upstream call is UNVERIFIED.
  - `docker build` of the full Dockerfile failed inside the sandbox at `npm ci` ("Exit handler never called!", docker-build.log). That looks like a sandbox network quirk, not a repo defect.
- Root cause: 127.0.0.11 is Docker's embedded DNS, which exists only on user-defined networks. The fallback 8.8.8.8 is often blocked on school or corporate networks. The host allow-list is the same as in INT-1.
- Impact & dependencies: Plain `docker run`, or a deployment behind a real domain, either calls Sarvam directly (CORS risk, INT-1) or gets slow or failed proxy calls. nginx also does not verify the upstream TLS certificate (no `proxy_ssl_verify on`), and the API key travels on that hop.
- Recommended fix: Always use the relative path. In nginx, use `resolver ${NGINX_LOCAL_RESOLVERS}` (the nginx image's `15-local-resolvers.envsh` already exports it) through a template, and add `proxy_ssl_verify on; proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt`. Effort S.

### INT-3: Wispr Flow is used, and audio leaves the device, when the app is offline (contradicts README)
- Status: Broken
- Severity: Medium
- Layer: Business logic
- Evidence:
  - `src/voice/useVoice.ts:166`: `usable('wispr', key) ? 'wispr' : usable('sarvam', …) && cloud ? …`. Only Wispr skips the `cloud` (online) check.
  - README:229 says "cloud engines only when online".
  - e2e F: with Settings `online:false`, the engine is "Wispr Flow (online)", and the WebSocket opened and sent `{"type":"append","audio":"UklGRh…"}` (the recording).
  - e2e E (browser actually offline): the teacher's recording is lost after the WS and REST attempts; only the next tap uses the browser recognizer.
- Root cause: The `cloud` guard is missing from the Wispr branch.
- Impact & dependencies: The "offline" mode (the Settings toggle) still sends voice to a third party, which is a privacy expectation mismatch. When really offline, every first tap fails, and the "(online)" label is wrong.
- Recommended fix: `usable('wispr', key) && cloud`. Effort S.

### INT-4: API keys are exposed: VITE_ keys are baked into public JS; Settings keys sit in plaintext localStorage readable by every role
- Status: Risk
- Severity: High (any public build with keys)
- Layer: Security / Architecture
- Evidence:
  - Rebuilt with fake env keys (`VITE_GROQ_API_KEY=gsk_FAKEGROQ… VITE_GEMINI_API_KEY=AIzaFAKE… VITE_SARVAM_API_KEY=sk_FAKESARVAM123 VITE_WISPR_API_KEY=FAKEWISPR999 npx vite build --outDir <int>/dist-keys`). Each string appears literally once in `assets/index-*.js`. The build output was deleted after the check.
  - The Dockerfile (lines 13-21) bakes them in too. Its comment admits this, and BuildKit warns `SecretsUsedInArgOrEnv` ×8.
  - On Vercel, any `VITE_*` project env var is public in the same way. Which vars the Vercel project has is UNVERIFIED, because vercel.app is blocked from the sandbox.
  - Settings keys are stored as-is under `shikshaflow.settings.v1` (storage.ts:11, 178-196).
  - `canEditKeys={isHead}` (App.tsx:206) only hides the inputs. A teacher login on the same device can read the keys in devtools.
  - The Wispr key goes in the WebSocket URL query (wisprFlow.ts:61). That is the documented Wispr pattern, but it ends up in proxy and server logs.
  - The key is sent to Sarvam in the browser request even through the proxy.
- Root cause: A frontend-only architecture with no server-side secret holder.
- Impact & dependencies: Anyone who loads the site can extract and abuse the keys (billing, quota). No CSP is set (INT-9), so any future XSS also leaks them.
- Recommended fix: Add a tiny backend or edge function (Vercel function / nginx + small service) that holds the keys and proxies Sarvam, Groq and Gemini. Never ship VITE_ keys in public builds. Keep Settings keys only for a self-hosted single-device mode, and warn about it. Effort M.

### INT-5: The reading check ignores Sarvam/Groq keys and cannot capture a full passage
- Status: Partial
- Severity: Medium
- Layer: Frontend / Business logic
- Evidence:
  - Missing keys: `src/components/ReadingCheck.tsx:60-64` calls `useVoice({ wisprKey, micLang:'en-IN', onText })`. No `sarvamKey`, `groqKey` or `online` is passed, so the engine is Wispr or browser only. Firefox and in-app webviews (no Web Speech) get `none`, and the button is disabled (ReadingCheck.tsx:175).
  - Recording limits:
    - Recorder: `MAX_MS = 25000` and `SILENCE_STOP_MS = 1400` (useRecorder.ts:5-9).
    - Browser engine: `rec.continuous = false` (useSpeechRecognition.ts:93), so the first pause ends recognition.
    - Passage lengths (units.test.ts): l3-river is 34 words, which takes 68 s at 30 wpm and 45 s at 45 wpm. The l2 passages take 42-46 s at 30 wpm.
    - A slow early-grade reader is therefore cut off, and the unread words score as "missed".
  - `audioMs` (useVoice.ts:85) includes up to 7 s of lead-in and the 1.4 s trailing silence. For browser speech it is tap-to-final-result, so wpm is underestimated.
  - If audioMs is null, the duration defaults to 20000 ms (ReadingCheck.tsx:63).
  - Numerals: the passage "two goats" read as "2 goats" scores `missed` (units.test.ts). `similarity()` strips digits (fuzzy.ts:23-29).
- Root cause: The reading check reuses the push-to-talk command recorder, which is tuned for short commands, and only passes the Wispr key.
- Impact & dependencies: Accuracy and wpm stored in reading checks feed "Needs attention" risk flags (e.g. the demo's "Reading speed dropped 62 → 44 wpm"), so false at-risk flags are likely.
- Recommended fix: Pass the same effective keys and `online` flag. Add a "long-form" recorder mode (MAX ≈ 120 s, silence ≈ 4 s) and `continuous=true` for browser speech. Time from the first to the last voiced chunk. Normalise number words before scoring. Effort M.

### INT-6: Engine-failure bookkeeping gaps (failed Sarvam not remembered on backup success; mid-recording engine switch; confusing fallbacks)
- Status: Working-with-caveat
- Severity: Low
- Layer: Business logic
- Evidence:
  - e2e M: with Sarvam returning 403 and Groq ok, both taps call Sarvam first. This is because `dead` is applied only in `.catch` (useVoice.ts:121-129), and a successful `viaGroq(why)` returns early (useVoice.ts:107). A rejected key costs one extra round trip on every tap, plus up to a 20 s timeout if the call hangs.
  - midswitch.cjs: start recording on Sarvam, then go offline. `engineRef` becomes `browser` and the finished recording falls through to the Wispr branch (useVoice.ts:131) with an empty key. Captured: `wss://…/ws?api_key=` and `Authorization: Bearer` (empty). Alert: "Wispr Flow unavailable … Switched to the next voice option".
  - While that recording runs, `recorded` is false, so the stop button calls `browser.toggle()` instead of `recorder.stop()` (useVoice.ts:181-188). The teacher cannot stop it manually.
  - The Wispr path never retries the same recording on Sarvam/Groq (only Sarvam → Groq is chained).
- Root cause: The engine is re-derived on every render and read at finish time, instead of being captured at `start()`.
- Impact & dependencies: Wasted latency and quota, and misleading errors on flaky networks (the common case in rural schools).
- Recommended fix: Capture the engine and key in the recorder session at start. Record a dead engine on any hard failure, even if the backup succeeds. Chain Wispr → Sarvam → Groq on the same audio. Effort S.

### INT-7: The Groq backup for Hindi/Telugu mic settings returns native script that the on-device parser cannot read
- Status: Partial
- Severity: Medium
- Layer: API integration
- Evidence:
  - `groqTranscribe.ts:45-47` sends `language=hi|te` and no Roman-script prompt for hi/te.
  - Whisper normally outputs Devanagari or Telugu script for those languages. That is UNVERIFIED live (Groq is blocked here); the code's own comment calls it "Whisper's Devanagari / Telugu output", sarvamTranscribe.ts:5.
  - deva.test.ts: `parseLocal('रवि नहीं आया, एमडीएम तीस')` → absentees [], mdm null. `'Ravi nahi aaya…'` → ['ravi']. `'రవి రాలేదు'` → []. `'Ravi raledu'` → ['ravi'].
  - e2e L (hi-IN, Sarvam 500 → Groq returns Devanagari): "You said: रवि नहीं आया", and the turn went to the offline parser.
- Root cause: The fallback engine produces a different script from the primary, and the local parser is Roman-only. Only an LLM key (Gemini/Groq) can rescue it.
- Impact & dependencies: Without a Gemini/Groq-LLM key, or offline-parser-only, the "same recording retried on Groq" backup (README:228) is useless for Hindi/Telugu teachers.
- Recommended fix: For hi/te, either omit `language` and send the Roman-script prompt, or transliterate the Devanagari/Telugu output before parsing. Add a parser test for native script. Effort S-M.

### INT-8: The noise gate is driven by a simulated meter, so it rejects nothing in real use and everything (typed input too) when the toggle is on
- Status: Not implemented (as a real feature)
- Severity: Medium
- Layer: Business logic
- Evidence:
  - `src/hooks/useNoiseMeter.ts:4-8` says "Simulated … does not read the real microphone level". The centres are 36 dB idle, 47 dB listening and 84 dB noisy, with spread ±4/±6/±7 (lines 17-18).
  - So with the toggle off, the max is about 53 dB, which is below `NOISE_REJECT_DB = 70` (noise.ts:3). With it on, the min is about 77 dB. units.test.ts: `assessSignal(…,53)`.ok=true, `(…,77)`.ok=false.
  - VoiceHub.tsx:121 passes the simulated `db` for every submit, including typed text.
  - noisy-typed.cjs: with `noisy:true` persisted, typing "Ravi absent" → "Audio rejected by the noise gate". `noisy` survives a reload (storage.ts:191).
  - The real recorder already computes RMS (useRecorder.ts:79) but does not feed it to the gate.
- Root cause: A demo stand-in was never replaced by a measured signal.
- Impact & dependencies: README:148 ("Rejects input above 70 dB") overstates the feature. A teacher who flips the switch is locked out of typed commands too, until they find the banner's "turn off" button.
- Recommended fix: Derive dB from recorder RMS (pre-AGC, or use an AnalyserNode). Apply the gate only to mic input. Do not persist the simulation flag, or label it demo-only. Effort M.

### INT-9: No security headers or CSP on nginx, and none configured for Vercel
- Status: Risk
- Severity: Low
- Layer: Security / Configuration
- Evidence:
  - curl `-I http://localhost:8089/` (repo nginx.conf in nginx:1.27-alpine) returns only Server/Date/Content-Type/ETag. No CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy or Permissions-Policy.
  - The `Server: nginx/1.27.5` version is disclosed (`server_tokens` not off).
  - index.html has no CSP meta.
  - There is no vercel.json `headers` block, so Vercel adds nothing app-specific.
  - index.html has no `Cache-Control: no-cache`, so a stale index after a redeploy can point at deleted hashed assets.
  - `/assets/` emits two Cache-Control headers.
- Root cause: Not configured.
- Impact & dependencies: Keys live in localStorage (INT-4), so a CSP would be the main mitigation if XSS ever appears. No XSS sink was found today. With no frame protection, the app can be framed for clickjacking. A third-party embedder could also request mic access via `allow="microphone"`.
- Recommended fix: Set `Content-Security-Policy: default-src 'self'; connect-src 'self' https://api.groq.com https://generativelanguage.googleapis.com https://api.sarvam.ai wss://platform-api.wisprflow.ai https://platform-api.wisprflow.ai; frame-ancestors 'none'; object-src 'none'`. Also add `Permissions-Policy: microphone=(self)`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `server_tokens off`, and `no-cache` for index.html. Mirror these in vercel.json. Effort S.

### INT-10: Dependency advisories: xlsx 0.18.5 (high, runtime) and the dev toolchain (critical/moderate)
- Status: Risk
- Severity: Medium (xlsx parses user-uploaded files); Low for dev tools
- Layer: Security
- Evidence:
  - `npm audit --omit=dev`: `xlsx * Severity: high, Prototype Pollution GHSA-4r6h-8v6p-xvw6; ReDoS GHSA-5pgg-2g8v-p4x9; No fix available` (node_modules/xlsx version 0.18.5).
  - `XLSX.read(buffer, …)` on uploaded files is at src/lib/xlsxIO.ts:53.
  - Full `npm audit`: 7 vulnerabilities (3 moderate, 2 high, 2 critical): tinypool (critical, RCE gadget), @vitest/mocker, vitest, vite ≤6.4.3, esbuild ≤0.24.2 (dev server reachable cross-site), vite-node.
- Root cause: SheetJS stopped publishing to npm after 0.18.5; the fixes (0.19.3 for prototype pollution, 0.20.2 for ReDoS) ship only from cdn.sheetjs.com. The toolchain is pinned to vite 5 / vitest 2.
- Impact & dependencies: A malicious .xlsx could pollute prototypes or hang the tab, client-side only. The dev-server issues matter only when running `npm run dev` / `preview` on a reachable interface.
- Recommended fix: `npm i https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (or the latest). Upgrade vite and vitest. Effort S-M.

### INT-11: The Wispr Flow wire protocol is unconfirmed and probably differs from the current docs
- Status: Partial (UNVERIFIED)
- Severity: Medium (only if a Wispr key is used)
- Layer: API integration
- Evidence:
  - What the code sends: `{type:'append', audio:<whole WAV base64>, position:0}` then `{type:'commit', total_packets:1}` (wisprFlow.ts:13-24; captured in e2e H).
  - The code's own banner says "VERIFY AGAINST https://api-docs.wisprflow.ai … Public sources disagree".
  - api-docs.wisprflow.ai does not resolve from the sandbox.
  - Web search snippets of the Wispr docs/quickstart describe something different:
    - append payloads hold an `audio_packets` object (packets array, volumes, packet duration, encoding)
    - positions count packets
    - a final append with a `final` flag
  - The URLs (`wss://platform-api.wisprflow.ai/api/v1/dash/ws?api_key=`, REST `/api/v1/dash/api`) match the docs.
  - The REST body `{audio, properties:{}}` is not confirmed.
- Root cause: Implemented before API access was available.
- Impact & dependencies: Wispr transcription likely fails at runtime and falls back after one failed tap (INT-3/INT-6). This counts as a hard failure only if the error message matches the regex. A server-side validation error such as "HTTP 400" is not "hard", so the mic keeps retrying Wispr forever.
- Recommended fix: Implement against the official schema with a recorded fixture test. Treat any 4xx as a hard failure for engine selection. Effort S-M.

### INT-12: Minor voice and speech issues
- Status: Working-with-caveat
- Severity: Low
- Layer: Frontend
- Evidence:
  - Resampler has no anti-alias filter: a 12 kHz tone at 48 kHz comes out as a full-amplitude 4 kHz tone (units.test.ts: rms 0.3536, apparent freq 4000). Speech above 8 kHz (fricatives) folds into the band. Impact is small for ASR.
  - speech.ts `pickVoice` prefers local voices, but if only a network Hindi voice exists it is chosen. Offline it fails silently, with no English fallback (speech.test.ts "hi-IN remote" case picks "Google hindi").
  - There is no `voiceschanged` listener (grep finds none), so an utterance before Chrome loads voices uses the English fallback (speech.test.ts "no voices" case).
  - ReadingCheck.tsx:57 maps an English-preferring teacher to Hindi encouragement (`=== 'en' ? 'hi'`).
  - The README is stale or contradictory:
    - README:128 says the app "does not do its own speech recognition", but it records and transcribes.
    - README:235 lists the engine order without Sarvam.
    - The LoginScreen shows demo PINs (users.ts:89-93, by design).
  - The PIN model is device-local only:
    - 4-digit SHA-256 with a non-secret salt, so all 10^4 PINs brute-force instantly from localStorage.
    - Lockout is in memory and resets on reload (useAuth.ts:34).
    - The session is just a user id in sessionStorage, so setting `shikshaflow.session.v1` to a headteacher id in devtools logs in as them.
    - users.ts:3 says it is "not account security"; noted for completeness.
- Root cause / Fix: Use a short FIR low-pass (or OfflineAudioContext) before decimation; prefer local voices with an English fallback; update the README; use PBKDF2 and a persisted lockout if the PIN is meant to deter. Effort S each.

## 3. Not verified / out of reach
- Live behaviour of api.sarvam.ai, api.groq.com and platform-api.wisprflow.ai: the sandbox proxy returns 403 for all three. Whether Sarvam and Groq send CORS headers for browser calls is UNVERIFIED (search results disagree for Groq; nothing explicit for Sarvam). Gemini was reachable and does send CORS headers.
- Whether `gemini-flash-latest`, `gemini-flash-lite-latest`, `gemini-2.5-flash` and `gemini-2.5-flash-lite` resolve for a real key. The `-latest` aliases are documented by Google; testing needs a valid key.
- docs.sarvam.ai and api-docs.wisprflow.ai do not resolve here, so findings rely on search snippets.
- The deployed Vercel site (vercel.app blocked): which VITE_ env vars it has, what its build baked in, and its response headers.
- Full `docker compose up --build`: `npm ci` inside the container failed in the sandbox ("Exit handler never called!"). The nginx stage was tested separately with the local dist.
- The real Web Speech API (headless Chromium reports it as supported, but it needs Google's servers), and Whisper's actual script choice for `language=hi/te`.
- Real-device microphone behaviour (AGC, sample rates other than 48 kHz). Only the fake capture device was exercised.
