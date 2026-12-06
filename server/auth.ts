import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { StaffPublic, StaffRow } from './types.js';

/**
 * Accounts on the school server.
 *
 * - PINs are hashed with scrypt, a per-user random salt and a server-side pepper derived from
 *   SESSION_SECRET. A 4-digit PIN has only 10,000 values, so the pepper is what stops someone with
 *   a copy of the database from simply trying them all. Consequence: changing SESSION_SECRET
 *   means every PIN must be reset (documented in docs/DEPLOYMENT.md).
 * - Failed logins lock the account on the server (5 tries, then 15 minutes), so reloading the
 *   page or using another phone does not reset the counter (SF-13).
 * - Sessions are HMAC-signed tokens that expire after 12 hours. Each request reloads the staff
 *   row, so a removed teacher, a role change or a PIN reset takes effect on the next request.
 */

export const MAX_FAILED = 5;
export const LOCK_MS = 15 * 60_000;
export const TOKEN_TTL_MS = 12 * 60 * 60_000;

export function isValidServerPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin);
}

function scrypt(pin: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(pin, salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

function pepper(secret: string): string {
  return createHmac('sha256', secret).update('shikshaflow-pin-pepper').digest('hex');
}

export async function hashServerPin(pin: string, secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(`${pin}:${pepper(secret)}`, salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

/** Always does the full scrypt work, even for a malformed hash, so timing reveals nothing. */
export async function checkServerPin(pin: string, stored: string, secret: string): Promise<boolean> {
  const [kind, saltHex, keyHex] = stored.split('$');
  const salt = kind === 'scrypt' && saltHex ? Buffer.from(saltHex, 'hex') : randomBytes(16);
  const key = await scrypt(`${pin}:${pepper(secret)}`, salt);
  const want = kind === 'scrypt' && keyHex ? Buffer.from(keyHex, 'hex') : randomBytes(32);
  return want.length === key.length && timingSafeEqual(want, key) && kind === 'scrypt';
}

interface TokenBody {
  sub: string;
  v: number;
  iat: number;
  exp: number;
}

const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64url');
const sign = (body: string, secret: string): string => createHmac('sha256', secret).update(`sf1.${body}`).digest('base64url');

export function issueToken(staff: Pick<StaffRow, 'id' | 'tokenVersion'>, secret: string, now = Date.now()): { token: string; expiresAt: number } {
  const exp = now + TOKEN_TTL_MS;
  const body = b64(JSON.stringify({ sub: staff.id, v: staff.tokenVersion, iat: now, exp } satisfies TokenBody));
  return { token: `sf1.${body}.${sign(body, secret)}`, expiresAt: exp };
}

/** Returns the token's claims when its signature is valid and it has not expired. */
export function readToken(token: string, secret: string, now = Date.now()): TokenBody | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'sf1') return null;
  const [, body, sig] = parts;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenBody;
    if (typeof t.sub !== 'string' || typeof t.v !== 'number' || typeof t.exp !== 'number' || t.exp <= now) return null;
    return t;
  } catch {
    return null;
  }
}

export function toPublic(s: StaffRow): StaffPublic {
  return { id: s.id, name: s.name, role: s.role, classes: s.role === 'headteacher' ? [] : s.classes };
}

export function mayOpenClass(s: StaffRow, label: string): boolean {
  return s.role === 'headteacher' || s.classes.includes(label);
}

export function newStaffId(): string {
  return `u-${randomBytes(6).toString('hex')}`;
}
