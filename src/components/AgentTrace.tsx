import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import type { TraceStep } from '../agent';

/** Shows what the agent actually did for the last command, step by step. */
export function AgentTrace({ steps }: { steps: TraceStep[] }) {
  if (steps.length === 0) return null;
  return (
    <section className="card p-3" aria-label="Agent pipeline trace">
      <h3 className="label mb-2">Agent pipeline</h3>
      <ol className="space-y-1.5">
        {steps.map((step, i) => (
          <li key={`${step.id}-${i}`} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 shrink-0" aria-hidden>
              {step.status === 'ok' ? (
                <CircleCheck size={16} className="text-confirm" />
              ) : step.status === 'warn' ? (
                <CircleAlert size={16} className="text-warn" />
              ) : (
                <CircleX size={16} className="text-danger" />
              )}
            </span>
            <span className="min-w-0">
              <span className="font-semibold text-slate-800">
                {i + 1}. {step.label}
              </span>
              <span className="text-slate-600"> — {step.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
