# Deploying ShikshaFlow

ShikshaFlow runs in one of two modes. The app picks the mode by itself when it starts: it calls `/api/health`.

| Mode | When | Data | Accounts | AI / voice keys |
|---|---|---|---|---|
| **School server** | `/api/health` answers and a database is configured | One copy on the server, plus a working copy on each phone (works offline, syncs when online) | Real accounts, checked by the server; roles enforced on the server | Held on the server; phones call `/api/proxy/...` |
| **Phone only** | No server (Docker image, `build:single`, a static host, or Vercel without `DATABASE_URL`) | This phone only; back up with *Export .xlsx* | Demo PINs, checked on the phone (fine for a demo, not a security boundary) | Typed into Settings on that phone, if at all |

## 1. Vercel + hosted Postgres (school server)

1. **Create a Postgres database.** Any hosted Postgres works: Neon, Supabase, or Vercel's Postgres integration. Copy the
   connection string. For Supabase use the *transaction pooler* URL (port 6543); for Neon the pooled URL. The app creates its
   four tables (`sf_staff`, `sf_classes`, `sf_audit`, `sf_rate`) on first use.
2. **Set environment variables** in Vercel → Project → Settings → Environment Variables (Production, and Preview if you use it):

   | Variable | Required | What it is |
   |---|---|---|
   | `DATABASE_URL` | yes | The Postgres connection string |
   | `SESSION_SECRET` | yes | At least 32 random characters, e.g. `openssl rand -base64 48`. Signs logins **and is mixed into every PIN hash** (see the warning below) |
   | `SETUP_TOKEN` | for first run | A one-time code for creating the first headteacher account. Remove it after setup |
   | `GEMINI_API_KEY` | optional | Gemini, understands commands |
   | `SARVAM_API_KEY` | optional | Sarvam speech-to-text (Hindi / Telugu / Hinglish) |
   | `GROQ_API_KEY` | optional | Groq Whisper speech-to-text and the Groq command parser |
   | `SHIKSHAFLOW_DEMO_SEED` | demo only | `1` = create the demo staff room (demo PINs 1111 / 2222 / 9999) and demo classes in an empty database. **Never on a real school's deployment** |

3. **Delete any old `VITE_*` keys** (`VITE_GEMINI_API_KEY`, `VITE_SARVAM_API_KEY`, `VITE_GROQ_API_KEY`, `VITE_WISPR_API_KEY`) and
   **rotate those keys at the provider.** Earlier builds put them in the public JavaScript, so anyone who opened the site could
   copy them. The app no longer reads them.
4. **Redeploy.** `vercel.json` sends `/api/*` to the single function `api/router.ts` and sets the security headers.
5. **Create the headteacher.** Open the site. It shows *Set up your school*. Enter the `SETUP_TOKEN`, the headteacher's name and a
   4-8 digit PIN. The code only works while the staff list is empty. Then remove `SETUP_TOKEN` from Vercel and redeploy.
6. **Add staff and classes.** As headteacher: *Staff* to add teachers, assign classes and reset PINs; *Open an Excel register*
   to add each class. Teachers then log in on their own phones.

Check it: `https://<your-site>/api/health` should return `"configured":true,"reachable":true`. The headteacher's
*Activity log → Check school server log* button verifies that the server's log hash chain is unbroken.

### What the server enforces

- PINs: scrypt with a per-user salt; 5 wrong PINs lock that account for 15 minutes on every phone; 30 attempts per
  15 minutes per network address.
- Sessions last 12 hours and end at once when the person's PIN is reset, their role changes or they are removed.
- Teachers can only read and save their own classes. Only a headteacher can manage staff, add, rename or delete classes,
  read the full log or check it.
- A save must name the version it was based on. If another phone saved first, the server refuses it and returns its copy.
  The phone then shows the school copy, re-applies only its own attendance entries for days the other phone did not
  touch, keeps its version as a backup, and tells the teacher.
- Each activity-log entry is stamped with the logged-in person and chained by hash, so a later edit or deletion in
  the database shows up as a broken chain.
- AI proxy: 30 calls a minute and 1,500 a day per person; bodies up to 4 MB.

### Important caveats

- **Do not change `SESSION_SECRET` casually.** Changing it logs everyone out *and makes every stored PIN invalid*: the
  headteacher must then reset each PIN. To recover the headteacher account, delete its row in `sf_staff` (or all rows) and
  run the setup step again with a `SETUP_TOKEN`.
- **Offline login:** a phone that has logged in online keeps a slow-hash check of that PIN for 14 days, so a teacher can open
  the app and take attendance without signal. That check gives no access to the server; changes upload at the next online
  login. Someone with the phone and devtools could brute-force a 4-digit PIN from it, so give staff 6-digit PINs on shared phones (the app accepts 4 or 6 digits).
- **Reading checks** are stored with the class register on the server. Each phone uploads its own and merges the
  others' by check, so two phones never overwrite each other. The merge only ever adds: checks dropped on one phone
  (for example with a removed student) can come back from another phone that still holds them.
- Vercel limits request bodies to about 4.5 MB: a very large voice recording or register can be refused.
- The Docker image (nginx) is a static build, so it runs in phone-only mode. Its Sarvam proxy uses the container's
  own DNS servers and checks Sarvam's certificate, so it needs outbound DNS and HTTPS from the container.

## 2. Local development

```bash
npm install
SHIKSHAFLOW_DEV_MEMORY=1 SESSION_SECRET=dev-secret-dev-secret-dev-secret-00 SETUP_TOKEN=letmein npm run dev
```

This serves the same `/api` handler from Vite with an in-memory database (lost on restart). Add
`SHIKSHAFLOW_DEMO_SEED=1` for the demo staff room. To use a real database set `DATABASE_URL` instead of
`SHIKSHAFLOW_DEV_MEMORY`. These variables can also go in a git-ignored `.env.local`. `npm run dev` with none of them runs
phone-only mode.

Tests: `npm test` runs the server suite against the in-memory store. Set `TEST_DATABASE_URL` to also run it against
Postgres (CI does this with a Postgres 16 service).

## 3. Phone only

```bash
docker compose up --build        # http://localhost:8080
npm run build:single             # dist-single/index.html, works from a pen drive
```

No keys and no server needed. Keys typed into Settings stay on that phone and are sent straight to the provider.

## 4. Offline and caching

Built sites register a service worker (`/sw.js`, generated at build time): after one visit the app opens with no
signal, and new versions load on the next visit. `/api/*` is never cached. `index.html` and `sw.js` are served with
`no-cache`; hashed assets are cached for a year.
