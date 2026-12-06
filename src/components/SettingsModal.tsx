import { useEffect, useState } from 'react';
import { Cpu, Eye, EyeOff, KeyRound, ShieldCheck, Sparkles, X } from 'lucide-react';
import { serverInfo } from '../lib/schoolServer';
import { DEFAULT_GROQ_MODEL, LANG_LABEL, type Settings, type SmsLangSetting } from '../types';

interface SettingsModalProps {
  open: boolean;
  /** API keys are headteacher-only. */
  canEditKeys?: boolean;
  settings: Settings;
  onSave: (patch: Partial<Settings>) => void;
  onClose: () => void;
}

const MIC_LANGS: { value: string; label: string }[] = [
  { value: 'en-IN', label: 'English (India) - best for Hinglish / Tenglish in Roman script' },
  { value: 'hi-IN', label: 'Hindi (India)' },
  { value: 'te-IN', label: 'Telugu (India)' },
];

const SMS_LANGS: { value: SmsLangSetting; label: string }[] = [
  { value: 'auto', label: 'Auto - match the language I speak' },
  { value: 'hi', label: LANG_LABEL.hi },
  { value: 'te', label: LANG_LABEL.te },
  { value: 'en', label: LANG_LABEL.en },
];

export function SettingsModal({ open, settings, onSave, onClose, canEditKeys = true }: SettingsModalProps) {
  const [wisprKey, setWisprKey] = useState(settings.wisprKey);
  const [sarvamKey, setSarvamKey] = useState(settings.sarvamKey);
  const [geminiKey, setGeminiKey] = useState(settings.geminiKey);
  const [groqKey, setGroqKey] = useState(settings.groqKey);
  const [groqModel, setGroqModel] = useState(settings.groqModel);
  const [micLang, setMicLang] = useState(settings.micLang);
  const [smsLang, setSmsLang] = useState<SmsLangSetting>(settings.smsLang);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    setWisprKey(settings.wisprKey);
    setSarvamKey(settings.sarvamKey);
    setGeminiKey(settings.geminiKey);
    setGroqKey(settings.groqKey);
    setGroqModel(settings.groqModel);
    setMicLang(settings.micLang);
    setSmsLang(settings.smsLang);
    setReveal(false);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, settings, onClose]);

  if (!open) return null;
  const server = serverInfo();
  const usingGemini = geminiKey.trim() !== '' || !!server?.ai.gemini;
  const usingGroq = !usingGemini && (groqKey.trim() !== '' || !!server?.ai.groq);
  const usingAi = usingGemini || usingGroq;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="max-h-[92dvh] w-full max-w-lg animate-slideUp overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ wisprKey: wisprKey.trim(), sarvamKey: sarvamKey.trim(), geminiKey: geminiKey.trim(), groqKey: groqKey.trim(), groqModel: groqModel.trim() || DEFAULT_GROQ_MODEL, micLang, smsLang });
          onClose();
        }}
      >
        <header className="sticky top-0 flex items-center justify-between bg-ink px-4 py-2 text-white">
          <h2 id="settings-title" className="text-lg font-bold">
            Settings
          </h2>
          <button type="button" onClick={onClose} className="inline-flex h-12 w-12 items-center justify-center rounded-lg hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close settings</span>
          </button>
        </header>

        <div className="space-y-5 p-4">
          {canEditKeys && (<>
          <div>
            <label htmlFor="sarvam-key" className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <KeyRound size={16} aria-hidden />
              Sarvam AI speech key <span className="font-normal text-slate-500">(recommended)</span>
            </label>
            <input
              id="sarvam-key"
              type={reveal ? 'text' : 'password'}
              value={sarvamKey}
              onChange={(e) => setSarvamKey(e.target.value)}
              placeholder={server?.ai.sarvam ? 'Using the school server’s key' : 'From dashboard.sarvam.ai → API keys'}
              autoComplete="off"
              spellCheck={false}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 px-3 font-mono text-sm focus:border-ink"
            />
            <p className="mt-1 text-xs text-slate-500">
              The mic sends audio to Sarvam AI, which writes Hindi, Telugu and Hinglish in Roman script. If Sarvam fails, the same
              recording goes to Groq Whisper (when a Groq key is set). Stored only in this browser.
            </p>
          </div>

          <div>
            <label htmlFor="gemini-key" className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <KeyRound size={16} aria-hidden />
              Google Gemini key <span className="font-normal text-slate-500">(AI brain)</span>
            </label>
            <input
              id="gemini-key"
              type={reveal ? 'text' : 'password'}
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder={server?.ai.gemini ? 'Using the school server’s key' : 'From aistudio.google.com → Get API key'}
              autoComplete="off"
              spellCheck={false}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 px-3 font-mono text-sm focus:border-ink"
            />
            <p className="mt-1 text-xs text-slate-500">
              Gemini turns what the teacher said into register changes. Only the words spoken and tab/column names are sent; phone
              numbers and marks are not. Stored only in this browser.
            </p>
          </div>

          <div>
            <label htmlFor="wispr-key" className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <KeyRound size={16} aria-hidden />
              Wispr Flow API key <span className="font-normal text-slate-500">(experimental)</span>
            </label>
            <input
              id="wispr-key"
              type={reveal ? 'text' : 'password'}
              value={wisprKey}
              onChange={(e) => setWisprKey(e.target.value)}
              placeholder="From platform.wisprflow.ai → API Keys"
              autoComplete="off"
              spellCheck={false}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 px-3 font-mono text-sm focus:border-ink"
            />
            <p className="mt-1 text-xs text-slate-500">
              {wisprKey.trim()
                ? 'The mic records and sends audio to the Wispr Flow API (WebSocket, REST fallback).'
                : 'Empty = mock mode: the mic uses the browser\'s speech recognition until a Wispr key is added.'}{' '}
              Stored only in this browser. Experimental: the message format has not yet been checked against Wispr&rsquo;s
              current API documentation; if it fails, the mic switches to the next voice option automatically.
            </p>
          </div>

          <div
            className={`flex items-start gap-3 rounded-lg border-2 p-3 ${
              usingAi ? 'border-indigo-300 bg-ink-soft/50' : 'border-confirm bg-confirm-soft/60'
            }`}
          >
            {usingAi ? <Sparkles size={20} className="mt-0.5 shrink-0 text-ink" aria-hidden /> : <Cpu size={20} className="mt-0.5 shrink-0 text-confirm-dark" aria-hidden />}
            <div className="text-sm">
              <p className="font-bold text-slate-900">{usingGemini ? 'AI brain: Google Gemini' : usingGroq ? 'AI brain: Groq' : 'On-device mode (no key needed)'}</p>
              <p className="text-slate-700">
                {usingAi
                  ? `Commands are understood by ${usingGemini ? 'Gemini' : 'Groq'}. If it is unreachable or answers off-schema, the on-device parser takes over automatically.`
                  : 'Typed commands are understood on this phone, with no key and no internet. If an online speech service is set above, audio you speak is still sent to that service.'}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="groq-key" className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <KeyRound size={16} aria-hidden />
              Groq API key <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="groq-key"
                type={reveal ? 'text' : 'password'}
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
                placeholder={server?.ai.groq ? "Using the school server’s key" : "gsk_…"}
                autoComplete="off"
                spellCheck={false}
                className="h-12 min-w-0 flex-1 rounded-lg border-2 border-slate-300 px-3 font-mono text-sm focus:border-ink"
              />
              <button type="button" className="btn-ghost" onClick={() => setReveal((r) => !r)} aria-pressed={reveal}>
                {reveal ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                <span className="sr-only">{reveal ? 'Hide key' : 'Show key'}</span>
              </button>
            </div>
            <p className="mt-1 flex items-start gap-1.5 text-xs text-slate-500">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
              Stored only in this browser's localStorage and sent only to api.groq.com. What is sent: the words
              you spoke or typed (including any names, marks or phone numbers you said), the tab/column names, and,
              for a follow-up, the change waiting to be confirmed. Leave blank to keep commands on this phone.
            </p>
          </div>

          <div>
            <label htmlFor="groq-model" className="text-sm font-bold text-slate-800">
              Groq model
            </label>
            <input
              id="groq-model"
              type="text"
              value={groqModel}
              onChange={(e) => setGroqModel(e.target.value)}
              placeholder={DEFAULT_GROQ_MODEL}
              spellCheck={false}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 px-3 font-mono text-sm focus:border-ink"
            />
          </div>
          </>)}

          <div>
            <label htmlFor="mic-lang" className="text-sm font-bold text-slate-800">
              Microphone language
            </label>
            <select
              id="mic-lang"
              value={micLang}
              onChange={(e) => setMicLang(e.target.value)}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-sm focus:border-ink"
            >
              {MIC_LANGS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Only for the built-in mic button. With Wispr Flow, set Wispr to type in English / Roman script - the local parser reads
              Roman script; Hindi or Telugu script needs Groq mode.
            </p>
          </div>

          <div>
            <label htmlFor="sms-lang" className="text-sm font-bold text-slate-800">
              Parent SMS language
            </label>
            <select
              id="sms-lang"
              value={smsLang}
              onChange={(e) => setSmsLang(e.target.value as SmsLangSetting)}
              className="mt-1 h-12 w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-sm focus:border-ink"
            >
              {SMS_LANGS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <footer className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 p-4 sm:flex-row sm:justify-end">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Save settings
          </button>
        </footer>
      </form>
    </div>
  );
}
