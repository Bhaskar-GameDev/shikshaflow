import { csvSafe } from '../lib/xlsxIO';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download, History, Search, ShieldCheck, X } from 'lucide-react';
import { api, serverMode } from '../lib/schoolServer';
import { ACTION_GROUP, ACTION_LABEL, useAuditLog, type AuditEvent } from '../lib/audit';

type Group = 'all' | 'absent' | 'attendance' | 'records' | 'messages' | 'reading' | 'access' | 'admin';

const GROUPS: { id: Group; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'absent', label: 'Marked absent' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'records', label: 'Records' },
  { id: 'messages', label: 'Messages' },
  { id: 'reading', label: 'Reading' },
  { id: 'access', label: 'Logins & staff' },
  { id: 'admin', label: 'Admin' },
];

const isAbsentLine = (text: string, attendance?: boolean): boolean => !!attendance && /→\s*(absent|a)\s*$/i.test(text);

function touchesAttendance(e: AuditEvent): boolean {
  return ACTION_GROUP[e.action] === 'attendance' || e.details.some((d) => d.attendance);
}

/** Who did what, when: every save, edit, message, login and admin change. */
export function ActivityLog({
  open,
  onClose,
  visibleClasses,
  me,
  isHeadteacher,
  initialQuery = '',
}: {
  open: boolean;
  onClose: () => void;
  /** Classes the viewer may see; a teacher sees only their own classes' activity (and their own logins). */
  visibleClasses: string[];
  me: string;
  isHeadteacher: boolean;
  initialQuery?: string;
}) {
  const all = useAuditLog();
  const [query, setQuery] = useState(initialQuery);
  const [group, setGroup] = useState<Group>('all');
  const [cls, setCls] = useState('all');
  const [person, setPerson] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setGroup('all');
      setOpenId(null);
    }
  }, [open, initialQuery]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const scoped = useMemo(
    () =>
      isHeadteacher
        ? all
        : all.filter((e) =>
            e.classLabel
              ? e.classLabel.split(', ').some((c) => visibleClasses.includes(c))
              : e.actor === me && ACTION_GROUP[e.action] === 'access',
          ),
    [all, isHeadteacher, visibleClasses, me],
  );
  const people = useMemo(() => [...new Set(scoped.map((e) => e.actor))].sort(), [scoped]);
  const classes = useMemo(() => [...new Set(scoped.flatMap((e) => (e.classLabel ? e.classLabel.split(', ') : [])))].sort(), [scoped]);

  const q = query.trim().toLowerCase();
  const matchesQuery = (text: string): boolean => !q || text.toLowerCase().includes(q);
  const shown = scoped.filter((e) => {
    if (cls !== 'all' && !e.classLabel.split(', ').includes(cls)) return false;
    if (person !== 'all' && e.actor !== person) return false;
    if (group === 'absent' && !e.details.some((d) => isAbsentLine(d.text, d.attendance))) return false;
    if (group === 'attendance' && !touchesAttendance(e)) return false;
    if (group !== 'all' && group !== 'absent' && group !== 'attendance' && ACTION_GROUP[e.action] !== group) return false;
    return matchesQuery(e.summary) || matchesQuery(e.actor) || e.details.some((d) => matchesQuery(d.text));
  });

  /** When searching or filtering for absences, show just the matching lines so "who marked Ravi absent" reads at a glance. */
  const focusLines = (e: AuditEvent) =>
    e.details.filter((d) => (group === 'absent' ? isAbsentLine(d.text, d.attendance) : true) && (q ? d.text.toLowerCase().includes(q) : group === 'absent'));

  const exportCsv = (): void => {
    // csvSafe: a summary or name starting with = + - @ must not run as a formula in Excel (SF-31).
    const esc = (v: string): string => `"${String(csvSafe(v)).replace(/"/g, '""')}"`;
    const rows = [['Date', 'Time', 'Who', 'Role', 'Class', 'Action', 'Summary', 'Detail']];
    for (const e of shown) {
      const lines = e.details.length > 0 ? e.details.map((d) => d.text) : [''];
      for (const line of lines) rows.push([e.at.slice(0, 10), e.at.slice(11), e.actor, e.role, e.classLabel, ACTION_LABEL[e.action], e.summary, line]);
    }
    const blob = new Blob([`﻿${rows.map((r) => r.map(esc).join(',')).join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ShikshaFlow_activity_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!open) return null;

  let lastDay = '';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Activity log"
        className="flex max-h-[94dvh] w-full max-w-2xl animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-2 bg-ink px-4 py-2 text-white">
          <History size={20} aria-hidden />
          <h2 className="flex-1 text-lg font-bold">Activity log</h2>
          {isHeadteacher && (
            <button type="button" onClick={exportCsv} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25">
              <Download size={16} aria-hidden />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}
          <button type="button" onClick={onClose} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="shrink-0 space-y-2 border-b border-slate-200 p-3">
          {isHeadteacher && serverMode() && <ServerLogCheck />}
          <label className="relative block">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search a student, e.g. Ravi"
              className="h-11 w-full rounded-lg border-2 border-slate-300 pl-9 pr-3 text-sm focus:border-ink"
            />
          </label>
          <div className="flex gap-2">
            <select value={cls} onChange={(e) => setCls(e.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border-2 border-slate-300 bg-white px-2 text-sm" aria-label="Class">
              <option value="all">All classes</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  Class {c}
                </option>
              ))}
            </select>
            <select value={person} onChange={(e) => setPerson(e.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border-2 border-slate-300 bg-white px-2 text-sm" aria-label="Person">
              <option value="all">Everyone</option>
              {people.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="scrollbar-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {GROUPS.filter((g) => isHeadteacher || g.id !== 'admin').map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroup(g.id)}
                aria-pressed={group === g.id}
                className={`chip shrink-0 ${group === g.id ? 'border-ink bg-ink text-white' : 'border-slate-300 bg-white text-slate-600'}`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">No activity matches.</p>
          ) : (
            <ul>
              {shown.slice(0, 400).map((e) => {
                const day = e.at.slice(0, 10);
                const header = day !== lastDay;
                lastDay = day;
                const focus = focusLines(e);
                const expanded = openId === e.id;
                return (
                  <li key={e.id}>
                    {header && <p className="sticky top-0 z-10 bg-slate-100 px-4 py-1 text-xs font-bold text-slate-600">{day}</p>}
                    <div className="border-b border-slate-100 px-4 py-2.5">
                      <button type="button" onClick={() => setOpenId(expanded ? null : e.id)} className="flex w-full items-start gap-3 text-left" aria-expanded={expanded}>
                        <span className="w-12 shrink-0 pt-0.5 font-mono text-xs text-slate-500">{e.at.slice(11, 16)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-slate-800">{e.summary}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                            <span className="font-bold text-ink">{e.actor}</span>
                            {e.role && <span>· {e.role}</span>}
                            {e.classLabel && <span className="rounded bg-ink-soft px-1.5 font-semibold text-ink">{e.classLabel}</span>}
                            <span className="rounded bg-slate-100 px-1.5">{ACTION_LABEL[e.action]}</span>
                          </span>
                          {!expanded && focus.length > 0 && (
                            <span className="mt-1 block space-y-0.5">
                              {focus.slice(0, 4).map((d, i) => (
                                <span key={i} className={`block text-xs ${isAbsentLine(d.text, d.attendance) ? 'font-semibold text-red-800' : 'text-slate-700'}`}>
                                  {d.text}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                        {e.details.length > 0 && <ChevronDown size={16} className={`mt-1 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />}
                      </button>
                      {expanded && (
                        <ul className="ml-[3.75rem] mt-2 space-y-0.5 border-l-2 border-slate-200 pl-3">
                          {e.details.map((d, i) => (
                            <li key={i} className={`text-xs ${isAbsentLine(d.text, d.attendance) ? 'font-semibold text-red-800' : 'text-slate-700'}`}>
                              {d.text}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * School server mode: the server keeps its own copy of the log, hash-chained so that editing or
 * deleting any stored entry is detectable. The headteacher can check it from here.
 */
function ServerLogCheck() {
  const [result, setResult] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const check = async (): Promise<void> => {
    setResult('Checking…');
    try {
      const r = await api<{ ok: boolean; count: number; brokenAt?: number; reason?: string }>('audit/verify');
      setBad(!r.ok);
      setResult(r.ok ? `School server log intact: ${r.count} entries, none changed or removed.` : `School server log was changed at entry ${r.brokenAt}: ${r.reason}.`);
    } catch (e) {
      setBad(true);
      setResult(e instanceof Error ? e.message : 'Could not reach the school server.');
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" onClick={() => void check()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border-2 border-slate-300 px-2.5 font-semibold text-slate-700 hover:bg-slate-50">
        <ShieldCheck size={14} aria-hidden />
        Check school server log
      </button>
      {result && <span className={bad ? 'font-semibold text-danger' : 'text-confirm-dark'} role="status">{result}</span>}
    </div>
  );
}
