// Week by week: each week of the period is a column hanging from the waterline, as deep as the hours the area lost
// that week; the part lost to slower features is hatched at its foot, as in the section. The line is the average.
import type { WeeklyPoint } from '@engine-types';
import { fmtH, r1 } from '../api/adapter';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function Trend({ weeks, areaName }: { weeks: WeeklyPoint[]; areaName: string }) {
  if (!weeks.length) return <p className="ut-body ut-quiet">The period is shorter than a week.</p>;
  const max = Math.max(...weeks.map((w) => w.leak), 1) * 1.18;
  const avg = r1(weeks.reduce((t, w) => t + w.leak, 0) / weeks.length);
  const worst = weeks.reduce((m, w) => (w.leak > m.leak ? w : m), weeks[0]!);
  const pct = (h: number) => `${(h / max) * 100}%`;
  const W = 100 / weeks.length;
  const label = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  };
  return (
    <figure className="ut-trend">
      <div
        className="ut-trend__plot"
        role="img"
        aria-label={`${areaName}: on average ${fmtH(avg)} hours lost a week; the worst week, starting ${label(worst.weekStart)}, lost ${fmtH(worst.leak)} hours`}
      >
        <span className="ut-trend__surface" />
        {weeks.map((w, i) => {
          const feat = Math.max(0, r1(w.leak - w.unplanned));
          return (
            <span
              key={w.weekStart}
              className="ut-trend__week"
              style={{ left: `${i * W}%`, width: `${W}%`, height: pct(w.leak), animationDelay: `${Math.min(i * 24, 360)}ms` }}
              title={`Week of ${label(w.weekStart)}: ${fmtH(w.leak)} h lost${feat > 0 ? `, ${fmtH(feat)} of them to slower features` : ''}`}
            >
              {feat > 0 && <span className="ut-trend__feat" style={{ height: `${(feat / Math.max(w.leak, 0.01)) * 100}%` }} />}
            </span>
          );
        })}
        <span className="ut-trend__avg" style={{ top: pct(avg) }}>
          <span className="ut-fig-s">{fmtH(avg)} h a week on average</span>
        </span>
      </div>
      <figcaption className="ut-trend__axis">
        <span className="ut-small">{label(weeks[0]!.weekStart)}</span>
        <span className="ut-small">
          Worst week from {label(worst.weekStart)}: <span className="ut-fig-s">{fmtH(worst.leak)} h</span>
        </span>
        <span className="ut-small">{label(weeks[weeks.length - 1]!.weekStart)}</span>
      </figcaption>
    </figure>
  );
}
