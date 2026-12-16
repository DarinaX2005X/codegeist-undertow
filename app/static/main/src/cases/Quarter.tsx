import { useEffect, useRef, useState } from 'react';
import { Button } from '@kit';
import { fmtH, r1 } from '../api/adapter';
import { money, pct } from './words';

import { minimumRecovery, quarterBudget } from './forecast';
import type { Scenario } from './forecast';
export { quarterBudget, recoveryFrom } from './forecast';

export function RecoveryDial({ plan, recovery, setRecovery, id }: Scenario & { setRecovery: (n:number)=>void; id:string }) {
  const required = minimumRecovery(plan);
  const atLimit = recovery === (required ?? 100);
  const target = atLimit ? 50 : required ?? 100;
  return <>
    <label htmlFor={id}>Expected recovery <b>{recovery}%</b></label>
    <div className={id==='uc-recovery'?'ut-depth-range uc-quarter__range':'ut-depth-range'}>
      <input id={id} type="range" min={1} max={100} value={recovery} aria-valuetext={recovery+'%'} aria-label="Expected recovery"
        style={{backgroundSize:(recovery-1)/99*100+'% 6px'}} onChange={e=>setRecovery(Number(e.target.value))}/>
      {required!=null && <i style={{left:'calc(11px + (100% - 22px) * '+(required-1)/99+')'}} aria-hidden/>}
    </div>
    <div className="ut-minimum">
      <span>{required==null?'Over 13 weeks even at 100%':required+'% to break even in 13 weeks'}</span>
      {target!==recovery && <button type="button" onClick={()=>setRecovery(target)}>
        {atLimit?'Reset to 50%':required==null?'Test 100%':'Try '+required+'%'}
      </button>}
    </div>
  </>;
}

export function Quarter({ plan, recovery, setRecovery, invalid }: Scenario & { setRecovery: (n: number) => void; invalid: boolean }) {
  const [week, setWeek] = useState<number|null>(null);
  const { budget, gap, balance, threshold } = quarterBudget({ plan, recovery });
  if (invalid || !plan.costHours) return <p className="ut-heading" role="status">Check the story estimates to see the forecast</p>;
  const cost = plan.costHours;
  const weekly = plan.savingsPerWeek.mid * recovery / 100;
  const crossing = weekly>0 ? cost / weekly : Infinity;
  const x = Math.min(100, crossing * 100 / 13);
  const scale = Math.max(cost, budget);
  const y0 = 88 - 70 * cost / scale;
  const y1 = 88 - 70 * budget / scale;
  const positive = gap >= 0;
  const probe = week===null ? null : r1(weekly*week);
  const detail = probe===null ? '' : 'Week '+week+'   /   '+fmtH(probe)+' h back   /   '+(probe===cost?'Break-even':fmtH(Math.abs(probe-cost))+' h '+(probe>cost?'ahead':'short'));
  return (
    <>
      <div className="uc-quarter__lead" aria-live="polite" aria-atomic="true">
        <div>
          <p className="ut-heading">13-week forecast</p>
          <p className="uc-quarter__balance" data-short={!positive || undefined}>{balance}</p>
        </div>
        <p className="uc-quarter__formula"><b>{fmtH(budget)} h</b> back<br />− {fmtH(cost)} h cost</p>
      </div>
      <figure className="uc-curve" aria-label={`Cumulative recovery over 13 weeks. Break-even after approximately ${fmtH(crossing)} weeks.`}>
        <div className="uc-curve__track" role="slider" tabIndex={0} aria-label="Inspect forecast by week" aria-valuemin={0} aria-valuemax={13} aria-valuenow={week??13} aria-valuetext={detail||balance+' by week 13'}
          onPointerMove={e=>{const r=e.currentTarget.getBoundingClientRect(); setWeek(Math.max(0,Math.min(13,Math.round((e.clientX-r.left)*13/r.width))))}}
          onPointerLeave={()=>setWeek(null)} onBlur={()=>setWeek(null)}
          onFocus={()=>setWeek(w=>w??13)}
          onKeyDown={e=>{
            const move:Record<string,number>={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:-13,End:13};
            if(Object.prototype.hasOwnProperty.call(move,e.key)) { e.preventDefault(); setWeek(w=>Math.max(0,Math.min(13,(w??13)+move[e.key]!))); }
          }}>
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
            {Array.from({length:13},(_,j)=>{
              const left=j*100/13;
              const right=(j+1)*100/13-.48;
              const y=(x:number)=>88-(88-y1)*x/100;
              return <polygon key={j} points={`${left},88 ${left},${y(left)} ${right},${y(right)} ${right},88`} fill={j<Math.floor(crossing)?'var(--sea-3)':'var(--sea-5)'} opacity={week!=null&&j>=week?.17:.58}/>;
            })}
            <path d={`M0 88L100 ${y1}`} stroke="var(--sea-6)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
            <path d={`M0 ${y0}H100`} stroke="var(--flare)" strokeDasharray="5 4" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          </svg>
          {week!=null && <span className="uc-probe" style={{left:(week*100/13)+'%'}}><i style={{top:88-(88-y1)*week/13+'%'}}/></span>}
          <span className="uc-curve__cost" style={{ top: y0 + '%' }}>Cost {fmtH(cost)} h</span>
          {positive && <span className="uc-curve__cross" style={{ top: y0 + '%', left: x + '%', height: (88 - y0) + '%' }} />}
          <span className="uc-curve__end" style={{ top: y1 + '%' }}>{fmtH(budget)} h</span>
          {[0, 3, 6, 9, 13].map((i) => <span key={i} data-start={i === 0 || undefined} className="uc-curve__tick" style={{ left: (100 * i / 13) + '%' }}>{i === 0 ? 'Start' : 'W' + i}</span>)}
        </div>
        <figcaption className="ut-body">
          {week!=null ? <strong className="uc-probe-value">{detail}</strong> : <>
          <strong>Break-even in {crossing < 0.1 ? '<0.1' : fmtH(crossing)} weeks</strong>
          {gap<0 && <span>Cut {fmtH(-gap)} h to break even by week 13</span>}
          </>}
        </figcaption>
      </figure>
      <div className="ut-forecast">
        <RecoveryDial id="uc-recovery" plan={plan} recovery={recovery} setRecovery={setRecovery} />
      </div>
      <details className="uc-more">
        <summary>How we estimate savings</summary>
        <p>Cutting rework from {pct(plan.currentShare)} to the median of {pct(plan.targetShare)} could save {fmtH(plan.savingsPerWeek.mid)} h/week. Break-even takes at least {fmtH(threshold)} h/week over 13 weeks.</p>
        <p>The Jira epic uses the full target. Your proposal uses {recovery}% of that target.</p>
      </details>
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
