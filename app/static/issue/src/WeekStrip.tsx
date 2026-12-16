// The strip under the figure: one column per week, hung from the waterline, tall where the area lost many hours.
// Built from the kit's check-plot parts (columns, surface line, average mark) at the width of the issue panel.
import { useState } from 'react';
import { day, hours } from '../../../src/issue';
import type { AreaResult } from '@engine-types';

const WEEK_MS = 7 * 86_400_000;

export function WeekStrip({ weeks, areaName, now = Date.now() }: { weeks: AreaResult['weekly']; areaName: string; now?: number }) {
  const [picked, setPicked] = useState<number|null>(null);
  const list = weeks.slice(-13);
  if (list.length < 2) return null;
  const max = Math.max(...list.map((w) => w.leak), 1) * 1.4;
  const avg = list.reduce((t, w) => t + w.leak, 0) / list.length;
  const peak = list.reduce((m, w, i) => (w.leak > (list[m]?.leak ?? 0) ? i : m), 0);
  const W = 100 / list.length;
  const y = (h: number) => `${(h / max) * 100}%`;
  const last = list[list.length - 1];
  const partial = !!last && Date.parse(last.weekStart) + WEEK_MS > now;
  const current=picked??peak;
  const week = list[current]!;
  const select=(e:React.PointerEvent<HTMLDivElement>)=>{
    const r=e.currentTarget.getBoundingClientRect();
    setPicked(Math.max(0,Math.min(list.length-1,Math.floor((e.clientX-r.left)*list.length/r.width))));
  };
  const readout='Week of '+day(week.weekStart)+', '+hours(week.leak)+' h'+(partial && current===list.length-1?' so far':'');
  return (
    <figure className="ut-issue__figure">
      <div
        className="ut-issue__strip"
        role="slider" tabIndex={0} aria-valuemin={1} aria-valuemax={list.length} aria-valuenow={current+1}
        aria-label={areaName+' weekly rework'} aria-valuetext={readout}
        onKeyDown={e=>{
          if(e.key==='Home') {e.preventDefault();setPicked(0);}
          if(e.key==='End') {e.preventDefault();setPicked(list.length-1);}
          if(e.key==='ArrowLeft'||e.key==='ArrowDown'){e.preventDefault();setPicked(Math.max(0,current-1));}
          if(e.key==='ArrowRight'||e.key==='ArrowUp'){e.preventDefault();setPicked(Math.min(list.length-1,current+1));}
          if(e.key==='Escape') setPicked(null);
        }}
        onPointerMove={select} onPointerDown={select}
        onBlur={()=>setPicked(null)} onPointerLeave={e=>{if(e.pointerType==='mouse')setPicked(null)}}
      >
        <span className="ut-check__surface" />

        {list.map((w, i) => (
          <span key={w.weekStart} className="ut-check__week" data-picked={current===i||undefined} data-partial={(partial && i === list.length - 1) || undefined} style={{ left: `${i * W}%`, width: `${W}%`, height: y(w.leak), animationDelay: `${i * 24}ms` }} />
        ))}
        <span className="ut-check__avg" style={{ left: 0, width: '100%', top: y(avg) }} />
        <span className="ut-issue__point" aria-hidden style={{left:(current+.5)*W+'%',top:`max(7px,${y(week.leak)})`}} />
        <span className="ut-fig-s ut-issue__peak" aria-hidden style={{left: `clamp(32px,${(current+.5)*W}%,100% - 32px)`,top:`max(7px,${y(week.leak)})`}}>{hours(week.leak)} h</span>
      </div>
      <figcaption className="ut-small">
        {picked==null ? list.length+' weeks averaging '+hours(avg)+' h'+(partial?'. Final week incomplete.':'.') : readout}
      </figcaption>
    </figure>
  );
}
