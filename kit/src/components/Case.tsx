import type { ReactNode } from 'react';
import type { Area } from '../data/derive';
import { KIND_LABEL, fmtHours } from '../data/derive';
import { IconAlert, IconCheck, IconEpic, IconOpen, IconPage } from './Icons';

/*
  The case: what "Build the case" makes. Two real objects, a Confluence page for
  the manager and a Jira epic with rework stories. Before they exist they lie
  under the surface, readable but tinted by the water; when Undertow has created
  them they surface and stand on the waterline with their real keys and links.
*/

export type CaseState = 'preview' | 'building' | 'done' | 'partial';

export interface CaseStory {
  key: string;
  summary: string;
  hours: number;
}

export interface CaseModel {
  pageTitle: string;
  pageSpace: string;
  epic: { key: string; summary: string };
  stories: CaseStory[];
}

export const CASE_STAGES = [
  'Writing the Confluence page',
  'Creating the epic',
  'Adding the rework stories',
  'Saving the baseline for the check after',
];

export function CaseSheets({ area, model, state, periodLabel, paybackWeeks }: { area: Area; model: CaseModel; state: CaseState; periodLabel: string; paybackWeeks: number }) {
  const surfaced = state === 'done' || state === 'partial';
  const epicFailed = state === 'partial';
  return (
    <div className="ut-case-wrap">
    <div className="ut-case" data-state={state}>
      <div className="ut-case__water" aria-hidden />
      <div className="ut-case__line" aria-hidden />
      <article className="ut-sheet ut-case__page" aria-label="Confluence page">
        <header className="ut-case__sheethead">
          <IconPage size={18} />
          <span className="ut-small">{surfaced ? `Confluence, ${model.pageSpace} space` : 'New Confluence page'}</span>
          {surfaced && (
            <a className="ut-case__open" href="#page" onClick={(e) => e.preventDefault()}>
              Open page <IconOpen size={16} />
            </a>
          )}
        </header>
        <h4 className="ut-case__doctitle">{model.pageTitle}</h4>
        <p className="ut-case__lede">
          {area.name} lost {fmtHours(area.lostHours)} hours to bugs, incidents and reopened work in {periodLabel}. Features here take {area.featureTax.toFixed(1)} times the product median. The rework below pays back in about {paybackWeeks} weeks.
        </p>
        <table className="ut-case__table">
          <tbody>
            {(['bug', 'incident', 'reopened'] as const).map((k) => (
              <tr key={k}>
                <th scope="row">{KIND_LABEL[k].many}</th>
                <td>{area.issues.filter((i) => i.kind === k).length}</td>
                <td className="ut-fig-s">{fmtHours(area.byKind[k])} h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
      <article className="ut-sheet ut-case__epic" data-failed={epicFailed || undefined} aria-label="Jira epic">
        <span className="ut-case__stack" aria-hidden />
        <span className="ut-case__stack ut-case__stack--2" aria-hidden />
        <header className="ut-case__sheethead">
          <IconEpic size={18} />
          <span className="ut-small">{surfaced && !epicFailed ? model.epic.key : 'New epic'}</span>
          {surfaced && !epicFailed && (
            <a className="ut-case__open" href="#epic" onClick={(e) => e.preventDefault()}>
              Open epic <IconOpen size={16} />
            </a>
          )}
        </header>
        <h4 className="ut-case__doctitle">{model.epic.summary}</h4>
        <ol className="ut-case__stories">
          {model.stories.map((s) => (
            <li key={s.key}>
              <span className="ut-case__skey">{surfaced && !epicFailed ? s.key : 'Story'}</span>
              <span className="ut-case__ssum">{s.summary}</span>
              <span className="ut-fig-s">{fmtHours(s.hours)} h</span>
            </li>
          ))}
        </ol>
      </article>
    </div>
    </div>
  );
}

/* Real stages of the build, shown while they happen. */
export function CaseStages({ current, failedAt }: { current: number; failedAt?: number }) {
  return (
    <ol className="ut-stages" aria-live="polite">
      {CASE_STAGES.map((s, i) => {
        const st = failedAt === i ? 'failed' : i < current ? 'done' : i === current ? 'now' : 'wait';
        return (
          <li key={s} className="ut-stage" data-st={st}>
            <span className="ut-stage__mark" aria-hidden>
              {st === 'done' && <IconCheck size={16} />}
              {st === 'failed' && <IconAlert size={16} />}
            </span>
            <span>{s}</span>
            {st === 'failed' && <span className="ut-small ut-stage__why">Jira refused: no permission to create epics in PAY</span>}
          </li>
        );
      })}
    </ol>
  );
}

/* The check after: weekly depth before and after the rework, and a plain verdict. */
export function PaybackCheck({
  areaName, before, after, reworkDone, reworkHours, verdict, children,
}: {
  areaName: string; before: number[]; after: number[]; reworkDone: string; reworkHours: number;
  verdict: 'paying' | 'early' | 'not'; children?: ReactNode;
}) {
  const all = [...before, ...after];
  const max = Math.max(...all) * 1.15;
  const avg = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
  const b = avg(before);
  const a = after.length ? avg(after) : 0;
  const W = 100 / (all.length + 1);
  const y = (h: number) => `${(h / max) * 100}%`;
  return (
    <div className="ut-check" data-verdict={verdict}>
      <div className="ut-check__plot" role="img" aria-label={`${areaName}: ${b.toFixed(1)} hours a week lost before the rework, ${a.toFixed(1)} after`}>
        <div className="ut-check__surface" />
        {all.map((h, i) => {
          const isAfter = i >= before.length;
          const left = (i + (isAfter ? 1 : 0)) * W;
          return <span key={i} className="ut-check__week" data-after={isAfter || undefined} style={{ left: `${left}%`, width: `${W}%`, height: y(h) }} />;
        })}
        <span className="ut-check__rework" style={{ left: `${before.length * W}%`, width: `${W}%` }}>
          <span className="ut-small">Rework done {reworkDone}</span>
        </span>
        <span className="ut-check__avg" style={{ left: 0, width: `${before.length * W}%`, top: y(b) }}>
          <span className="ut-fig-s">{b.toFixed(1)} h a week</span>
        </span>
        {after.length > 0 && (
          <span className="ut-check__avg ut-check__avg--after" style={{ left: `${(before.length + 1) * W}%`, width: `${after.length * W}%`, top: y(a) }}>
            <span className="ut-fig-s">{a.toFixed(1)} h a week</span>
          </span>
        )}
      </div>
      <p className="ut-small ut-check__foot">
        Each column is one week of hours lost in {areaName}. The rework took {reworkHours} hours.
      </p>
      {children}
    </div>
  );
}
