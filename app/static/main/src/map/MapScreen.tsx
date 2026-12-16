// One map of measured areas alongside a quarterly break-even forecast.
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@kit';
import type { Area } from '@kit';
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
import { quarterBudget } from '../cases/Quarter';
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
  const [selected, setSelected] = useState<string | undefined>(worst?.area.id);
  useEffect(() => setSelected(worst?.area.id), [worst?.area.id]);
  const [receipts, setReceipts] = useState<ReceiptsRequest | null>(null);


  const sel = map.areas.find(a=>a.area.id===selected) ?? worst;
  const chosen = kit.find(a=>a.id===sel?.area.id);
  const [recovery,setRecovery] = useState(50);
  if(!sel || !chosen) return <NoLeak map={map}/>;
  const previousHours=chosen.previousLostHours;
  const categories = [
    {name:'Fixes',hours:unplannedHours(sel),kinds:['bug','incident','reopened'] as const,note:'Bugs, incidents and reopened work'},
    {name:'Feature gap',hours:featureTaxHours(sel),kinds:['feature'] as const,note:sel.featureTax.status==='clear' ? fmtX(sel.featureTax.multiplier!)+' typical feature effort' : 'No clear excess above the median'}
  ];
  const sorted=[...kit].sort((a,b)=>b.lostHours-a.lostHours);
  const difference=previousHours==null?null:chosen.lostHours-previousHours;
  return <main className="ut-page ut-map" aria-labelledby="ut-map-statement">
    <div className="ut-gutter">{jobNotice}</div>
    <section className="ut-desk ut-gutter">
      <div className="ut-survey">
        <Bathymetry areas={kit} selected={sel.area.id} onPick={setSelected}/>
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
      </div>
      <Budget key={sel.area.id} area={sel} recovery={recovery} setRecovery={setRecovery}/>
    </section>
    <section className="ut-gutter ut-compare">
      <div className="ut-overview__title"><h2>Compare areas</h2>
      <button className="ut-reset" onClick={()=>setReceipts({title:'All product areas',hours:map.totals.leak,area:{...chosen,id:'all',name:'All areas',lostHours:map.totals.leak,issues:kit.flatMap(a=>a.issues.map(i=>({...i,status:a.name+'. '+i.status}))).sort((a,b)=>b.hours-a.hours),byKind:kit.reduce((a,b)=>({bug:a.bug+b.byKind.bug,incident:a.incident+b.byKind.incident,reopened:a.reopened+b.byKind.reopened,feature:a.feature+b.byKind.feature}),{bug:0,incident:0,reopened:0,feature:0})},kinds:['bug','incident','reopened','feature']})}>See all {fmtH(map.totals.leak)} h</button></div>
      <div className="ut-lineup ut-label"><span>Area</span><span>Fixes and estimated gap</span><span>Total</span><span>Change vs {previousLabel}</span></div>
      {sorted.map(a=>{
        const change=a.previousLostHours==null?null:a.lostHours-a.previousLostHours;
        const max=sorted[0]!.lostHours || 1;
        return <button className="ut-lineup" key={a.id} aria-pressed={a.id===sel.area.id}
          onClick={()=>{ setSelected(a.id);window.scrollTo({top:0}); }}>
          <span>{a.name}</span>
          <span className="ut-compare__bar"><i style={{width:(a.lostHours-a.byKind.feature)*100/max+'%'}}/><i style={{width:a.byKind.feature*100/max+'%'}}/></span>
          <span>{fmtH(a.lostHours)} h</span>
          <span>{change==null?'Unavailable':(change>0?'+':'')+fmtH(change)+' h'}</span>
        </button>;
      })}
    </section>
    {receipts && <ReceiptsSheet req={receipts} onClose={()=>setReceipts(null)} />}
  </main>;
}

