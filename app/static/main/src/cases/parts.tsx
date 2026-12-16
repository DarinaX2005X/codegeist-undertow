// The case's objects: the two sheets it creates (surfacing one by one as they become real), the steps of the build,
// the hours it gave back against the hours it cost, and the weeks before and after the rework hanging from the surface.
import { useId } from 'react';
import type { ReactNode } from 'react';
import { router } from '@forge/bridge';
import { IconAlert, IconCheck, IconEpic, IconOpen, IconPage, IssueKey } from '@kit';
import type { AreaResult, ReworkCase, WeeklyPoint } from '@engine-types';
import { inJira } from '../api/client';
import { dateText, fmtH, fmtWhole } from '../api/adapter';
import { useShell } from '../shell/context';
import type { HoursBalance, Step } from './words';
import { pct, periodLabel, plural } from './words';

/** A link that leaves Undertow for a Jira or Confluence page: in Jira through the router, outside in a new tab. */
export function OutLink({ href, children, className = 'ut-case__open' }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (inJira) {
          e.preventDefault();
          void router.open(href);
        }
      }}
    >
      {children} <IconOpen size={16} />
    </a>
  );
}

/* ---------- the two sheets ---------- */

export function CaseStage({ c, area, spaceName }: { c: ReworkCase; area?: AreaResult | null; spaceName?: string }) {
  const s = useShell();
  const epicUp = !!c.epicKey;
  const pageUp = !!c.pageUrl;
  const allUp = epicUp && pageUp;
  const project = c.epicKey?.split('-')[0];
  const period = periodLabel(c.plan.periodKey, c.createdAt).toLowerCase();
  const kinds = area
    ? ([
        ['Bugs', area.unplanned.bugs],
        ['Incidents', area.unplanned.incidents],
        ['Reopened work', area.unplanned.reopened],
        ['Slower features', area.featureTax.excess],
      ] as const).filter(([, m]) => m.hours > 0)
    : [];
  const epicHref = c.epicKey ? s.issueLink(c.epicKey).href : undefined;
  return (
    <div className="ut-case-wrap uc-stage">
      <div className="ut-case uc-stage__case" data-state="live" data-epic-only={c.epicOnly || undefined} data-all={allUp || undefined}>
        <article className="ut-sheet ut-case__page" data-under={!pageUp || undefined} data-failed={!!c.pageError || undefined} aria-label="Confluence page">
          {c.epicOnly ? <p className="ut-heading">Jira only</p> : <header className="ut-case__sheethead">
            <IconPage size={18} />
            <span className="ut-small">{pageUp ? `Confluence${spaceName ? `, ${spaceName}` : ''}` : c.pageError ? 'Confluence page, not written' : 'New Confluence page'}</span>
            {pageUp && <OutLink href={c.pageUrl!}>Open page</OutLink>}
          </header>}
          <h4 className="ut-case__doctitle">
            Rework case: {c.areaName}, {period}
          </h4>
          <p className="ut-case__lede">
            {area
              ? `${c.areaName} lost ${fmtWhole(area.leak.hours)} hours to fixes and slower features in the ${period}, ${pct(c.plan.currentShare)} of its hours. `
              : `${c.areaName} loses ${pct(c.plan.currentShare)} of its hours to fixes and slower features. `}
            The estimated {fmtH(c.plan.costHours)} hours would break even at the target rate in about {fmtH(c.plan.paybackWeeks?.mid ?? 0)} weeks.
          </p>
          {kinds.length > 0 && (
            <table className="ut-case__table">
              <tbody>
                {kinds.map(([label, m]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{plural(m.receipts.length, 'issue')}</td>
                    <td className="ut-fig-s">{fmtH(m.hours)} h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>
        <article className="ut-sheet ut-case__epic" data-under={!epicUp || undefined} aria-label="Jira epic">
          <header className="ut-case__sheethead">
            <IconEpic size={18} />
            <span className="ut-small">{epicUp ? `Epic ${c.epicKey}` : `New epic${project ? ` in ${project}` : ''}`}</span>
            {epicUp && epicHref && <OutLink href={epicHref}>Open epic</OutLink>}
          </header>
          <h4 className="ut-case__doctitle">
            Rework {c.areaName}: {plural(c.plan.stories.length, 'story', 'stories')}
          </h4>
          <ol className="ut-case__stories">
            {c.plan.stories.map((st, i) => {
              const key = c.storyKeys[i];
              return (
                <li key={st.clusterKey} data-made={key ? true : undefined}>
                  <span className="ut-case__skey">{key ? <IssueKey k={key} {...s.issueLink(key)} /> : 'Story'}</span>
                  <span className="ut-case__ssum">{st.title}</span>
                  <span className="ut-fig-s">{fmtH(st.costHours)} h</span>
                </li>
              );
            })}
          </ol>
        </article>
      </div>
    </div>
  );
}

/* ---------- the steps, in the order they run ---------- */

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="ut-stages uc-steps" aria-live="polite">
      {steps.map((st) => (
        <li key={st.id} className="ut-stage" data-st={st.state === 'skipped' ? 'wait' : st.state}>
          <span className="ut-stage__mark" aria-hidden>
            {st.state === 'done' && <IconCheck size={16} />}
            {st.state === 'failed' && <IconAlert size={16} />}
          </span>
          <span>
            {st.label}
            {st.state === 'skipped' && <span className="ut-visually-hidden">, not run</span>}
          </span>
          {st.note && <span className="ut-small ut-stage__why">{st.note}</span>}
        </li>
      ))}
    </ol>
  );
}

/* ---------- hours back against hours spent ---------- */

export function Balance({ b, areaName }: { b: HoursBalance; areaName: string }) {
  const covered = Math.max(0, Math.min(1, b.share));
  const id='coverage-'+useId().replace(/:/g,'');
  return (
    <div className="uc-balance">
      <div className="uc-dial" role="img" aria-label={`${areaName} savings cover ${pct(b.share)} of the ${b.costIsPlanned ? 'planned' : 'actual'} cost`}>
        <svg viewBox="0 0 220 182" aria-hidden>
          <defs>
            <linearGradient id={id} x1="0" x2="1" y1="0" y2=".75">
              <stop stopColor="var(--sea-2)"/><stop offset=".62" stopColor="var(--sea-1)"/><stop offset="1" stopColor="var(--sea-0)"/>
            </linearGradient>
          </defs>
          <path d="M36.39 152.5 A85 85 0 1 1 183.61 152.5" fill="none" stroke={`url(#${id})`} strokeWidth="21"/>
          <g fill="none" strokeWidth=".55" stroke="var(--sea-3)">
            {[75,79,83,87,91,95].map(r=><path key={r} d={`M${110-.8660254*r} ${110+.5*r} A${r} ${r} 0 1 1 ${110+.8660254*r} ${110+.5*r}`}/>)}
          </g>
          <g fill="none" strokeWidth="20">
            <path d="M36.39 152.5 A85 85 0 1 1 183.61 152.5" pathLength="100" stroke="var(--sea-3)" strokeWidth=".5" />
            <path d="M36.39 152.5 A85 85 0 1 1 183.61 152.5" pathLength="100" stroke="var(--sea-5)" strokeDasharray={`${covered*100} 100`} />
          </g>
          {Array.from({ length: 41 }, (_, i) => (
            <path key={i} d={i % 10 ? 'M110 7v4' : 'M110 2v10'} stroke={i % 10 ? 'var(--rule-strong)' : 'var(--text-2)'} transform={`rotate(${i*6-120} 110 110)`} />
          ))}
          <g transform={`rotate(${covered*240-120} 110 110)`}>
            <path d="M110 9v32" stroke="var(--flare)" strokeWidth="1.5"/>
            <circle cx="110" cy="25" r="6.5" fill="var(--flare)" stroke="var(--inset)" strokeWidth="2.6" />
            <circle cx="110" cy="25" r="7.5" stroke="var(--flare)" strokeWidth="1" fill="none"/>
          </g>
          <g fontSize="11" fill="var(--text-2)" textAnchor="middle">
            <text x="45" y="170">0</text><text x="175" y="170">100%</text>
          </g>
        </svg>
        <div><b>{b.cost > 0 ? pct(b.share) : '—'}</b><span className="ut-small">cost recovered</span></div>
      </div>
      <div className="uc-tally">
        <div><span className="ut-small">{b.costIsPlanned ? 'Estimated cost' : 'Rework cost'}</span><b>{fmtH(b.cost)} h</b></div>
        <div><span className="ut-small">Estimated time back</span><b>{fmtH(b.back)} h</b></div>
      </div>
      {b.costIsPlanned && <p className="ut-small">No hours logged on the epic yet. The comparison uses the estimate.</p>}
    </div>
  );
}

/* ---------- weeks before and after, hanging from the waterline ---------- */

export interface WeekShare {
  weekStart: string;
  share: number;
  all: number;
}

/** Every week keeps its place, a week with no recorded work too (share 0, drawn as a bare tick). */
export function sharesOf(weeks: { weekStart: string; leak: number; all: number }[]): WeekShare[] {
  return weeks.map((w) => ({ weekStart: w.weekStart.slice(0, 10), share: w.all > 0 ? w.leak / w.all : 0, all: w.all }));
}

export function afterWeeks(weekly: WeeklyPoint[] | undefined): WeekShare[] {
  return weekly ? sharesOf(weekly) : [];
}

const pooled = (ws: WeekShare[]) => {
  const all = ws.reduce((t, w) => t + w.all, 0);
  return all > 0 ? ws.reduce((t, w) => t + w.share * w.all, 0) / all : 0;
};

export function CheckPlot({
  areaName, before, after, doneAt, windowWeeks, loadingAfter,
}: { areaName: string; before: WeekShare[]; after: WeekShare[]; doneAt?: string; windowWeeks: number; loadingAfter?: boolean }) {
  const all = [...before, ...after];
  const max = Math.max(0.05, ...all.map((w) => w.share)) * 1.2;
  const n = before.length + 1 + Math.max(after.length, doneAt ? 0 : windowWeeks);
  const W = 100 / Math.max(n, 1);
  const y = (v: number) => `${(v / max) * 100}%`;
  const b = pooled(before);
  const a = after.slice(0, windowWeeks).some((w) => w.all > 0) ? pooled(after.slice(0, windowWeeks)) : null;
  const label = (iso: string) => dateText(`${iso}T00:00:00Z`);
  const weekTitle = (w: WeekShare) =>
    w.all <= 0 ? `Week of ${label(w.weekStart)}: no work recorded` : `Week of ${label(w.weekStart)}: ${pct(w.share)} of ${fmtWhole(w.all)} h lost`;
  return (
    <figure className="uc-plot">
      <div
        className="ut-check__plot uc-plot__area"
        role="img"
        aria-label={`${areaName}: ${pct(b)} of hours lost a week before the rework${a !== null ? `, ${pct(a)} after` : ''}`}
      >
        <div className="ut-check__surface" />
        {before.map((w, i) => (
          <span key={`b${w.weekStart}`} className="ut-check__week" data-none={w.all <= 0 || undefined} data-zero={w.share <= 0 || undefined} style={{ left: `${i * W}%`, width: `${W}%`, height: y(w.share) }} title={weekTitle(w)} />
        ))}
        <span className="ut-check__rework" style={{ left: `${before.length * W}%`, width: `${W}%` }}>
          <span className="ut-small">{doneAt ? `Rework done ${dateText(doneAt)}` : 'Rework'}</span>
        </span>
        {after.map((w, i) => (
          <span
            key={`a${w.weekStart}`}
            className="ut-check__week"
            data-after
            data-late={i >= windowWeeks || undefined}
            data-none={w.all <= 0 || undefined}
            data-zero={w.share <= 0 || undefined}
            style={{ left: `${(before.length + 1 + i) * W}%`, width: `${W}%`, height: y(w.share) }}
            title={weekTitle(w)}
          />
        ))}
        {!doneAt && <span className="uc-plot__wait" style={{ left: `${(before.length + 1) * W}%`, right: 0 }}><span className="ut-small">The weeks after the rework fill in here</span></span>}
        <span className="ut-check__avg" style={{ left: 0, width: `${before.length * W}%`, top: y(b) }}>
          <span className="ut-fig-s">{pct(b)} before</span>
        </span>
        {a !== null && (
          <span className="ut-check__avg ut-check__avg--after" style={{ left: `${(before.length + 1) * W}%`, width: `${Math.min(after.length, windowWeeks) * W}%`, top: y(a) }}>
            <span className="ut-fig-s">{pct(a)} after</span>
          </span>
        )}
        {doneAt && after.length > windowWeeks && (
          <span className="uc-plot__window" style={{ left: `${(before.length + 1 + windowWeeks) * W}%` }}>
            <span className="ut-small">checked at week {windowWeeks}</span>
          </span>
        )}
      </div>
      <figcaption className="uc-plot__axis">
        <span className="ut-small">{before[0] ? label(before[0].weekStart) : ''}</span>
        <span className="ut-small uc-plot__what">
          Rework share by week
          {loadingAfter ? ' Adding up the weeks since the rework.' : ''}
        </span>
        <span className="ut-small">{after.length ? label(after[after.length - 1]!.weekStart) : ''}</span>
      </figcaption>
    </figure>
  );
}
