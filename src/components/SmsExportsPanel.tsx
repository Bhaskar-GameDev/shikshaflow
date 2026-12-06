import { serverMode } from '../lib/schoolServer';
import { useState } from 'react';
import { Check, CloudOff, CloudUpload, Copy, Download, FileSpreadsheet, MessageSquareText, Plus, RotateCcw, Send, Trash2, Undo2, X } from 'lucide-react';
import { shortTime } from '../lib/dates';
import { detectSmsPlatform, smsLink } from '../lib/smsLink';
import { sanitizePhoneInput, validatePhone, validateStudentName } from '../lib/validation';
import type { ShikshaStore } from '../store/useShikshaStore';
import { LANG_LABEL, SMS_TAB, type Lang, type SmsItem } from '../types';

/**
 * One sms: link sends one body to every recipient, so bulk send is only offered when every
 * queued message is identical. Otherwise each parent would receive other children's names and details.
 */
function canBulkSend(items: SmsItem[]): boolean {
  return items.length > 0 && items.every((i) => i.text === items[0].text);
}

const STATUS_PILL: Record<SmsItem['status'], { text: string; cls: string }> = {
  Queued: { text: 'Draft - not sent', cls: 'bg-warn-soft text-warn-dark' },
  Opened: { text: 'Opened - not confirmed', cls: 'bg-ink-soft text-ink' },
  Sent: { text: 'Sent', cls: 'bg-confirm-soft text-confirm-dark' },
};

function SmsCard({ item, store }: { item: SmsItem; store: ShikshaStore }) {
  const sent = item.status === 'Sent';
  const opened = item.status === 'Opened';
  const pill = STATUS_PILL[item.status] ?? STATUS_PILL.Queued;
  return (
    <li className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-800">
          {item.studentName}
          <span className="ml-2 font-mono text-xs font-medium text-slate-500">
            Roll {item.roll || '-'} · {item.phone}
          </span>
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${pill.cls}`}>{pill.text}</span>
      </div>
      <p lang={item.lang} className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-sm leading-relaxed text-slate-800">
        {item.text}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        {LANG_LABEL[item.lang]} · {shortTime(item.createdAt)}
      </p>
      {opened && (
        // The app cannot see what happened inside the SMS app, so it asks instead of assuming "sent" (SF-40).
        <div role="group" aria-label={`Did you send the message to ${item.studentName}'s parent?`} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border-2 border-indigo-200 bg-ink-soft/40 p-2">
          <p className="min-w-0 flex-1 text-sm font-bold text-ink">Did you send it?</p>
          <button type="button" className="btn-confirm" onClick={() => store.markSmsSent(item.id)}>
            <Check size={16} aria-hidden />
            Yes, sent
          </button>
          <button type="button" className="btn-ghost" onClick={() => store.markSmsNotSent(item.id)}>
            Not yet
          </button>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={smsLink([item.phone], item.text, detectSmsPlatform())} onClick={() => store.markSmsOpened(item.id)} className={opened || sent ? 'btn-ghost' : 'btn-primary'}>
          <Send size={16} aria-hidden />
          {sent || opened ? 'Open again' : 'Open in SMS app'}
        </a>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(item.text)
              .then(() => store.showToast('SMS text copied.', 'info'))
              .catch(() => store.showToast('Copy is blocked in this browser.', 'warn'));
          }}
        >
          <Copy size={16} aria-hidden />
          Copy
        </button>
        {item.status === 'Queued' && (
          <button type="button" className="btn-ghost" onClick={() => store.markSmsSent(item.id)}>
            <Check size={16} aria-hidden />
            Mark sent
          </button>
        )}
        <button type="button" className="btn-ghost text-danger" onClick={() => store.deleteSms(item.id)}>
          <Trash2 size={16} aria-hidden />
          <span className="sr-only">Delete SMS for {item.studentName}</span>
        </button>
      </div>
    </li>
  );
}