function Budget({area,recovery,setRecovery}:{area: AreaResult; recovery:number; setRecovery:(n:number)=>void}) {
  const s=useShell();
  const id=area.area.id;
  const plan=useCall('previewCase',id===NO_AREA_ID?null:{dataset:s.dataset,period:s.period,areaId:id});
  const p=plan.data;
  if(!p?.paybackWeeks || !p.stories.length) return <aside className="ut-budget">
    <h2 className="ut-title">{area.area.name}</h2>
    {id===NO_AREA_ID?<p>Group issues by component, epic or label to compare them.</p>:
      plan.status==='loading'?<p role="status">Comparing the other areas…</p>:
        plan.status==='error'?<p>{plan.error.message}</p>:
          <><h3 className="ut-heading">No clear case for a fix</h3>
          <p>{p?.paybackWeeks?'No repeat fixes to turn into a rework plan.':'The comparison with other areas shows no measurable saving at the current workload.'}</p>
          <p className="ut-small">Choose another area or check which issues contributed to this one.</p></>}
    <Button variant="secondary" onClick={()=>s.navigate(PATHS.area(id))}>Review the evidence</Button>
  </aside>;
  const {budget,gap}=quarterBudget({plan:p,recovery});
  const potential=p.savingsPerWeek.mid;
  const cost=p.costHours;
  const weekly=potential*recovery/100;
  const cross=cost/weekly;
  const height=Math.max(potential*13,cost*1.15,1);
  const y=(v:number)=>150-v/height*122;
  const x=12+Math.min(1,cross/13)*336;
  const color=gap>=0?'var(--better)':'var(--worse)';
  return <aside className="ut-budget">
    <h2 className="ut-title">Will a fix pay off?</h2>
    <div className="ut-budget__label">13 weeks after reworking {area.area.name}</div>
    <div className="ut-budget__result" style={{color}} aria-live="polite">
      <strong>{fmtH(Math.abs(gap))} <small>h</small></strong>
      <span>{gap<0?'short':gap===0?'break-even':'ahead'}</span>
    </div>
    <div className="ut-budget__math">{fmtH(budget)} h back <span>−</span> {fmtH(cost)} h to fix</div>
    <svg className="ut-return" viewBox="0 0 360 180" role="img" aria-label={'Cost is recovered in '+fmtH(cross)+' weeks at this rate'}>
      <path d="M12 16 V150 H348" fill="none" stroke="var(--rule-strong)"/>
      <path d={`M12 150 L348 ${y(potential*13)}`} stroke="var(--text-3)" strokeWidth="1.4" strokeDasharray="3 5"/>
      {recovery<78 && cost<potential*13*.8 && <text x="348" y={y(potential*13)-9} textAnchor="end">Full gap · {fmtH(potential*13)} h</text>}
      <path d={`M12 150 L348 ${y(budget)} V150 Z`} fill="var(--sea-2)" fillOpacity=".6"/>
      <path d={`M12 ${y(cost)} H348`} stroke="var(--flare)" strokeDasharray="5 4" strokeWidth="2"/>
      <path d={`M12 150 L348 ${y(budget)}`} stroke="var(--sea-6)" strokeWidth="3"/>
      <circle cx="348" cy={y(budget)} r="5" fill="var(--sea-6)"/>
      {cross<=13 && <><path d={`M${x} ${y(cost)} V150`} stroke="var(--text-3)" strokeDasharray="2 3"/><circle cx={x} cy={y(cost)} r="5.5" fill="var(--flare)" stroke="var(--inset)" strokeWidth="2"/></>}
      <text x="18" y={y(cost)-9} fill="var(--flare)">Fix · {fmtH(cost)} h</text>
      <text x="348" y={gap<0&&y(budget)-y(cost)<18&&y(budget)<125?y(budget)+17:y(budget)-10} textAnchor="end" fill="var(--sea-6)">Back · {fmtH(budget)} h</text>
      <text x="12" y="173">Week 0</text><text x="348" y="173" textAnchor="end">Week 13</text>
    </svg>
    <div className="ut-forecast">
      <label htmlFor="recovery">Potential time recovered <b>{recovery}%</b></label>
      <input id="recovery" type="range" min="1" max="100" value={recovery} aria-valuetext={recovery+'%'} onChange={e=>setRecovery(Number(e.target.value))}/>
      <p>At this rate, the fix would break even in <b>{fmtH(cross)} weeks.</b></p>
      <p className="ut-small">Matching the typical area could free {fmtH(potential)} h/week. This scenario assumes {fmtH(weekly)} h/week.</p>
    </div>
    <Button variant="primary" wide onClick={()=>s.navigate(PATHS.buildCase(id)+'?recovery='+recovery)}>Build the case</Button>
    <p className="ut-small">Preview {p.stories.length} {p.stories.length===1?'story':'stories'} and edit the estimates before writing to Jira.</p>
  </aside>;
}
