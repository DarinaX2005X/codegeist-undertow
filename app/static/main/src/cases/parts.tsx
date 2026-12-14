// The case's objects: the two sheets it creates (surfacing one by one as they become real), the steps of the build,
// the hours it gave back against the hours it cost, and the weeks before and after the rework hanging from the surface.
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
      <div className="ut-case uc-stage__case" data-state="live" data-all={allUp || undefined}>
        <div className="ut-case__water" aria-hidden />
        <div className="ut-case__line" aria-hidden />
        <article className="ut-sheet ut-case__page" data-under={!pageUp || undefined} data-failed={!!c.pageError || undefined} aria-label="Confluence page">
          <header className="ut-case__sheethead">
            <IconPage size={18} />
            <span className="ut-small">{pageUp ? `Confluence${spaceName ? `, ${spaceName}` : ''}` : c.pageError ? 'Confluence page, not written' : 'New Confluence page'}</span>
            {pageUp && <OutLink href={c.pageUrl!}>Open page</OutLink>}
          </header>
          <h4 className="ut-case__doctitle">
            Rework case: {c.areaName}, {period}
          </h4>
          <p className="ut-case__lede">
            {area
              ? `${c.areaName} lost ${fmtWhole(area.leak.hours)} hours to fixes and slower features in the ${period}, ${pct(c.plan.currentShare)} of its hours. `
              : `${c.areaName} loses ${pct(c.plan.currentShare)} of its hours to fixes and slower features. `}
            The rework below costs {fmtWhole(c.plan.costHours)} hours and pays back in about {fmtH(c.plan.paybackWeeks?.mid ?? 0)} weeks.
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
          <span className="ut-case__stack" aria-hidden />
          <span className="ut-case__stack ut-case__stack--2" aria-hidden />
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
  const max = Math.max(b.cost, b.back, 1);
  const w = (h: number) => `${(h / max) * 100}%`;
  return (
    <div className="uc-balance">
      <p className="ut-figure__num ut-fig-xl">
        {fmtH(b.back)}
        <span className="ut-figure__unit">h</span>
      </p>
      <p className="ut-figure__caption">
        back in {areaName} so far, against the {fmtH(b.cost)} hours the rework {b.costIsPlanned ? 'was planned to cost' : 'cost'}
      </p>
      <div className="uc-balance__bars" role="img" aria-label={`${fmtH(b.back)} hours back of ${fmtH(b.cost)} hours spent, ${pct(b.share)}`}>
        <div className="uc-balance__row">
          <span className="ut-small">Spent on the rework</span>
          <span className="uc-balance__track">
            <span className="uc-balance__cost" style={{ width: w(b.cost) }} />
          </span>
          <span className="ut-fig-s">{fmtWhole(b.cost)} h</span>
        </div>
        <div className="uc-balance__row">
          <span className="ut-small">Back since</span>
          <span className="uc-balance__track">
            <span className="uc-balance__back" style={{ width: w(b.back) }} />
            <span className="uc-balance__even" style={{ left: w(b.cost) }} />
          </span>
          <span className="ut-fig-s">{pct(b.share)}</span>
        </div>
      </div>
      {b.costIsPlanned && <p className="ut-small">No hours are logged on the epic yet, so the planned cost stands in.</p>}
    </div>
  );
}

/* ---------- weeks before and after, hanging from the waterline ---------- */

export interface WeekShare {
  weekStart: string;
  share: number;
  all: number;
}

export function sharesOf(weeks: { weekStart: string; leak: number; all: number }[]): WeekShare[] {
  return weeks.filter((w) => w.all > 0).map((w) => ({ weekStart: w.weekStart.slice(0, 10), share: w.leak / w.all, all: w.all }));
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
  const a = after.length ? pooled(after.slice(0, windowWeeks)) : null;
  const label = (iso: string) => dateText(`${iso}T00:00:00Z`);
  return (
    <figure className="uc-plot">
      <div
        className="ut-check__plot uc-plot__area"
        role="img"
        aria-label={`${areaName}: ${pct(b)} of hours lost a week before the rework${a !== null ? `, ${pct(a)} after` : ''}`}
      >
        <div className="ut-check__surface" />
        {before.map((w, i) => (
          <span key={`b${w.weekStart}`} className="ut-check__week" style={{ left: `${i * W}%`, width: `${W}%`, height: y(w.share) }} title={`Week of ${label(w.weekStart)}: ${pct(w.share)} of ${fmtWhole(w.all)} h lost`} />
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
            style={{ left: `${(before.length + 1 + i) * W}%`, width: `${W}%`, height: y(w.share) }}
            title={`Week of ${label(w.weekStart)}: ${pct(w.share)} of ${fmtWhole(w.all)} h lost`}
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
          Each column is one week: the share of the hours worked in {areaName} that went to fixes and slower features.
          {loadingAfter ? ' Adding up the weeks since the rework.' : ''}
        </span>
        <span className="ut-small">{after.length ? label(after[after.length - 1]!.weekStart) : ''}</span>
      </figcaption>
    </figure>
  );
}
