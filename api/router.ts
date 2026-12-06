import { serverFromEnv } from '../server/config.js';

/**
 * Vercel function: every /api/* request is rewritten here (see vercel.json) and handled by the
 * school server in server/app.ts.
 */
const handle = (req: Request): Promise<Response> => serverFromEnv()(req);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
