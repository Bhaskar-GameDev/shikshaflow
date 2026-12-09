import { useEffect, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { Cpu, Sparkles, X } from 'lucide-react';
import { serverInfo } from '../lib/schoolServer';
import { LANG_LABEL, type Settings, type SmsLangSetting } from '../types';

interface SettingsModalProps {
  open: boolean;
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

export function SettingsModal({ open, settings, onSave, onClose }: SettingsModalProps) {
  const [micLang, setMicLang] = useState(settings.micLang);
  const [smsLang, setSmsLang] = useState<SmsLangSetting>(settings.smsLang);

  useEffect(() => {
    if (!open) return undefined;
    setMicLang(settings.micLang);
    setSmsLang(settings.smsLang);
    return undefined;
  }, [open, settings]);
  const dialogRef = useModalFocus<HTMLFormElement>(open, onClose);

  if (!open) return null;
  const server = serverInfo();
  const usingGemini = !!server?.ai.gemini;
  const usingGroq = !usingGemini && !!server?.ai.groq;
  const usingAi = usingGemini || usingGroq;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="max-h-[92dvh] w-full max-w-lg animate-slideUp overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ micLang, smsLang });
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
          <div
            className={`flex items-start gap-3 rounded-lg border-2 p-3 ${
              usingAi ? 'border-indigo-300 bg-ink-soft/50' : 'border-confirm bg-confirm-soft/60'
            }`}
          >
            {usingAi ? <Sparkles size={20} className="mt-0.5 shrink-0 text-ink" aria-hidden /> : <Cpu size={20} className="mt-0.5 shrink-0 text-confirm-dark" aria-hidden />}
            <div className="text-sm">
              <p className="font-bold text-slate-900">{usingGemini ? 'AI brain: Google Gemini' : usingGroq ? 'AI brain: Groq' : 'On-device mode'}</p>
              <p className="text-slate-700">
                {usingAi
                  ? `Commands are understood by ${usingGemini ? 'Gemini' : 'Groq'} through the school server. If it is unreachable or answers off-schema, the on-device parser takes over automatically.`
                  : 'Typed commands are understood on this phone, with no internet needed. AI and speech keys are managed on the school server, not on this device.'}
              </p>
            </div>
          </div>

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
              Only for the built-in mic button. Sarvam always writes Roman script, which the on-device parser reads. Without
              Sarvam, English (India) works best for Hinglish / Tenglish.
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
