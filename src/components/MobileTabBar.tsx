import { MessageSquareText, Mic, Table2 } from 'lucide-react';

export type MobileTab = 'voice' | 'sheet' | 'sms';

interface MobileTabBarProps {
  active: MobileTab;
  onChange: (tab: MobileTab) => void;
  pendingDiff: boolean;
  queuedSms: number;
}

/** Bottom navigation for phones: Voice Hub, Live Sheet, SMS / Exports. */
export function MobileTabBar({ active, onChange, pendingDiff, queuedSms }: MobileTabBarProps) {
  const tabs: { id: MobileTab; label: string; icon: typeof Mic; badge: string | null }[] = [
    { id: 'voice', label: 'Voice Hub', icon: Mic, badge: pendingDiff ? '!' : null },
    { id: 'sheet', label: 'Live Sheet', icon: Table2, badge: null },
    { id: 'sms', label: 'SMS / Exports', icon: MessageSquareText, badge: queuedSms > 0 ? String(queuedSms) : null },
  ];
  return (
    <nav className="pb-safe shrink-0 border-t border-slate-200 bg-white lg:hidden" aria-label="Sections">
      <div className="grid grid-cols-3">
        {tabs.map(({ id, label, icon: Icon, badge }) => {
          const selected = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={selected ? 'page' : undefined}
              className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-bold ${
                selected ? 'text-ink' : 'text-slate-500'
              }`}
            >
              {selected && <span className="absolute inset-x-6 top-0 h-1 rounded-b bg-ink" aria-hidden />}
              <span className="relative">
                <Icon size={22} aria-hidden />
                {badge && (
                  <span className="absolute -right-3 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-warn px-1 text-[11px] font-bold text-white">
                    {badge}
                  </span>
                )}
              </span>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
