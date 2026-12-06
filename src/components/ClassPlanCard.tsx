import { Layers } from 'lucide-react';
import type { Plan, PlanFix, StagedState } from '../agent';
import { AmbiguityBlock, StatTiles, WarningBlock } from './DiffCard';

/** Multi-grade: the same command's changes for another class, confirmed together with the main card. */
export function ClassPlanCard({ label, staged, plan, onFix }: { label: string; staged: StagedState; plan: Plan; onFix: (fix: PlanFix) => void }) {
  const attention = plan.warnings.filter((w) => w.tone !== 'info');
  return (
    <section className="card animate-slideUp overflow-hidden border-2 border-ink/60" aria-label={`Class ${label} changes`}>
      <header className="flex items-center gap-2 bg-ink-soft px-4 py-2 text-ink">
        <Layers size={16} aria-hidden />
        <h3 className="text-sm font-bold">Also Class {label}</h3>
        <span className="ml-auto text-xs font-semibold">saved with Confirm</span>
      </header>
      <div className="space-y-3 p-4">
        <blockquote className="border-l-4 border-ink-soft pl-3 text-sm italic text-slate-600">“{staged.transcript}”</blockquote>
        <StatTiles plan={plan} />
        {plan.ambiguities.map((a) => (
          <AmbiguityBlock key={a.key} item={a} onFix={onFix} />
        ))}
        {/* Same warning blocks as the main card, so a "yes" or fix needed here can be given here. */}
        {attention.map((w) => (
          <WarningBlock key={w.id} warning={w} onFix={onFix} />
        ))}
      </div>
    </section>
  );
}
