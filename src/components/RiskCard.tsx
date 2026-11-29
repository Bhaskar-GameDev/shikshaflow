import { useState } from 'react';
import { MessageCircle, Phone, TriangleAlert, UserRound } from 'lucide-react';
import type { ShikshaStore } from '../store/useShikshaStore';
import { contactLinks, useClassInsights } from './StudentProfile';

/** "Needs attention": the students the teacher should follow up on today, most urgent first. */
export function RiskCard({ store, onOpenProfile }: { store: ShikshaStore; onOpenProfile: (name: string) => void }) {
  const { risks, students } = useClassInsights(store);
  const [expanded, setExpanded] = useState(false);
  if (risks.length === 0) return null;
  const shown = expanded ? risks : risks.slice(0, 3);

  return (
    <section className="card overflow-hidden border-2 border-warn" aria-label="Students who need attention">
      <header className="flex items-center gap-2 bg-warn-soft px-4 py-2 text-amber-900">
        <TriangleAlert size={16} aria-hidden />
        <h3 className="text-sm font-bold">Needs attention · {risks.length}</h3>
      </header>
      <ul className="divide-y divide-slate-100">
        {shown.map((r) => {
          const s = students.find((x) => x.name === r.name);
          const first = r.name.split(' ')[0];
          const links = s
            ? contactLinks(s.phone, `Namaste, this is ${first}'s class teacher (Class ${store.workbook.classLabel}). ${first} has been absent - is everything okay? Please call me.`)
            : null;
          return (
            <li key={r.name} className="flex items-center gap-2 px-3 py-2.5">
              <button type="button" onClick={() => onOpenProfile(r.name)} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-slate-800">{r.name}</span>
                <span className="block truncate text-xs text-amber-800">{r.reasons.join(' · ')}</span>
              </button>
              {links && (
                <>
                  <a href={links.tel} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50" title={`Call ${first}'s parent`}>
                    <Phone size={16} aria-hidden />
                    <span className="sr-only">Call parent</span>
                  </a>
                  <a
                    href={links.whatsapp}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-confirm text-white hover:bg-confirm-dark"
                    title={`WhatsApp ${first}'s parent`}
                  >
                    <MessageCircle size={16} aria-hidden />
                    <span className="sr-only">WhatsApp parent</span>
                  </a>
                </>
              )}
              <button type="button" onClick={() => onOpenProfile(r.name)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50">
                <UserRound size={16} aria-hidden />
                <span className="sr-only">Open profile</span>
              </button>
            </li>
          );
        })}
      </ul>
      {risks.length > 3 && (
        <button type="button" onClick={() => setExpanded((e) => !e)} className="w-full border-t border-slate-100 py-2 text-xs font-bold text-ink hover:bg-slate-50">
          {expanded ? 'Show fewer' : `Show all ${risks.length}`}
        </button>
      )}
    </section>
  );
}
