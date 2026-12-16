import { useId, useMemo, useState } from 'react';
import { Button, IconBug, IconFeature, IconIncident, IconReopen, IssueKey } from '@kit';
import type { Area, LossKind } from '@kit';
import { fmtH } from '../api/adapter';
import { useShell } from '../shell/context';

const kinds = [
  { kind: 'bug', name: 'Bugs', short: 'Bugs', Icon: IconBug },
  { kind: 'incident', name: 'Incidents', short: 'Incidents', Icon: IconIncident },
  { kind: 'reopened', name: 'Reopened work', short: 'Reopened', Icon: IconReopen },
  { kind: 'feature', name: 'Feature delays', short: 'Delays', Icon: IconFeature },
] as const;

const width = 200;
const height = 240;
const samples = 80;

// The sides are interpolated. Every depth reading is at the centre and uses the same linear hour scale.
// Use a slight asymmetry for the shelves, with zero displacement at both ends and at the sounding.
function floor(x: number, i: number, layer: number) {
  const p = x * 2 - 1;
  const shoulder = Math.sin(11 * p + 8 * i + layer / 7) * .09 + Math.sin(22 * p + 5 * i) * .03;
  const u = p + (1 - p * p) * p * (shoulder + .17 * Math.sin(i + 3 * p + layer / 15));
  const t = Math.max(0, 1 - Math.abs(u));
  return t * t * (3 - 2 * t);
}

function section(depth: number, i: number, layer = 0) {
  const ease = Math.exp(-layer / 26);
  const points = [];
  for (let j = 0; j <= samples; j++) {
    const x = j / samples;
    const y = depth * ease * floor(x, i, layer) + layer * 9;
    points.push(`${(i + x) * width} ${y.toFixed(2)}`);
  }
  return 'M' + points.join('L');
}

function axis(max: number) {
  const magnitude = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = Math.max(.1, [1, 2, ...(magnitude >= 1 ? [2.5] : []), 5, 10].map(v => magnitude * v).find(v => v >= max / 4) ?? 1);
  const count = Math.ceil(max / step);
  return { limit: step * count, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) };
}

interface SurveyProps {
  area: Area;
  onOpen: (kind: LossKind, name: string, key?: string) => void;
}

