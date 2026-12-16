import { useState } from 'react';
import type { WeeklyPoint } from '@engine-types';
import { fmtH, r1 } from '../api/adapter';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function label(iso: string) {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function Trend({ weeks, areaName }: { weeks: WeeklyPoint[]; areaName: string }) {
  const [selected, choose] = useState<number | null>(null);
  if (!weeks.length) return <p className="ut-body ut-quiet">The period is shorter than a week.</p>;
  const max = Math.max(...weeks.map((w) => w.leak), 1) * 1.18;
  const avg = r1(weeks.reduce((t, w) => t + w.leak, 0) / weeks.length);
  const peak = weeks.reduce((m, w, i) => (w.leak > weeks[m]!.leak ? i : m), 0);
  const current = selected ?? peak;
  const week = weeks[current]!;
  const pct = (h: number) => `${(h / max) * 100}%`;
  const W = 100 / weeks.length;
  const reading = `${current === peak ? 'Peak week' : 'Week'} of ${label(week.weekStart)} · ${fmtH(week.leak)} h combined`;
  return (
    <figure className="ut-trend" aria-label={areaName + ' by week'}>
      <div className="ut-trend__plot">
        <span className="ut-trend__surface" />
        {weeks.map((w, i) => {
          const feat = Math.max(0, r1(w.leak - w.unplanned));
          return (
            <span
              key={w.weekStart}
              className="ut-trend__week"
              style={{ left: `${i * W}%`, width: `${W}%`, height: pct(w.leak) }}
              data-active={selected === i || undefined}
            >
              {feat > 0 && <span className="ut-trend__feat" style={{ height: `${(feat / Math.max(w.leak, 0.01)) * 100}%` }} />}
            </span>
          );
        })}
        <span className="ut-trend__avg" style={{ top: pct(avg) }}>
          <span className="ut-fig-s">{fmtH(avg)} h a week on average</span>
        </span>
        <div className="ut-trend__cursor" role="slider" tabIndex={0} aria-label="Inspect week" aria-valuemin={1}
          aria-valuemax={weeks.length} aria-valuenow={current + 1} aria-valuetext={reading}
          onPointerMove={e => {
            if (e.pointerType !== 'mouse' && !e.buttons) return;
            const bounds = e.currentTarget.getBoundingClientRect();
            choose(Math.max(0, Math.min(weeks.length - 1, Math.floor((e.clientX - bounds.left) * weeks.length / bounds.width))));
          }}
          onPointerDown={e => {
            const bounds = e.currentTarget.getBoundingClientRect();
            choose(Math.max(0, Math.min(weeks.length - 1, Math.floor((e.clientX - bounds.left) * weeks.length / bounds.width))));
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') choose(Math.max(0, current - 1));
            else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') choose(Math.min(weeks.length - 1, current + 1));
            else if (e.key === 'Home') choose(0);
            else if (e.key === 'End') choose(weeks.length - 1);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <figcaption>
        <div className="ut-trend__axis">
          <span className="ut-small">{label(weeks[0]!.weekStart)}</span>
          <span className="ut-fig-s">{reading}</span>
          <span className="ut-small">{label(weeks[weeks.length - 1]!.weekStart)}</span>
        </div>
        <p className="ut-small">{fmtH(week.unplanned)} h of fixes · {fmtH(Math.max(0, week.leak - week.unplanned))} h of estimated feature delays (hatched)</p>
      </figcaption>
    </figure>
  );
}
