// One map of measured areas alongside a quarterly break-even forecast.
import { useMemo, useState } from 'react';
import { Button, IconClose } from '@kit';

import type { AreaResult, MapResult } from '@engine-types';
import type { MapView } from '@contract';
import {
  NO_AREA_ID, basisWord, featureTaxHours, fmtH, fmtX, inProductOrder, periodPhrase,
  toKitArea, unplannedHours,
} from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { previousPeriod } from '../shell/periods';
import { ReceiptsSheet } from '../area/ReceiptsSheet';
import type { ReceiptsRequest } from '../area/ReceiptsSheet';
import { JobNotice, useJob } from './job';
import { MapStateScreen } from './MapStates';
import { NoLeak } from './NoLeak';
import { Bathymetry } from './Bathymetry';
import { quarterBudget, recoveryFrom, RecoveryDial } from '../cases/Quarter';
import './map.css';

export function MapScreen() {
  const s = useShell();
  const map = useCall('getMap', { dataset: s.dataset, period: s.period });
  const prev = useMemo(() => previousPeriod(s.period, s.now), [s.period, s.now]);
  const before = useCall('getMap', map.status === 'ok' ? { dataset: s.dataset, period: prev.key } : null, [map.status]);
  const job = useJob(s.dataset === 'site' ? (map.data?.job ?? s.overview.datasets.site.job) : undefined, () => {
    map.reload(true);
    s.refreshOverview();
  });

  if (s.dataset === 'site' && !s.overview.datasets.site.configured) return <MapStateScreen kind="not-configured" />;
  if (map.status === 'loading') return <MapStateScreen kind="loading" />;
  if (map.status === 'error') {
    const code = map.error.code;
    if (code === 'NOT_CONFIGURED') return <MapStateScreen kind="not-configured" />;
    if (code === 'NOT_SYNCED') return <MapStateScreen kind="first-sync" job={job.job} />;
    if (code === 'FORBIDDEN') return <MapStateScreen kind="forbidden" message={map.error.message} />;
    return <MapStateScreen kind="failed" message={map.error.message} onRetry={() => map.reload()} />;
  }
  // a synced scope where nothing leaks (or nothing can be measured) gets the honest account, not a flat section
  if (map.data.totals.leak < 1) return <NoLeak map={map.data} />;

  const previous = before.status === 'ok' ? before.data : before.status === 'error' ? null : undefined;
  return <MapView map={map.data} previous={previous} previousLabel={prev.label} jobNotice={<JobNotice map={map.data} job={job} />} />;
}