/** SMS queue, portal exports, and the commit / sync history. */
/** `onRequestReset` is null for teachers: only a headteacher may clear the register. */
export function SmsExportsPanel({ store, onRequestReset }: { store: ShikshaStore; onRequestReset: (() => void) | null }) {
  const { smsQueue, workbook, syncLog, online, pendingSync } = store;
  const onServer = serverMode();
  const [composing, setComposing] = useState(false);
  const [studentName, setStudentName] = useState('');
  const [roll, setRoll] = useState('');
  const [phone, setPhone] = useState('');
  const [lang, setLang] = useState<Lang>('en');
  const [text, setText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const students = (workbook.sheets.find((s) => s.name === 'Attendance')?.rows ?? [])
    .map((r) => ({
      roll: String(r.Roll_No ?? ''),
      name: String(r.Student_Name ?? '').trim(),
      phone: String(r.Parent_Phone ?? '').trim(),
    }))
    .filter((s) => s.name);

  const handleSelectStudent = (name: string) => {
    setStudentName(name);
    const match = students.find((s) => s.name === name);
    if (match) {
      setRoll(match.roll);
      setPhone(sanitizePhoneInput(match.phone));
    }
    setFormError(null);
  };

  const handleComposeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nameErr = validateStudentName(studentName);
    if (nameErr) { setFormError(nameErr); return; }
    const phoneErr = validatePhone(phone, true);
    if (phoneErr) { setFormError(phoneErr); return; }
    if (!text.trim()) { setFormError('Message text is required.'); return; }

    store.addManualSms({
      studentName: studentName.trim(),
      roll: roll.trim() || '-',
      phone: phone.trim(),
      lang,
      text: text.trim(),
    });
    setStudentName('');
    setRoll('');
    setPhone('');
    setText('');
    setFormError(null);
    setComposing(false);
  };

  const queuedItems = smsQueue.filter((m) => m.status === 'Queued');
  const openedCount = smsQueue.filter((m) => m.status === 'Opened').length;

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <section className="card p-4" aria-label="SMS queue">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink">
            <MessageSquareText size={18} aria-hidden />
            SMS Queue · {smsQueue.length}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {canBulkSend(queuedItems) && (
              <a
                href={smsLink(queuedItems.map((i) => i.phone), queuedItems[0]?.text ?? '', detectSmsPlatform())}
                onClick={() => store.markSmsOpened()}
                className="btn-confirm px-3.5 text-xs"
                title="Open the SMS app with one message addressed to every parent in the queue"
              >
                <Send size={15} aria-hidden />
                Open all {queuedItems.length} drafts in SMS app
              </a>
            )}
            <button
              type="button"
              onClick={() => { setComposing((c) => !c); setFormError(null); }}
              className="btn-ghost px-3 text-xs"
            >
              {composing ? <X size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
              {composing ? 'Cancel' : 'Compose SMS'}
            </button>
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          ShikshaFlow drafts parent messages; it does not send them itself. “Open in SMS app” hands the text to this phone's
          messaging app, where you press send. When you come back, tell ShikshaFlow whether you sent it.
        </p>

        {openedCount > 1 && (
          <div role="group" aria-label="Did you send the opened messages?" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-indigo-200 bg-ink-soft/40 p-3">
            <p className="w-full text-sm font-bold text-ink sm:w-auto sm:min-w-0 sm:flex-1">
              {openedCount} messages were opened in the SMS app. Did you send them all?
              <span className="block text-xs font-medium text-slate-700">If only some went, answer on each message below.</span>
            </p>
            <button type="button" className="btn-confirm" onClick={() => store.markSmsSent()}>
              <Check size={16} aria-hidden />
              Yes, all sent
            </button>
            <button type="button" className="btn-ghost" onClick={() => store.markSmsNotSent()}>
              Not yet
            </button>
          </div>
        )}

        {composing && (
          <form onSubmit={handleComposeSubmit} className="mt-3 space-y-2.5 rounded-xl border-2 border-indigo-200 bg-ink-soft/30 p-3">
            {students.length > 0 && (
              <div>
                <label htmlFor="sms-student-pick" className="label">Pick student (optional)</label>
                <select
                  id="sms-student-pick"
                  value={students.some((s) => s.name === studentName) ? studentName : ''}
                  onChange={(e) => handleSelectStudent(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2.5 text-sm focus:border-ink"
                >
                  <option value="">— Select student or enter below —</option>
                  {students.map((s) => (
                    <option key={`${s.roll}-${s.name}`} value={s.name}>
                      {s.roll ? `${s.roll} · ` : ''}{s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="sms-name" className="label">Student name *</label>
                <input
                  id="sms-name"
                  type="text"
                  maxLength={60}
                  value={studentName}
                  onChange={(e) => { setStudentName(e.target.value); setFormError(null); }}
                  placeholder="Student name"
                  className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2.5 text-sm focus:border-ink"
                />
              </div>
              <div>
                <label htmlFor="sms-phone" className="label">Parent phone (10 digits) *</label>
                <input
                  id="sms-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => { setPhone(sanitizePhoneInput(e.target.value)); setFormError(null); }}
                  placeholder="9876543210"
                  className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2.5 text-sm focus:border-ink"
                />
              </div>
            </div>
            <div>
              <label htmlFor="sms-lang-pick" className="label">Language</label>
              <select
                id="sms-lang-pick"
                value={lang}
                onChange={(e) => setLang(e.target.value as Lang)}
                className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2.5 text-sm focus:border-ink"
              >
                <option value="en">{LANG_LABEL.en}</option>
                <option value="hi">{LANG_LABEL.hi}</option>
                <option value="te">{LANG_LABEL.te}</option>
              </select>
            </div>
            <div>
              <label htmlFor="sms-body" className="label">Message *</label>
              <textarea
                id="sms-body"
                rows={2}
                maxLength={320}
                value={text}
                onChange={(e) => { setText(e.target.value); setFormError(null); }}
                placeholder="Type message for parent…"
                className="mt-1 w-full rounded-lg border-2 border-slate-300 bg-white p-2.5 text-sm focus:border-ink"
              />
            </div>
            {formError && <p className="text-xs font-semibold text-danger">{formError}</p>}
            <button type="submit" className="btn-primary w-full">
              <Plus size={16} aria-hidden /> Queue SMS
            </button>
          </form>
        )}

        {smsQueue.length === 0 ? (
          <p className="mt-3 rounded-lg border-2 border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
            No messages yet. Tap “Compose SMS” above or say “… ke parents ko SMS bhejo”.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {smsQueue.map((item) => (
              <SmsCard key={item.id} item={item} store={store} />
            ))}
          </ul>
        )}
      </section>

      <section className="card p-4" aria-label="Exports">
        <h2 className="flex items-center gap-2 text-base font-bold text-ink">
          <FileSpreadsheet size={18} aria-hidden />
          Portal-ready exports
        </h2>
        <p className="mt-1 truncate text-xs text-slate-500">Workbook: {workbook.fileName}</p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" className="btn-primary sm:col-span-2" onClick={store.exportXlsx}>
            <Download size={18} aria-hidden />
            Export full workbook (.xlsx)
          </button>
          {workbook.sheets.map((s) => (
            <button key={s.name} type="button" className="btn-ghost justify-start" onClick={() => store.exportCsv(s.name)}>
              <Download size={16} aria-hidden />
              <span className="truncate">{s.name}.csv</span>
            </button>
          ))}
          {smsQueue.length > 0 && (
            <button type="button" className="btn-ghost justify-start" onClick={() => store.exportCsv(SMS_TAB)}>
              <Download size={16} aria-hidden />
              SMS_Queue.csv
            </button>
          )}
        </div>
        {!store.storageOk && (
          <p className="mt-3 rounded-lg bg-warn-soft p-2 text-xs font-semibold text-amber-900">
            This browser is not letting ShikshaFlow save locally. Export the workbook before closing the page.
          </p>
        )}
      </section>

      <section className="card p-4" aria-label="Commit and sync history">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">{onServer ? 'Saved changes' : 'Saved changes on this phone'}</h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
              onServer && pendingSync > 0 ? 'bg-warn-soft text-warn-dark' : 'bg-confirm-soft text-confirm-dark'
            }`}
          >
            {onServer && online ? <CloudUpload size={14} aria-hidden /> : <CloudOff size={14} aria-hidden />}
            {onServer ? (pendingSync > 0 ? `${pendingSync} waiting for the server` : 'All on the school server') : 'Saved on this phone'}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {onServer
            ? 'A change is marked "On school server" only after the school server accepted it. Changes made offline wait on this phone and are uploaded when the connection returns.'
            : 'This school has no server set up, so everything stays on this phone. Download a backup regularly (Excel, with attendance history).'}
        </p>
        {syncLog.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No commits yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {syncLog.slice(0, 12).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  {r.kind === 'undo' ? (
                    <Undo2 size={15} className="shrink-0 text-danger" aria-hidden />
                  ) : (
                    <Check size={15} className="shrink-0 text-confirm" aria-hidden />
                  )}
                  <span className="truncate text-slate-800">{r.summary}</span>
                </span>
                <span className="shrink-0 text-xs text-slate-500">
                  {shortTime(r.at)} ·{' '}
                  <span className={r.synced ? 'font-semibold text-confirm-dark' : onServer ? 'font-semibold text-warn-dark' : 'font-semibold text-slate-600'}>
                    {r.synced ? 'On school server' : onServer ? 'Waiting to upload' : 'On this phone'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {onRequestReset && (
        <section className="card flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between" aria-label="Reset">
          <p className="text-sm text-slate-600">Clear the current register, SMS queue, undo stack and sync log on this device.</p>
          <button type="button" className="btn-danger-outline shrink-0" onClick={onRequestReset}>
            <RotateCcw size={18} aria-hidden />
            Clear Register
          </button>
        </section>
      )}
    </div>
  );
}
