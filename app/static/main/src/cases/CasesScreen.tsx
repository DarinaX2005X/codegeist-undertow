// Rework cases: every case of the dataset with its state in words and in hours, the ones that need a person first
// (rework not marked done, still measuring), then the verdicts. Each row carries the case's trench in small.
import { useMemo } from 'react';
import { Button, Sounding } from '@kit';
import type { ReworkCase } from '@engine-types';
import { dateText } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { SAMPLE_NAME } from '../api/adapter';
import { VerdictMark } from './CaseScreen';
import { VERDICT_WORD, buildPhase, hoursSentence } from './words';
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

  return (
    <main className="ut-page uc-list" aria-labelledby="uc-list-title">
      <section className="uc-list__lead ut-gutter">
        <h1 className="ut-title" id="uc-list-title">Rework cases{sample ? ` in ${SAMPLE_NAME}` : ''}</h1>
        <p className="ut-lead-text">
          Each case is an epic and a page built from an area’s lost hours. Weeks after the rework, Undertow tells you how many hours came back against the hours it cost.
        </p>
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
          <ol className="uc-rows">
            {cases.map((c) => (
              <CaseRow key={c.caseId} c={c} />
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}

function CaseRow({ c }: { c: ReworkCase }) {
  const s = useShell();
  const phase = buildPhase(c);
  const word = phase === 'building' ? 'Being built' : phase === 'failed' ? 'Not created' : phase === 'half' ? 'Page missing' : VERDICT_WORD[c.verdict.state];
  const go = () => s.navigate(PATHS.case(c.caseId));
  return (
    <li className="uc-row" data-verdict={c.verdict.state}>
      <button className="uc-row__btn" onClick={go} aria-label={`${c.areaName}: ${word}. Open the case`}>
        <VerdictMark c={c} size="l" />
        <span className="uc-row__what">
          <span className="uc-row__top">
            <span className="ut-heading">{c.areaName}</span>
            <span className="ut-label uc-row__word">{word}</span>
          </span>
          <span className="ut-body">{phase === 'built' ? hoursSentence(c, s.now) : phase === 'half' ? c.pageError : 'Open the case to see where it stands.'}</span>
          <span className="ut-small">
            Built {dateText(c.createdAt)}
            {c.epicKey ? `, epic ${c.epicKey}` : ''}
            {c.reworkDoneAt ? `, rework done ${dateText(c.reworkDoneAt)}` : ''}
          </span>
        </span>
      </button>
    </li>
  );
}
