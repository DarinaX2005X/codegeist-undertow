// The check after as one picture: the weeks before the rework hang from the waterline (each column is the share of the
// hours worked in the area that went to fixes and slower features), the rework stands between, and the weeks since
// are one block at their average, with the weeks still to come left open. Parts and classes are the kit's check plot.
import { day, pct } from '../../../src/issue';
import type { ReworkCase } from '@engine-types';
import { baselineShares } from '../../../src/issue';

export function CheckPlot({ c }: { c: ReworkCase }) {
  const v = c.verdict;
  const before = baselineShares(c);
  const done = c.reworkDoneAt;
  const W = v.windowWeeks;
  const nAfter = done ? Math.min(v.weeksAfter, W) : 0;
  const total = before.length + (done ? 1 : 0) + W;
  const S = 100 / total;
  const max = Math.max(...before.map((b) => b.share), v.beforeShare, v.afterShare ?? 0, 0.01) * 1.3;
  const y = (s: number) => `${(s / max) * 100}%`;
  const afterLeft = (before.length + (done ? 1 : 0)) * S;
  const hasAfter = nAfter > 0 && v.afterShare !== undefined;
  const label = `${c.areaName}: ${pct(v.beforeShare)} of hours leaked in the ${before.length} weeks before the rework${hasAfter ? `, ${pct(v.afterShare ?? 0)} in the ${nAfter} weeks since` : ''}`;
  return (
    <figure className="ut-macro__plot">
      <div className="ut-check__plot ut-macro__plotbox" role="img" aria-label={label}>
        <span className="ut-check__surface" />
        {before.map((b, i) => (
          <span key={b.weekStart} className="ut-check__week" style={{ left: `${i * S}%`, width: `${S}%`, height: y(b.share), animationDelay: `${i * 22}ms` }} />
        ))}
        <span className="ut-check__avg" style={{ left: 0, width: `${before.length * S}%`, top: y(v.beforeShare) }}>
          <span className="ut-fig-s">{pct(v.beforeShare)} before</span>
        </span>
        {done && (
          <span className="ut-check__rework" style={{ left: `${before.length * S}%`, width: `${S}%` }}>
            <span className="ut-small">Rework done {day(done)}</span>
          </span>
        )}
        {hasAfter && (
          <>
            <span className="ut-check__week" data-after style={{ left: `${afterLeft}%`, width: `${nAfter * S}%`, height: y(v.afterShare ?? 0), animationDelay: '260ms' }} />
            <span className="ut-check__avg ut-check__avg--after" style={{ left: `${afterLeft}%`, width: `${nAfter * S}%`, top: y(v.afterShare ?? 0) }}>
              <span className="ut-fig-s">{pct(v.afterShare ?? 0)} since</span>
            </span>
          </>
        )}
        {W - nAfter > 0 && (
          <span className="ut-macro__future" style={{ left: `${(done ? afterLeft + nAfter * S : before.length * S)}%`, width: `${(W - nAfter) * S}%` }}>
            <span className="ut-small">{nAfter === 0 ? `${W} weeks to measure` : `${W - nAfter} to go`}</span>
          </span>
        )}
      </div>
      <figcaption className="ut-small">
        Share of the hours worked in {c.areaName} that went to fixes and slower features. Each column is a week before the rework; the block is the average of the weeks since.
      </figcaption>
    </figure>
  );
}
