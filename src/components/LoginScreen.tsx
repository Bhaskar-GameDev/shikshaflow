import { useEffect, useState } from 'react';
import { ArrowLeft, Cloud, Delete, KeyRound, LoaderCircle, Mic, School, Smartphone, UserRound } from 'lucide-react';
import { serverInfo, serverNotSetUp } from '../lib/schoolServer';
import type { Auth } from '../auth/useAuth';
import { DEMO_STAFF, PIN_MAX, PIN_RULE, ROLE_LABEL, isValidPin, rememberPinLength, rememberedPinLength, type StaffUser } from '../auth/users';

const initials = (name: string): string =>
  name
    .replace(/\b(ma'?am|sir)\b/gi, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Shared-phone login: pick your profile, then a big PIN pad (PINs are 4 or 6 digits). */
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
  /**
   * How many digits this profile's PIN has, when this phone knows: the PIN is then checked as soon
   * as the last digit is in. Phone-only profiles carry it (older ones are 4 digits); for a school
   * server profile it is what last worked on this phone. Not known: the teacher taps OK.
   */
  const [lengthUnknown, setLengthUnknown] = useState(false);
  const pinLength = !picked || lengthUnknown ? null : auth.mode === 'local' ? (picked.pinLength ?? 4) : rememberedPinLength(picked.id);

  const submit = async (full: string): Promise<void> => {
    if (!picked) return;
    setChecking(true);
    const res = await auth.login(picked.id, full);
    setChecking(false);
    if (res.ok) return;
    setPin('');
    // The PIN may have been changed on another phone to one of a different length: stop checking
    // at the old length, or a longer PIN could never be typed in.
    if (auth.mode === 'server' && res.reason !== 'offline') {
      rememberPinLength(picked.id, null);
      setLengthUnknown(true);
    }
    if (res.reason === 'locked') {
      setLockedUntil(Date.now() + res.lockedForMs);
      setNow(Date.now());
      setError(res.lockedForMs > 60_000 ? `Too many wrong PINs. Locked for ${Math.ceil(res.lockedForMs / 60_000)} minutes.` : `Too many wrong PINs. Wait ${Math.ceil(res.lockedForMs / 1000)} seconds.`);
    } else if (res.reason === 'offline') {
      setError(`${res.message} Check the internet and try again.`);
    } else {
      setError(`Wrong PIN. ${res.attemptsLeft} ${res.attemptsLeft === 1 ? 'try' : 'tries'} left.`);
    }
  };

  const press = (d: string): void => {
    if (checking || locked || pin.length >= PIN_MAX) return;
    const next = pin + d;
    setError(null);
    setPin(next);
    if (next.length === (pinLength ?? PIN_MAX)) void submit(next);
  };
  const confirm = (): void => {
    if (checking || locked || !isValidPin(pin)) return;
    void submit(pin);
  };

  useEffect(() => {
    if (!picked) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter') confirm();
      else if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const back = (): void => {
    setPicked(null);
    setPin('');
    setError(null);
    setLengthUnknown(false);
  };

  const showDemo = auth.mode === 'local' || !!serverInfo()?.demo;
  const demoPin = picked && showDemo ? DEMO_STAFF.find((d) => d.id === picked.id)?.pin : undefined;
  const left = lockedUntil - now;

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto bg-canvas px-4 py-8 text-ink-deep">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink text-white" aria-hidden>
          <Mic size={24} />
        </span>
        <div>
          <h1 className="headline text-3xl text-ink-deep">ShikshaFlow</h1>
          <p className="text-sm text-ink-mid">Speak it. Check it. Done.</p>
        </div>
      </div>
      <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ink-soft px-3 py-1 text-xs font-semibold text-ink">
        {auth.mode === 'server' ? <Cloud size={13} aria-hidden /> : <Smartphone size={13} aria-hidden />}
        {auth.mode === 'server' ? 'School server: accounts and registers are shared' : 'This phone only: no school server'}
      </p>
      {auth.mode === 'local' && (
        <p className="mt-2 max-w-sm text-center text-xs text-ink-mid">
          Registers and PINs are kept on this phone. A PIN keeps colleagues out of each other&rsquo;s classes; it does not protect the data from someone who has the phone.
          {serverNotSetUp() && ' This site has a school server that is not switched on yet: once it is, registers are shared between phones and kept safe on the server (docs/DEPLOYMENT.md).'}
        </p>
      )}
      {auth.expired && (
        <p className="mt-3 max-w-sm rounded-xl bg-warn-soft px-3 py-2 text-center text-sm font-semibold text-warn-dark ring-2 ring-inset ring-warn" role="status">
          Your session ended (time limit, PIN change or account change). Please log in again. Unsaved changes stay on this phone.
        </p>
      )}

      {!auth.ready ? (
        <LoaderCircle size={32} className="mt-16 animate-spin text-ink" aria-label="Loading" />
      ) : auth.needsSetup ? (
        <SetupSchool auth={auth} />
      ) : !picked ? (
        <section className="mt-8 w-full max-w-sm" aria-label="Choose your profile">
          <p className="headline text-center text-xl text-ink-deep">Who is using the phone?</p>
          <p className="mb-3 text-center text-sm text-ink-mid">फ़ोन कौन इस्तेमाल कर रहा है? · Tap your name</p>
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
                  className="flex min-h-16 w-full items-center gap-3 rounded-[14px] bg-white px-3 py-2 text-left ring-2 ring-inset ring-rule transition-all hover:bg-ink-soft hover:ring-ink"
                >
                  <span className="headline flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ink-soft text-lg text-ink" aria-hidden>
                    {initials(u.name) || <UserRound size={20} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold leading-tight">{u.name}</span>
                    <span className="flex items-center gap-1 text-sm text-ink-mid">
                      {u.role === 'headteacher' && <School size={13} aria-hidden />}
                      {ROLE_LABEL[u.role]}
                      {u.role === 'teacher' && u.classes.length > 0 && ` · Class ${u.classes.join(', ')}`}
                      {u.role === 'headteacher' && ' · all classes'}
                    </span>
                  </span>
                  {u.role === 'headteacher' && (
                    <span className="ml-auto shrink-0 rounded-md bg-confirm-soft px-2 py-0.5 text-[13px] font-bold text-confirm-dark">Headmaster</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {auth.users.length === 0 && (
            <p className="rounded-xl bg-white p-3 text-center text-sm text-ink-mid ring-2 ring-inset ring-rule">
              Cannot reach the school server to list staff. Check the internet and reload.
            </p>
          )}
          {showDemo && (
            <p className="mt-6 text-center text-xs text-ink-mid">
              Demo PINs: Lakshmi Ma'am 1111 · Ramesh Sir 2222 · Rao Sir 9999 (unless changed)
            </p>
          )}
        </section>
      ) : (
        <section className="mt-8 flex w-full max-w-xs flex-col items-center" aria-label={`Enter PIN for ${picked.name}`}>
          <button type="button" onClick={back} className="mb-2 inline-flex min-h-11 items-center gap-1 self-start pr-3 text-sm font-semibold text-ink hover:text-ink-dark">
            <ArrowLeft size={16} aria-hidden />
            Back
          </button>
          <p className="headline text-2xl text-ink-deep">{picked.name}</p>
          <p className="mb-5 flex items-center gap-1.5 text-sm text-ink-mid">
            <KeyRound size={14} aria-hidden />
            {pinLength ? `Type your ${pinLength}-digit PIN` : 'Type your PIN, then tap OK'}
          </p>
          <div
            className={`mb-2 flex gap-[18px] ${error ? 'animate-[shake_0.3s]' : ''}`}
            aria-live="polite"
            aria-label={pinLength ? `${pin.length} of ${pinLength} digits entered` : `${pin.length} digit${pin.length === 1 ? '' : 's'} entered`}
          >
            {Array.from({ length: Math.max(pinLength ?? 4, pin.length) }, (_, i) => (
              <span
                key={i}
                className={`h-5 w-5 rounded-full border-[2.5px] ${
                  error && pin.length === 0 ? 'border-danger' : 'border-ink'
                } ${i < pin.length ? 'bg-ink' : 'bg-transparent'}`}
              />
            ))}
          </div>
          <p className="mb-3 h-5 text-sm font-semibold text-danger" role="alert">
            {locked ? (left > 60_000 ? `Locked · ${Math.ceil(left / 60_000)} min` : `Locked · ${Math.ceil(left / 1000)}s`) : error}
          </p>
          <div className="grid w-full grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => press(d)}
                disabled={locked || checking}
                className="headline h-[68px] rounded-[14px] bg-white text-3xl font-semibold text-ink-deep ring-2 ring-inset ring-rule transition-colors active:bg-ink active:text-white active:ring-0 disabled:opacity-40"
              >
                {d}
              </button>
            ))}
            {pinLength ? (
              <span />
            ) : (
              <button
                type="button"
                onClick={confirm}
                disabled={locked || checking || !isValidPin(pin)}
                className="h-[68px] rounded-[14px] bg-ink text-xl font-bold text-white hover:bg-ink-dark disabled:bg-ink-soft disabled:text-ink-mid"
              >
                OK
              </button>
            )}
            <button
              type="button"
              onClick={() => press('0')}
              disabled={locked || checking}
              className="headline h-[68px] rounded-[14px] bg-white text-3xl font-semibold text-ink-deep ring-2 ring-inset ring-rule transition-colors active:bg-ink active:text-white active:ring-0 disabled:opacity-40"
            >
              0
            </button>
            <button type="button" onClick={() => setPin((p) => p.slice(0, -1))} className="flex h-[68px] items-center justify-center rounded-[14px] text-ink hover:bg-ink-soft">
              <Delete size={26} aria-hidden />
              <span className="sr-only">Delete digit</span>
            </button>
          </div>
          <p className="mt-auto pt-5 text-center text-xs text-ink-mid">
            {demoPin ? `Demo PIN: ${demoPin} (unless the headteacher changed it)` : 'Forgot your PIN? The headmaster can reset it.'}
          </p>
        </section>
      )}
    </div>
  );
}

/** First run against a new school server: create the headteacher account with the setup code. */
function SetupSchool({ auth }: { auth: Auth }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = !!serverInfo()?.setupAllowed;
  return (
    <form
      className="mt-8 w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 text-slate-800 shadow-lg"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!isValidPin(pin)) return setError(`Choose a PIN. ${PIN_RULE}`);
        setBusy(true);
        const err = await auth.setupSchool(code.trim(), name.trim(), pin);
        setBusy(false);
        setError(err);
      }}
    >
      <h2 className="text-lg font-bold">Set up this school</h2>
      {allowed ? (
        <>
          <p className="text-sm text-slate-600">The school server has no accounts yet. Create the headteacher account; the headteacher then adds teachers in Staff &amp; PINs.</p>
          <label className="block text-sm font-semibold">
            Setup code (SETUP_TOKEN from the server settings)
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 px-3" />
          </label>
          <label className="block text-sm font-semibold">
            Headteacher&rsquo;s name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 px-3" />
          </label>
          <label className="block text-sm font-semibold">
            PIN, 6 digits (4 also works)
            <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX))} inputMode="numeric" type="password" autoComplete="new-password" className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 px-3" />
          </label>
          {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary min-h-11 w-full disabled:opacity-50">
            {busy ? 'Setting up…' : 'Create headteacher account'}
          </button>
        </>
      ) : (
        <p className="text-sm text-slate-600">The school server has no accounts yet, and no SETUP_TOKEN is set. Add SETUP_TOKEN to the server&rsquo;s environment variables (see docs/DEPLOYMENT.md), then reload.</p>
      )}
    </form>
  );
}
