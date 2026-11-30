import { useEffect, useState } from 'react';
import { ArrowLeft, Delete, KeyRound, LoaderCircle, Mic, School, UserRound } from 'lucide-react';
import type { Auth } from '../auth/useAuth';
import { DEMO_STAFF, ROLE_LABEL, type StaffUser } from '../auth/users';

const initials = (name: string): string =>
  name
    .replace(/\b(ma'?am|sir)\b/gi, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Shared-phone login: pick your profile, then a big 4-digit PIN pad. */
export function LoginScreen({ auth }: { auth: Auth }) {
  const [picked, setPicked] = useState<StaffUser | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (lockedUntil <= Date.now()) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [lockedUntil]);
  const locked = lockedUntil > now;

  const submit = async (full: string): Promise<void> => {
    if (!picked) return;
    setChecking(true);
    const res = await auth.login(picked.id, full);
    setChecking(false);
    if (res.ok) return;
    setPin('');
    if (res.reason === 'locked') {
      setLockedUntil(Date.now() + res.lockedForMs);
      setNow(Date.now());
      setError('Too many wrong PINs. Wait 30 seconds.');
    } else {
      setError(`Wrong PIN. ${res.attemptsLeft} ${res.attemptsLeft === 1 ? 'try' : 'tries'} left.`);
    }
  };

  const press = (d: string): void => {
    if (checking || locked || pin.length >= 4) return;
    const next = pin + d;
    setError(null);
    setPin(next);
    if (next.length === 4) void submit(next);
  };

  useEffect(() => {
    if (!picked) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') setPicked(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const demoPin = picked ? DEMO_STAFF.find((d) => d.id === picked.id)?.pin : undefined;

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto bg-gradient-to-b from-ink to-[#1e40af] px-4 py-8 text-white">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25" aria-hidden>
          <Mic size={24} />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">ShikshaFlow</h1>
          <p className="text-sm text-white/80">Speak it. Check it. Done.</p>
        </div>
      </div>

      {!auth.ready ? (
        <LoaderCircle size={32} className="mt-16 animate-spin" aria-label="Loading" />
      ) : !picked ? (
        <section className="mt-8 w-full max-w-sm" aria-label="Choose your profile">
          <p className="text-center text-base font-semibold">Who is using the phone?</p>
          <p className="mb-3 text-center text-sm text-white/80">फ़ोन कौन इस्तेमाल कर रहा है? · Tap your name</p>
          <ul className="space-y-2">
            {auth.users.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPicked(u);
                    setPin('');
                    setError(null);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left text-slate-800 shadow-md transition-transform hover:scale-[1.01]"
                >
                  <span
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-extrabold ${
                      u.role === 'headteacher' ? 'bg-warn-soft text-amber-900' : 'bg-ink-soft text-ink'
                    }`}
                  >
                    {initials(u.name) || <UserRound size={20} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold">{u.name}</span>
                    <span className="flex items-center gap-1 text-xs text-slate-600">
                      {u.role === 'headteacher' && <School size={12} aria-hidden />}
                      {ROLE_LABEL[u.role]}
                      {u.role === 'teacher' && u.classes.length > 0 && ` · Class ${u.classes.join(', ')}`}
                      {u.role === 'headteacher' && ' · all classes'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center text-xs text-white/70">
            Demo PINs: Lakshmi Ma'am 1111 · Ramesh Sir 2222 · Rao Sir 9999 (unless changed)
          </p>
        </section>
      ) : (
        <section className="mt-8 flex w-full max-w-xs flex-col items-center" aria-label={`Enter PIN for ${picked.name}`}>
          <button type="button" onClick={() => setPicked(null)} className="mb-2 inline-flex items-center gap-1 self-start text-sm font-semibold text-white/80 hover:text-white">
            <ArrowLeft size={16} aria-hidden />
            Back
          </button>
          <p className="text-lg font-bold">{picked.name}</p>
          <p className="mb-4 flex items-center gap-1.5 text-sm text-white/80">
            <KeyRound size={14} aria-hidden />
            Enter your 4-digit PIN
          </p>
          <div className={`mb-2 flex gap-3 ${error ? 'animate-[shake_0.3s]' : ''}`} aria-live="polite" aria-label={`${pin.length} of 4 digits entered`}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={`h-4 w-4 rounded-full border-2 border-white ${i < pin.length ? 'bg-white' : ''}`} />
            ))}
          </div>
          <p className="mb-3 h-5 text-sm font-semibold text-amber-200" role="alert">
            {locked ? `Locked · ${Math.ceil((lockedUntil - now) / 1000)}s` : error}
          </p>
          <div className="grid w-full grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button key={d} type="button" onClick={() => press(d)} disabled={locked || checking} className="h-16 rounded-2xl bg-white/15 text-2xl font-bold hover:bg-white/25 disabled:opacity-40">
                {d}
              </button>
            ))}
            <span />
            <button type="button" onClick={() => press('0')} disabled={locked || checking} className="h-16 rounded-2xl bg-white/15 text-2xl font-bold hover:bg-white/25 disabled:opacity-40">
              0
            </button>
            <button type="button" onClick={() => setPin((p) => p.slice(0, -1))} className="flex h-16 items-center justify-center rounded-2xl hover:bg-white/15">
              <Delete size={24} aria-hidden />
              <span className="sr-only">Delete digit</span>
            </button>
          </div>
          {demoPin && <p className="mt-4 text-xs text-white/70">Demo PIN: {demoPin} (unless the headteacher changed it)</p>}
        </section>
      )}
    </div>
  );
}