export function AreaTrench({ area, onOpen }: SurveyProps) {
  const s = useShell();
  const id = 'ut-cross-' + useId().replace(/:/g, '');
  const { limit, ticks } = axis(Math.max(...Object.values(area.byKind), .1));
  const sections = useMemo(() => kinds.map(({ kind, ...label }, i) => {
    const hours = area.byKind[kind];
    const depth = height * hours / limit;
    const issues = area.issues.filter(row => row.kind === kind);
    const outline = section(depth, i);
    const terrain = Array.from({ length: 27 }, (_, j) => section(depth, i, j + 1)).join('');
    // Keep the full list in the drawer. At dense scales a line on every boundary would hide the water.
    let total = 0;
    let last = 0;
    const seams: { y: number; estimated: boolean }[] = [];
    for (const row of issues) {
      total += row.hours;
      const y = height * total / limit;
      if (y - last >= 4 && depth - y > 3) {
        seams.push({ y, estimated: row.basis === 'estimated' });
        last = y;
      }
    }
    return { kind, hours, depth, issues, outline, terrain, seams, ...label };
  }), [area, limit]);
  const [index, setIndex] = useState(() => sections.findIndex(v => v.hours === Math.max(...sections.map(k => k.hours))));
  const [trace, setTrace] = useState<number|null>(null);
  const chosen = sections[index]!;
  const share = chosen.hours / area.lostHours * 100;
  const pct = share > 0 && share < 1 ? '<1' : share < 100 && share > 99 ? '>99' : String(Math.round(share));
  const n = chosen.issues.length;
  const top = chosen.issues.slice(0, 3);
  const offset = trace===null ? 0 : top.slice(0,trace).reduce((total,row)=>total+row.hours,0);
  const traced = trace===null ? undefined : top[trace];
  return (
    <section className="ut-cross" aria-label="Combined hours by category">
      <div className="ut-cross__plot">
        <div className="ut-cross__drawing">
          <svg aria-hidden viewBox="0 0 800 260" preserveAspectRatio="none">
            <defs>
              <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--sea-2)" />
                <stop offset=".65" stopColor="var(--sea-4)" />
                <stop offset="1" stopColor="var(--sea-5)" />
              </linearGradient>
              <linearGradient id={id + 'hot'} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--sea-1)" />
                <stop offset=".6" stopColor="var(--sea-4)" />
                <stop offset="1" stopColor="var(--sea-6)" />
              </linearGradient>
              <linearGradient id={id + 'earth'} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--land)" stopOpacity=".66" />
                <stop offset="1" stopColor="var(--inset)" />
              </linearGradient>
            </defs>
            <rect width="800" height="260" fill={`url(#${id}earth)`} />
            {sections.map((v, i) => (
              <g key={v.kind}>
                <clipPath id={id + i}><path d={v.outline + 'Z'} /></clipPath>
                <path fill="none" stroke="var(--land-edge)" strokeWidth=".8" opacity=".47" d={v.terrain} />
                <path fill={`url(#${id}${i === index ? 'hot' : ''})`} d={v.outline + 'Z'} />
                <g clipPath={`url(#${id}${i})`}>
                  {i===index && traced && <rect x={i*width} y={height*offset/limit} width={width} height={Math.max(1,height*traced.hours/limit)} fill="var(--flare)" opacity=".95" />}
                  {v.seams.map(({y, estimated}) => <path key={y} d={`M${width * i} ${y}h200`} stroke="var(--field)" strokeWidth="1" opacity=".52" strokeDasharray={estimated ? '4 3' : undefined} />)}
                  {i === index && <path fill="var(--sea-6)" opacity=".3" d={`M${width * i + 100} 0l-45 ${v.depth}h90Z`} />}
                </g>
                <path fill="none" stroke="var(--sea-6)" strokeWidth="2" vectorEffect="non-scaling-stroke" d={v.outline} />
              </g>
            ))}
            {ticks.map(t => <path key={t} d={`M0 ${height * t / limit}H800`} stroke="var(--surface-line)" opacity={t ? '.35' : '1'} strokeDasharray={t ? '3 5' : undefined} />)}
          </svg>
          {ticks.map(t => <span key={t} className="ut-small ut-cross__tick" style={{top: (t / limit * height / 260 * 100) + '%'}}>{fmtH(t)}</span>)}
          {sections.map((v, i) => (
            <span key={v.kind} aria-hidden className="ut-cross__line" data-active={i === index || undefined}
              style={{left: (12.5 + 25 * i) + '%', height: (v.depth / 260 * 100) + '%'}} />
          ))}
        </div>
        <div className="ut-cross__targets">
          {sections.map(({ kind, Icon, name, short, hours }, i) => (
            <button key={kind} type="button" aria-label={`${name}, ${fmtH(hours)} hours`}
              aria-pressed={i === index} aria-controls={id + 'details'} onClick={() => {setIndex(i);setTrace(null);}}>
              <span className="ut-cross__name"><Icon size={16} /><span>{name}</span><span>{short}</span></span>
              <span className="ut-cross__amount">{fmtH(hours)} <span>h</span></span>
            </button>
          ))}
        </div>
      </div>
      <div className="ut-cross__evidence" id={id + 'details'} aria-live="polite">
        <header>
          <h2 className="ut-heading">{chosen.name}</h2>
          <span className="ut-fig-l">{pct}%</span>
          <p className="ut-small">{n} {n === 1 ? 'issue' : 'issues'} in {area.name}</p>
        </header>
        {n > 0 ? (
          <>
            <ol key={chosen.kind} className="ut-cross__issues">
              {top.map((row,k) => <li key={row.key} data-active={trace===k||undefined} onPointerEnter={()=>setTrace(k)} onPointerLeave={()=>setTrace(null)}>
                <button type="button" className="ut-issue-trace" aria-label={'Inspect '+row.key}
                 onFocus={()=>setTrace(k)} onBlur={()=>setTrace(null)} onClick={()=>onOpen(chosen.kind,chosen.name,row.key)}/>
                <IssueKey k={row.key} {...s.issueLink(row.key)} />
                <span className="ut-fig-s">{fmtH(row.hours)} h{row.basis === 'estimated' && <span className="ut-small"> est.</span>}</span>
                <span title={row.summary}>{row.summary}</span>
              </li>)}
            </ol>
            {chosen.kind === 'feature' && <p className="ut-small">Estimated hours above typical feature effort.</p>}
            <Button variant="secondary" onClick={() => onOpen(chosen.kind, chosen.name)}>
              {n > top.length ? 'View all ' + n + ' issues' : 'View issue details'}
            </Button>
          </>
        ) : <p className="ut-body ut-quiet">{chosen.kind === 'feature' ? 'No additional hours counted. See the feature comparison below.' : 'No issues added hours in this category.'}</p>}
      </div>
    </section>
  );
}
