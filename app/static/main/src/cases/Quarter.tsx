import { useEffect, useRef, useState } from 'react';
import { Button } from '@kit';
import type { CasePlan } from '@engine-types';
import { fmtH, r1 } from '../api/adapter';
import { money, pct } from './words';

export function recoveryFrom(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 50;
}

interface Scenario {
  plan: CasePlan;
  recovery: number;
}

// Work from the rounded weekly savings shown in the proposal, so a reader can reproduce the math.
export function quarterBudget({ plan, recovery }: Scenario) {
  const budget = r1(plan.savingsPerWeek.mid * 13 * recovery / 100);
  const gap = r1(budget - plan.costHours);
  const balance = gap > 0 ? `${fmtH(gap)} h ahead` : gap < 0 ? `${fmtH(-gap)} h short` : 'Break-even';
  const threshold = Math.ceil(plan.costHours * 10 / 13) / 10;
  return { budget, gap, balance, threshold };
}

export function Quarter({ plan, recovery, setRecovery, invalid }: Scenario & { setRecovery: (n: number) => void; invalid: boolean }) {
  const { budget, gap, balance, threshold } = quarterBudget({ plan, recovery });
  if (invalid || !plan.costHours) return <p className="ut-heading" role="status">Check the story estimates to see the forecast</p>;
  const cost = plan.costHours;
  const weekly = plan.savingsPerWeek.mid * recovery / 100;
  const crossing = cost / weekly;
  const x = Math.min(100, crossing * 100 / 13);
  const scale = Math.max(cost, budget);
  const y0 = 88 - 70 * cost / scale;
  const y1 = 88 - 70 * budget / scale;
  const positive = gap >= 0;
  return (
    <>
      <div className="uc-quarter__lead" aria-live="polite" aria-atomic="true">
        <div>
          <p className="uc-kicker">Projected balance · week 13</p>
          <p className="uc-quarter__balance" data-short={!positive || undefined}>{balance}</p>
        </div>
        <p className="uc-quarter__formula"><b>{fmtH(budget)} h</b> back<br />− {fmtH(cost)} h cost</p>
      </div>
      <figure className="uc-curve" aria-label={`Cumulative recovery over 13 weeks. Break-even after approximately ${fmtH(crossing)} weeks.`}>
        <div className="uc-curve__track">
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
            <polygon points={`0,88 100,${y1} 100,88`} fill="var(--sea-4)" fillOpacity=".28" />
            <path d={`M0 88L100 ${y1}`} stroke="var(--sea-6)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
            <path d={`M0 ${y0}H100`} stroke="var(--flare)" strokeDasharray="5 4" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="uc-curve__cost" style={{ top: y0 + '%' }}>Cost · {fmtH(cost)} h</span>
          {positive && <span className="uc-curve__cross" style={{ top: y0 + '%', left: x + '%', height: (88 - y0) + '%' }} />}
          <span className="uc-curve__end" style={{ top: y1 + '%' }}>{fmtH(budget)} h</span>
          {[0, 3, 6, 9, 13].map((i) => <span key={i} data-start={i === 0 || undefined} className="uc-curve__tick" style={{ left: (100 * i / 13) + '%' }}>{i === 0 ? 'Start' : 'W' + i}</span>)}
        </div>
        <figcaption className="ut-body">
          <strong>{positive ? 'Break-even' : 'Beyond the quarter'} · {crossing < 0.1 ? '<0.1' : fmtH(crossing)} weeks</strong>
          <span>At least {fmtH(threshold)} h/week needed for 13 weeks</span>
        </figcaption>
      </figure>
      <label className="uc-quarter__range ut-label">
        <span>Share of potential savings recovered</span>
        <span className="ut-fig-m">{recovery}%</span>
        <input type="range" min="1" max="100" step="1" value={recovery} aria-valuetext={recovery + '%'} aria-label="Share of potential savings recovered" onChange={(e) => setRecovery(Number(e.target.value))} />
      </label>
      <p className="ut-small uc-payback__why">
        Matching the median would cut the share of time lost from {pct(plan.currentShare)} to {pct(plan.targetShare)} and free {fmtH(plan.savingsPerWeek.mid)} h a week. The epic uses that full target. The slider changes this proposal only.
      </p>
      <p className="ut-body uc-quarter__limit">
        {gap < 0 ? <>Trim <b>{fmtH(-gap)} h</b> from the plan to stay within the </> : <>At {recovery}% recovery, the fix fits the </>}
        <b>{fmtH(budget)} h</b> budget for 13 weeks.
      </p>
    </>
  );
}

interface Proposal extends Scenario {
  source: string;
  areaName: string;
  rate?: number;
  currency: string;
}

export function proposalText(props: Proposal): string {
  const { plan, areaName, recovery, source, rate, currency } = props;
  const q = quarterBudget(props);
  const cost = fmtH(plan.costHours) + ' h' + (rate ? ` (${money(plan.costHours, rate, currency)} at ${rate} ${currency}/h)` : '');
  const stories = plan.stories.map((s) => {
    const issues = [...s.receipts].sort((a, b) => b.contribution - a.contribution);
    const evidence = issues.slice(0, 3).map((r) => `${r.issueKey} (${fmtH(r.contribution)} h${r.hoursSource === 'estimate' ? ' estimated' : ''})`).join(', ');
    return `• ${s.title} (${fmtH(s.costHours)} h). ${evidence}${issues.length > 3 ? ' and ' + (issues.length - 3) + ' more' : ''}`;
  });
  return [
    `Proposal to rework ${areaName} · ${source}`,
    `Fixes and slower features accounted for ${pct(plan.currentShare)} of hours. Matching the median in other areas (${pct(plan.targetShare)}) could free ${fmtH(plan.savingsPerWeek.mid)} h per week.`,
    `We estimate ${cost} of work. At ${recovery}% of that potential saving, the 13-week budget is ${fmtH(q.budget)} h. ${q.balance} after the cost of the fix.`,
    ...stories,
    `Compare the first ${plan.afterWindowWeeks} full weeks after completion with the baseline. To cover the estimate within 13 weeks, aim for at least ${fmtH(q.threshold)} h back per week.`,
  ].join('\n\n');
}

export function CopyCase({ disabled, primary, ...props }: Proposal & { disabled: boolean; primary?: boolean }) {
  const [result, setResult] = useState<'copied' | 'manual' | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = proposalText(props);
  useEffect(() => setResult(null), [text, disabled]);
  useEffect(() => {
    if (result === 'manual') {
      field.current?.focus();
      field.current?.select();
    }
    if (result !== 'copied') return;
    const t = setTimeout(() => setResult(null), 3000);
    return () => clearTimeout(t);
  }, [result]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('manual');
      field.current?.select();
    }
  };
  return (
    <>
      {result === 'manual' && (
        <label className="ut-label uc-copy__fallback">
          Select and copy this proposal
          <textarea ref={field} readOnly value={text} rows={4} />
        </label>
      )}
      <Button variant={primary ? "primary" : "secondary"} onClick={copy} disabled={disabled}>
        <span aria-live="polite">{result === 'copied' ? 'Proposal copied' : 'Copy proposal'}</span>
      </Button>
    </>
  );
}