function MapView({ map, previous, previousLabel, jobNotice }: { map: MapView; previous: MapResult | null | undefined; previousLabel: string; jobNotice: React.ReactNode }) {
  const s = useShell();
  const sample = map.dataset === 'sample';
  // "No area" stands in the section only when its issues cost hours; then it is shown like any area, never hidden
  const ordered = useMemo(
    () => inProductOrder(map.areas.filter((a) => a.area.id !== NO_AREA_ID || a.leak.hours > 0).map((a) => ({ ...a, id: a.area.id, name: a.area.name })), sample),
    [map, sample],
  );
  const kit = useMemo(
    () =>
      ordered.map((a) => {
        const p = previous === undefined || previous === null ? null : (previous.areas.find((x) => x.area.id === a.area.id)?.leak.hours ?? 0);
        return toKitArea(a, p);
      }),
    [ordered, previous],
  );
  const worst = useMemo(() => [...map.areas].filter((a) => a.area.id !== NO_AREA_ID).sort((x, y) => y.leak.hours - x.leak.hours)[0] ?? ordered[0], [map, ordered]);
  const [compare, setCompare] = useState(false);
  const closeComparison = ()=>{
    setCompare(false);
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.ut-rank')?.focus({preventScroll:true}));
  };
  const [rank, setRank] = useState<'hours'|'change'>('hours');
  const [selected, setSelected] = useState<string | undefined>(s.query.get('area') ?? undefined);

  const [receipts, setReceipts] = useState<ReceiptsRequest | null>(null);


  const sel = map.areas.find(a=>a.area.id===selected) ?? worst;
  const chosen = kit.find(a=>a.id===sel?.area.id);
  const [recovery,setRecovery] = useState(recoveryFrom(s.query.get('recovery')));
  if(!sel || !chosen) return <NoLeak map={map}/>;
  const previousHours=chosen.previousLostHours;
  const categories = [
    {name:'Fixes',hours:unplannedHours(sel),kinds:['bug','incident','reopened'] as const,note:'Bugs, incidents and reopened work'},
    {name:'Feature gap',hours:featureTaxHours(sel),kinds:['feature'] as const,note:sel.featureTax.status==='clear' ? fmtX(sel.featureTax.multiplier!)+' typical feature effort' : 'No clear excess above the median'}
  ];
  const sorted=[...kit].sort((a,b)=> rank==='change' ?
    b.lostHours-(b.previousLostHours??b.lostHours) - (a.lostHours-(a.previousLostHours??a.lostHours)) : b.lostHours-a.lostHours);
  const largest=Math.max(.1,...kit.map(a=>a.lostHours));
  const difference=previousHours==null?null:chosen.lostHours-previousHours;
  return <main className="ut-page ut-map" aria-labelledby="ut-map-statement">
    <div className="ut-gutter">{jobNotice}</div>
    <section className="ut-desk">
      <Budget key={sel.area.id} area={sel} recovery={recovery} setRecovery={setRecovery} count={chosen.issues.length}/>
      <div className="ut-survey" hidden={compare}>
        <Bathymetry areas={kit} selected={sel.area.id} onPick={setSelected} onCompare={()=>setCompare(true)}/>
      </div>
      {compare && <section className="ut-ranking" aria-label="Compare areas" onKeyDown={e=>{if(e.key==='Escape') closeComparison()}}>
        <div className="ut-overview__title">
          <h2>Compare areas</h2>
          <button type="button" className="ut-iconbtn" aria-label="Back to map" autoFocus onClick={closeComparison}><IconClose/></button>
        </div>
        <div className="ut-rank-controls">
          <div role="group" aria-label="Rank by">
            <button aria-pressed={rank==='hours'} onClick={()=>setRank('hours')}>Most rework</button>
            <button aria-pressed={rank==='change'} disabled={previous==null} onClick={()=>setRank('change')}>Biggest increase</button>
          </div>
      <button className="ut-reset" onClick={()=>setReceipts({title:'All product areas',hours:map.totals.leak,area:{...chosen,id:'all',name:'All areas',lostHours:map.totals.leak,issues:kit.flatMap(a=>a.issues.map(i=>({...i,status:a.name+'. '+i.status}))).sort((a,b)=>b.hours-a.hours),byKind:kit.reduce((a,b)=>({bug:a.bug+b.byKind.bug,incident:a.incident+b.byKind.incident,reopened:a.reopened+b.byKind.reopened,feature:a.feature+b.byKind.feature}),{bug:0,incident:0,reopened:0,feature:0})},kinds:['bug','incident','reopened','feature']})}>See all {fmtH(map.totals.leak)} h</button></div>
      <div className="ut-lineup ut-label"><span>Area</span><span>Fixes + est. gap</span><span>Total</span><span>vs {previousLabel}</span></div>
      <div className="ut-ranklist">
      {sorted.map(a=>{
        const change=a.previousLostHours==null?null:a.lostHours-a.previousLostHours;
        const max=largest;
        return <button className="ut-lineup" key={a.id} aria-pressed={a.id===sel.area.id}
          onClick={()=>{ setSelected(a.id);if(window.matchMedia("(max-width:850px)").matches) closeComparison(); }}>
          <span>{a.name}</span>
          <span className="ut-compare__bar"><i style={{width:(a.lostHours-a.byKind.feature)*100/max+'%'}}/><i style={{width:a.byKind.feature*100/max+'%'}}/></span>
          <span>{fmtH(a.lostHours)} h</span>
          <span data-delta={change==null?0:Math.sign(change)}>{change==null?'Unavailable':(change>0?'+':'')+fmtH(change)+' h'}</span>
        </button>;
      })}
      </div>
      </section>}
    </section>
    <div className="ut-gutter ut-sources">
      <details>
        <summary>How {chosen.name} hours add up</summary>
        <div className="ut-overview">
          <div className="ut-overview__title">
            <h2>{sel.area.name}</h2>
            <Button variant="secondary" onClick={()=>s.navigate(PATHS.area(sel.area.id) + '?recovery=' + recovery)}>Inspect {chosen.issues.length} {chosen.issues.length===1?'issue':'issues'}</Button>
          </div>
          <div className="ut-equation">
            {categories.map(c=><button key={c.name} disabled={!c.hours} onClick={()=>setReceipts({area:chosen,title:c.name+' in '+sel.area.name,kinds:[...c.kinds],hours:c.hours,note:c.note})}>
              <span>{c.name}</span><strong>{fmtH(c.hours)} <small>h</small></strong>
              <small>{c.note}</small>
            </button>)}
            <button disabled={!chosen.lostHours} onClick={()=>setReceipts({area:chosen,title:sel.area.name+' '+periodPhrase(map.period),kinds:['bug','incident','reopened','feature'],hours:chosen.lostHours,note:basisWord(sel.leak)})}>
              <span>Combined</span><strong>{fmtH(chosen.lostHours)} <small>h</small></strong>
              <small>{difference===null?'No prior data':difference===0?'Unchanged':fmtH(Math.abs(difference))+' h '+(difference>0?'more':'less')+' than before'}</small>
            </button>
          </div>
          <div className="ut-small" style={{marginTop:16}}>{basisWord(sel.leak) || 'No excess hours in this period'}. Feature gaps are estimates against the median elsewhere.</div>
        </div>
      </details>
    </div>
    {receipts && <ReceiptsSheet req={receipts} onClose={()=>setReceipts(null)} />}
  </main>;
}

