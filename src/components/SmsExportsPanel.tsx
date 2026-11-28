import { Check, CloudOff, CloudUpload, Copy, Download, FileSpreadsheet, MessageSquareText, RotateCcw, Send, Trash2, Undo2 } from 'lucide-react';
import { shortTime } from '../lib/dates';
import type { ShikshaStore } from '../store/useShikshaStore';
import { LANG_LABEL, SMS_TAB, type SmsItem } from '../types';

function smsHref(item: SmsItem): string {
  const digits = item.phone.replace(/[^\d+]/g, '');
  const number = digits.startsWith('+') ? digits : digits.length === 10 ? `+91${digits}` : digits;
  return `sms:${number}?body=${encodeURIComponent(item.text)}`;
}

function SmsCard({ item, store }: { item: SmsItem; store: ShikshaStore }) {
  const sent = item.status === 'Sent';
  return (
    <li className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-800">
          {item.studentName}
          <span className="ml-2 font-mono text-xs font-medium text-slate-500">
            Roll {item.roll || '-'} · {item.phone}
          </span>
        </p>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${sent ? 'bg-confirm-soft text-confirm-dark' : 'bg-warn-soft text-warn-dark'}`}
        >
          {item.status}
        </span>
      </div>
      <p lang={item.lang} className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-sm leading-relaxed text-slate-800">
        {item.text}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        {LANG_LABEL[item.lang]} · {shortTime(item.createdAt)}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={smsHref(item)} onClick={() => store.markSmsSent(item.id)} className="btn-primary">
          <Send size={16} aria-hidden />
          {sent ? 'Open again' : 'Open in SMS app'}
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
        {!sent && (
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
export function SmsExportsPanel({ store, onRequestReset }: { store: ShikshaStore; onRequestReset: () => void }) {
  const { smsQueue, workbook, syncLog, online, pendingSync } = store;
  return (
    <div className="space-y-3 p-3 sm:p-4">
      <section className="card p-4" aria-label="SMS queue">
        <h2 className="flex items-center gap-2 text-base font-bold text-ink">
          <MessageSquareText size={18} aria-hidden />
          SMS Queue · {smsQueue.length}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          ShikshaFlow drafts parent messages; it does not send them itself. “Open in SMS app” hands the text to this phone's
          messaging app, where you press send.
        </p>
        {smsQueue.length === 0 ? (
          <p className="mt-3 rounded-lg border-2 border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
            No messages yet. Say “… ke parents ko SMS bhejo” with an update.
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
          <h2 className="text-base font-bold text-ink">Commit &amp; sync log</h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
              pendingSync > 0 ? 'bg-warn-soft text-warn-dark' : 'bg-confirm-soft text-confirm-dark'
            }`}
          >
            {online ? <CloudUpload size={14} aria-hidden /> : <CloudOff size={14} aria-hidden />}
            {pendingSync > 0 ? `Pending Sync (${pendingSync})` : 'All synced'}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Offline commits are saved on this device and queued. Sync is simulated in this build - connect your school's
          endpoint where the queue is flushed.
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
                  <span className={r.synced ? 'font-semibold text-confirm-dark' : 'font-semibold text-warn-dark'}>
                    {r.synced ? 'Synced' : 'Queued'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between" aria-label="Reset">
        <p className="text-sm text-slate-600">Clear the current register, SMS queue, undo stack and sync log on this device.</p>
        <button type="button" className="btn-danger-outline shrink-0" onClick={onRequestReset}>
          <RotateCcw size={18} aria-hidden />
          Clear Register
        </button>
      </section>
    </div>
  );
}
