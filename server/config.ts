import { createApp, type Handler, type ServerEnv } from './app.js';
import { createMemoryStore } from './store/memory.js';
import { createPostgresStore } from './store/postgres.js';
import type { Store } from './types.js';

/**
 * Builds the server from environment variables. One instance per process: a warm serverless
 * function reuses its database pool across requests.
 *
 *   DATABASE_URL            Postgres connection string (Neon, Supabase, Vercel Postgres...)
 *   SESSION_SECRET          at least 32 random characters; signs sessions and peppers PINs
 *   SETUP_TOKEN             one-time code for creating the first headteacher account
 *   GEMINI_API_KEY, GROQ_API_KEY, SARVAM_API_KEY   AI / speech keys (server-side only)
 *   SHIKSHAFLOW_DEMO_SEED=1 demo staff room with demo PINs (demo deployments only)
 *   SHIKSHAFLOW_DEV_MEMORY=1  in-memory database for local development (data lost on restart)
 */
let cached: Handler | null = null;

export function storeFromEnv(env: NodeJS.ProcessEnv): Store | null {
  if (env.DATABASE_URL) return createPostgresStore(env.DATABASE_URL);
  if (env.SHIKSHAFLOW_DEV_MEMORY === '1') return createMemoryStore();
  return null;
}

export function serverFromEnv(env: NodeJS.ProcessEnv = process.env): Handler {
  if (cached) return cached;
  const serverEnv: ServerEnv = {
    SESSION_SECRET: env.SESSION_SECRET,
    SETUP_TOKEN: env.SETUP_TOKEN,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GROQ_API_KEY: env.GROQ_API_KEY,
    SARVAM_API_KEY: env.SARVAM_API_KEY,
    SHIKSHAFLOW_DEMO_SEED: env.SHIKSHAFLOW_DEMO_SEED,
  };
  cached = createApp({ store: storeFromEnv(env), env: serverEnv });
  return cached;
}
