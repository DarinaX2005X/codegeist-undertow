// Rework cases: every case of the dataset with its state in words and in hours, the ones that need a person first
// (rework not marked done, still measuring), then the verdicts. Each row carries the case's trench in small.
import { useMemo } from 'react';
import { Button, Sounding } from '@kit';
import type { ReworkCase } from '@engine-types';
import { dateText, fmtH } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { SAMPLE_NAME } from '../api/adapter';

import { VERDICT_WORD, buildPhase, hoursBalance, pct, verdictLead } from './words';
import './cases.css';

const RANK: Record<ReworkCase['verdict']['state'], number> = { waiting: 0, measuring: 1, no_improvement: 2, not_clear: 3, paid_off: 4 };

export function CasesScreen() {
  const s = useShell();
  const list = useCall('listCases', { dataset: s.dataset });
  const map = useCall('getMap', { dataset: s.dataset, period: s.period });
  const worst = map.status === 'ok' ? [...map.data.areas].filter((a) => a.area.source !== 'none').sort((a, b) => b.leak.hours - a.leak.hours)[0] : undefined;
  const cases = useMemo(
    () => (list.status === 'ok' ? [...list.data].sort((a, b) => RANK[a.verdict.state] - RANK[b.verdict.state] || b.createdAt.localeCompare(a.createdAt)) : []),
    [list.status, list.data],
  );
  const sample = s.dataset === 'sample';

  const measured = cases.filter((c) => c.verdict.afterShare !== undefined && buildPhase(c) === 'built');
  const covered = measured.filter((c) => c.verdict.state === 'paid_off').length;
  return (
    <main className="ut-page uc-list" aria-labelledby="uc-list-title">
      <section className="uc-list__lead ut-gutter">
        <div>
          <p className="uc-kicker">{sample ? SAMPLE_NAME + ' · Sample' : 'Your Jira'} · Payback review</p>
          <h1 className="ut-display" id="uc-list-title">Rework cases</h1>
          <p className="ut-lead-text">Which fixes recovered the hours they cost?</p>
        </div>
        {measured.length > 0 && <div className="uc-list__count">
          <b>{covered}<small> / {measured.length}</small></b>
          <span className="ut-small">confirmed paybacks among cases with data</span>
        </div>}
      </section>
      <div className="ut-gutter">
        {list.status === 'loading' && <Sounding areas={[]} orientation="across" state="loading" stage="Reading the cases" height={180} />}
        {list.status === 'error' && <p className="ut-body ut-quiet">{list.error.message}</p>}
        {list.status === 'ok' && !cases.length && (
          <div className="uc-list__empty">
            <p className="ut-body">No case yet. A case starts from an area: Undertow groups its costly issues into rework stories and works out when the rework pays back.</p>
            {worst && worst.leak.hours > 0 && (
              <Button variant="primary" onClick={() => s.navigate(PATHS.buildCase(worst.area.id))}>
                Build the case for {worst.area.name}
              </Button>
            )}
          </div>
        )}
        {cases.length > 0 && (
          <>
          <div className="uc-list__head uc-kicker" aria-hidden>
            <span>Area / epic</span>
            <span>Lost time · before and after</span>
            <span>Hours back / cost</span>
            <span>Coverage</span>
          </div>
          <ol className="uc-rows">
            {cases.map((c) => (
              <CaseRow key={c.caseId} c={c} />
            ))}
          </ol>
          </>
        )}
      </div>
    </main>
  );
}

/* Hours back against hours spent, the case's verdict in one glance: a land bar for the cost, the water won back over it. */
function RowHours({ c }: { c: ReworkCase }) {
  const s = useShell();
  const b = hoursBalance(c, s.now);
  if (!b || c.verdict.state === 'waiting')
    return (
      <span className="uc-rowh" data-waiting>
        <span className="uc-rowh__fig">
          <span className="ut-fig-m">{fmtH(c.plan.costHours)}</span>
          <span className="ut-figure__unit"> h planned</span>
        </span>
        <span className="uc-rowh__bar" aria-hidden>
          <span className="uc-rowh__cost" />
        </span>
      </span>
    );
  return (
    <span className="uc-rowh">
      <span className="uc-rowh__fig">
        <span className="ut-fig-m">{fmtH(b.back)}</span>
        <span className="ut-figure__unit"> of {fmtH(b.cost)} h back</span>
      </span>
      <span className="uc-rowh__bar" aria-hidden>
        <span className="uc-rowh__cost" />
        <span className="uc-rowh__back" style={{ width: `${Math.min(100, b.share * 100)}%` }} />
      </span>
    </span>
  );
}

function CaseRow({ c }: { c: ReworkCase }) {
  const s = useShell();
  const phase = buildPhase(c);
  const word = phase === 'building' ? 'Being built' : phase === 'failed' ? 'Build stopped' : phase === 'half' ? 'Page missing' : VERDICT_WORD[c.verdict.state];
  const b = hoursBalance(c, s.now);
  const v = c.verdict;
  const go = () => s.navigate(PATHS.case(c.caseId));
  return (
    <li className="uc-row" data-verdict={c.verdict.state}>
      <button className="uc-row__btn" onClick={go} aria-label={`${c.areaName}: ${word}. Open the case`}>
        <span className="uc-row__what">
          <span className="ut-heading">{c.areaName}</span>
          <span className="ut-small">{c.epicKey ?? 'Draft'} · {dateText(c.createdAt)}</span>
          <span className="ut-label uc-row__word">{word}</span>
        </span>
        <span className="uc-row__what">
          <span className="uc-list__change">
            <span className="ut-fig-m">{pct(v.beforeShare)}</span>
            <span className="ut-small">before</span>
            <span className="ut-fig-m">{v.afterShare !== undefined ? pct(v.afterShare) : '—'}</span>
            <span className="ut-small">after</span>
          </span>
          <span className="ut-small">{phase === 'built' ? verdictLead(c, s.now, false) : phase === 'half' ? c.pageError : 'Open the case to see where it stands.'}</span>
        </span>
        <RowHours c={c} />
        <span className="uc-row__coverage ut-fig-l">{b && b.cost > 0 ? pct(b.share) : '—'}</span>
      </button>
    </li>
  );
}
