// The strip under the figure: one column per week, hung from the waterline, tall where the area lost many hours.
// Built from the kit's check-plot parts (columns, surface line, average mark) at the width of the issue panel.
import { hours } from '../../../src/issue';
import type { AreaResult } from '@engine-types';

const WEEK_MS = 7 * 86_400_000;

export function WeekStrip({ weeks, areaName, now = Date.now() }: { weeks: AreaResult['weekly']; areaName: string; now?: number }) {
  const list = weeks.slice(-13);
  if (list.length < 2) return null;
  const max = Math.max(...list.map((w) => w.leak), 1) * 1.4;
  const avg = list.reduce((t, w) => t + w.leak, 0) / list.length;
  const peak = list.reduce((m, w, i) => (w.leak > (list[m]?.leak ?? 0) ? i : m), 0);
  const W = 100 / list.length;
  const y = (h: number) => `${(h / max) * 100}%`;
  const last = list[list.length - 1];
  const partial = !!last && Date.parse(last.weekStart) + WEEK_MS > now;
  const peakWeek = list[peak];
  return (
    <figure className="ut-issue__figure">
      <div
        className="ut-issue__strip"
        role="img"
        aria-label={`${areaName}: combined hours each week over the last ${list.length} weeks, from ${hours(Math.min(...list.map((w) => w.leak)))} to ${hours(peakWeek?.leak ?? 0)}, ${hours(avg)} on average`}
      >
        <span className="ut-check__surface" />
        <svg className="ut-sounding__buoy ut-issue__buoy" width="20" height="14" viewBox="-10 -12 20 14" aria-hidden>
          <path d="M-4 2 L-3 -8 L3 -8 L4 2 Z" className="ut-buoy__body" />
        </svg>
        {list.map((w, i) => (
          <span key={w.weekStart} className="ut-check__week" data-partial={(partial && i === list.length - 1) || undefined} style={{ left: `${i * W}%`, width: `${W}%`, height: y(w.leak), animationDelay: `${i * 24}ms` }} />
        ))}
        <span className="ut-check__avg" style={{ left: 0, width: '100%', top: y(avg) }} />
        {peakWeek && peakWeek.leak > 0 && (
          <span className="ut-fig-s ut-issue__peak" style={{ left: `${(peak + 0.5) * W}%`, top: y(peakWeek.leak) }}>
            {hours(peakWeek.leak)} h
          </span>
        )}
      </div>
      <figcaption className="ut-small">
        Combined hours, last {list.length} weeks. The line is the weekly average, {hours(avg)} h
        {partial ? '. The last column is this week so far' : ''}.
      </figcaption>
    </figure>
  );
}