function Budget({area,recovery,setRecovery,count}:{area: AreaResult; count:number; recovery:number; setRecovery:(n:number)=>void}) {
  const s=useShell();
  const id=area.area.id;
  const plan=useCall('previewCase',id===NO_AREA_ID?null:{dataset:s.dataset,period:s.period,areaId:id});
  const p=plan.data;
  if(!p?.paybackWeeks || !p.stories.length) return <aside className="ut-budget">
    <h1 id="ut-map-statement">{area.area.name}</h1>
    {id===NO_AREA_ID?<p>Group issues by component, epic or label to compare them.</p>:
      plan.status==='loading'?<p role="status">Comparing the other areas…</p>:
        plan.status==='error'?<p>{plan.error.message}</p>:
          <><h3 className="ut-heading">No clear case for a fix</h3>
          <p>{p?.paybackWeeks?'No repeat fixes to turn into a rework plan.':'The comparison with other areas shows no measurable saving at the current workload.'}</p>
          </>}
    <Button variant="secondary" onClick={()=>s.navigate(PATHS.area(id)+'?recovery='+recovery)}>Review the evidence</Button>
  </aside>;
  const {budget,gap}=quarterBudget({plan:p,recovery});
  const potential=p.savingsPerWeek.mid;
  const cost=p.costHours;
  const weekly=potential*recovery/100;
  const cross=cost/weekly;

  return <aside className="ut-budget">
    <h1 id="ut-map-statement">Will fixing {area.area.name} pay off?</h1>
    <div className="ut-budget__result" data-short={gap<0} aria-live="polite" aria-atomic="true">
      <strong>{fmtH(Math.abs(gap))} <small>h</small></strong>
      <span>{gap<0?'short':gap===0?'break-even':'ahead'}</span>
    </div>
    <p className="ut-budget__math">{fmtH(budget)} h back in 13 weeks <span>−</span> {fmtH(cost)} h to fix</p>
    <div className="ut-forecast">
      <RecoveryDial plan={p} recovery={recovery} setRecovery={setRecovery} id="recovery" />
      <details className="ut-how">
        <summary>Break-even in {cross<.1?'<0.1':fmtH(cross)} weeks</summary>
        <p>Matching the typical rework share elsewhere could save {fmtH(potential)} h/week. At {recovery}% you’d save about {fmtH(weekly)} h/week.</p>

      </details>
    </div>
    <div className="ut-budget__actions">
      <Button variant="primary" onClick={()=>s.navigate(PATHS.buildCase(id)+'?recovery='+recovery)}>Build the case</Button>
      <button className="ut-inspect" onClick={()=>s.navigate(PATHS.area(id)+'?recovery='+recovery)}>Inspect {count} {count===1?'issue':'issues'}</button>
    </div>
  </aside>;
}
