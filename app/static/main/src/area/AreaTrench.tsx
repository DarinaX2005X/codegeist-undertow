// The area's own trench, cut open: what its lost hours are made of, drawn as the section draws them. Bugs, incidents
// and reopened work lie in layers from the surface down, the hours slower features cost lie hatched at the bottom,
// one stratum per issue. Each layer is labelled on the seabed beside it with a leader line, and each label opens the
// issues of its layer. The figure under the floor is the whole leak.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Area, LossKind } from '@kit';
import { fmtH, r1 } from '../api/adapter';

export interface TrenchLayer {
  kind: LossKind;
  label: string;
  icon: ReactNode;
  note: string;
}

const SKY = 18; // above the waterline
const RIDGE = 10; // the seabed shoulder below the surface
const LABEL_GAP = 58;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setW(ref.current.clientWidth);
    const ro = new ResizeObserver(([e]) => e && setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function AreaTrench({
  area, layers, depth, totalLabel, onOpen,
}: {
  area: Area;
  layers: TrenchLayer[];
  /** px of depth for the whole leak */
  depth: number;
  totalLabel: string;
  onOpen: (kind: LossKind) => void;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<LossKind | null>(null);
  const narrow = width > 0 && width < 520;
  const x0 = narrow ? 12 : 28;
  const tw = narrow ? 92 : 136; // trench width at its floor
  const wall = 10;
  const x1 = x0 + wall + tw + wall;
  const labelX = x1 + (narrow ? 28 : 64);

  const g = useMemo(() => {
    const total = area.lostHours;
    const s = total > 0 ? depth / total : 0;
    let cum = 0;
    const bands = layers
      .map((l) => {
        const issues = area.issues.filter((i) => i.kind === l.kind);
        const hours = r1(issues.reduce((t, i) => t + i.hours, 0));
        const y0 = SKY + cum * s;
        cum += hours;
        const y1 = SKY + cum * s;
        const strata: { y: number; basis: string }[] = [];
        let c = y0;
        issues.forEach((i, k) => {
          c += i.hours * s;
          if (k < issues.length - 1) strata.push({ y: c, basis: i.basis });
        });
        return { ...l, hours, n: issues.length, y0, y1, strata };
      })
      .filter((b) => b.hours > 0);
    // labels at the middle of their layer, pushed apart so none overlaps
    let last = -Infinity;
    const placed = bands.map((b) => {
      const want = Math.max((b.y0 + b.y1) / 2, SKY + 22);
      const y = Math.max(want, last + LABEL_GAP);
      last = y;
      return { ...b, ly: y };
    });
    const floor = SKY + Math.max(depth, RIDGE + 24);
    const height = Math.max(floor + 76, last + 48);
    return { bands: placed, floor, height };
  }, [area, layers, depth]);

  const trench = `M0 ${SKY + RIDGE} H${x0} L${x0 + wall} ${g.floor} H${x0 + wall + tw} L${x1} ${SKY + RIDGE} H${width} V${g.height} H0 Z`;
  const inner = `M${x0} ${SKY} L${x0 + wall} ${g.floor} H${x0 + wall + tw} L${x1} ${SKY} Z`;
  const tint = (y: number) => `var(--sea-${Math.min(6, 1 + Math.floor(((y - SKY) / Math.max(1, g.floor - SKY)) * 5))})`;

  return (
    <div className="ut-trench" ref={ref} style={{ height: g.height }}>
      {width > 0 && (
        <svg className="ut-trench__svg" width={width} height={g.height} aria-hidden>
          <defs>
            <pattern id="ut-trench-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <path d="M0 0V7" className="ut-sounding__hatch" />
            </pattern>
            <clipPath id="ut-trench-clip">
              <path d={inner} />
            </clipPath>
          </defs>
          <rect x="0" y={SKY} width={width} height={RIDGE + 2} fill="var(--sea-1)" />
          <g clipPath="url(#ut-trench-clip)">
            {g.bands.map((b) => (
              <g key={b.kind} className="ut-trench__band" data-on={hover === b.kind || undefined}>
                <rect x={x0} y={b.y0} width={x1 - x0} height={Math.max(0.5, b.y1 - b.y0)} fill={tint((b.y0 + b.y1) / 2)} />
                {b.kind === 'feature' && <rect x={x0} y={b.y0} width={x1 - x0} height={b.y1 - b.y0} fill="url(#ut-trench-hatch)" />}
                {b.strata.map((st, i) => (
                  <path key={i} d={`M${x0} ${st.y} H${x1}`} className="ut-trench__stratum" data-basis={st.basis} />
                ))}
                <path d={`M${x0} ${b.y1} H${x1}`} className="ut-trench__seam" />
              </g>
            ))}
          </g>
          <path d={trench} className="ut-sounding__ground" />
          <path d={`M0 ${SKY + RIDGE} H${x0} L${x0 + wall} ${g.floor} H${x0 + wall + tw} L${x1} ${SKY + RIDGE} H${width}`} className="ut-sounding__bed" />
          <path d={`M0 ${SKY} H${width}`} className="ut-sounding__surface" />
          {g.bands.map((b) => {
            const mid = (b.y0 + b.y1) / 2;
            const wx = x1 - wall * ((g.floor - mid) / Math.max(1, g.floor - SKY)) - 2;
            return (
              <path
                key={b.kind}
                d={`M${Math.min(wx, x1)} ${mid} H${labelX - 24} L${labelX - 8} ${b.ly} H${labelX - 4}`}
                className="ut-trench__leader"
                data-on={hover === b.kind || undefined}
              />
            );
          })}
        </svg>
      )}
      {width > 0 &&
        g.bands.map((b) => (
          <button
            key={b.kind}
            className="ut-trench__label"
            style={{ left: labelX, top: b.ly, right: 0 }}
            onMouseEnter={() => setHover(b.kind)}
            onMouseLeave={() => setHover((h) => (h === b.kind ? null : h))}
            onFocus={() => setHover(b.kind)}
            onBlur={() => setHover(null)}
            onClick={() => onOpen(b.kind)}
            aria-label={`${b.label}: ${fmtH(b.hours)} hours from ${b.n} ${b.n === 1 ? 'issue' : 'issues'}. Open them`}
          >
            <span className="ut-trench__icon">{b.icon}</span>
            <span className="ut-trench__what">
              <span className="ut-body">{b.label}</span>
              <span className="ut-small">{b.note}</span>
            </span>
            <span className="ut-fig-m ut-trench__h">
              {fmtH(b.hours)}
              <span className="ut-figure__unit"> h</span>
            </span>
          </button>
        ))}
      {width > 0 && area.lostHours > 0 && (
        <p className="ut-trench__floor" style={{ left: x0 + wall, width: tw, top: g.floor + 10 }}>
          <span className="ut-fig-l">
            {fmtH(area.lostHours)}
            <span className="ut-figure__unit">h</span>
          </span>
          <span className="ut-small">{totalLabel}</span>
        </p>
      )}
    </div>
  );
}
