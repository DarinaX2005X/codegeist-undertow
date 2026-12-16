// The case macro (Confluence): the verdict of a rework case, live. A VP reads it weeks after the page was written:
// what the rework did to the leak, and how many engineering hours it has given back against what it cost.
import { useEffect, useState } from 'react';
import { Button, IconAlert, IconInfo, Logo, Notice, TextLink, Figure } from '@kit';
import type { ApiResponse } from '@contract';
import type { ReworkCase } from '@engine-types';
import { buildProblem, day, dayYear, hours, splitSentence, verdictHeadline, windowEnd } from '../../../src/issue';
import { getCase } from './client';
import { open, readHost } from './host';
import type { Host } from './host';
import { CheckPlot } from './CheckPlot';
import { Gauge } from './Gauge';
import './macro.css';

type Load = { status: 'loading' } | { status: 'done'; res: ApiResponse<ReworkCase> | null };

export function App() {
  const [host, setHost] = useState<Host | null>(null);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoad({ status: 'loading' });
    readHost()
      .then(async (h) => {
        if (!live) return;
        setHost(h);
        if (!h.caseId) return setLoad({ status: 'done', res: null });
        const res = await getCase(h.caseId);
        if (live) setLoad({ status: 'done', res });
      })
      .catch(() => live && setLoad({ status: 'done', res: { ok: false, error: { code: 'INTERNAL', message: 'Undertow could not read this macro’s settings.', retryable: true } } }));
    return () => {
      live = false;
    };
  }, [attempt]);

  return (
    <article className="ut-macro ut-sheet">
      {load.status === 'loading' || !host ? <Reading /> : load.res === null ? <Inert title="This block has no case" text="It was placed without a case. Undertow places it for you when it builds a case page; open Undertow to build one." host={host} /> : load.res.ok ? <Case c={load.res.data} host={host} /> : <Failed error={load.res.error} host={host} retry={() => setAttempt((n) => n + 1)} />}
    </article>
  );
}

function Header({ host, path }: { host: Host; path?: string }) {
  const url = host.appBase && path !== undefined ? `${host.appBase}${path}` : undefined;
  return (
    <header className="ut-macro__head">
      <Logo height={18} />
      {url && (
        <TextLink href={url} external onClick={() => open(url)}>
          Open in Undertow
        </TextLink>
      )}
    </header>
  );
}

function Reading() {
  return (
    <div className="ut-macro__body" aria-busy>
      <Header host={{}} />
      <div className="ut-check__plot ut-macro__plotbox ut-macro__plotbox--waiting" aria-hidden>
        <span className="ut-check__surface" />
      </div>
      <p className="ut-small" role="status">Reading the case from Undertow</p>
    </div>
  );
}

function Inert({ title, text, host, tone = 'info' }: { title: string; text: string; host: Host; tone?: 'info' | 'problem' }) {
  return (
    <div className="ut-macro__body">
      <Header host={host} path="/" />
      <Notice tone={tone} icon={tone === 'problem' ? <IconAlert size={20} /> : <IconInfo size={20} />} title={title}>
        {text}
      </Notice>
    </div>
  );
}

function Failed({ error, host, retry }: { error: { code: string; message: string; retryable: boolean }; host: Host; retry: () => void }) {
  if (error.code === 'INVALID_INPUT') return <Inert title="This case no longer exists in Undertow" text="It was removed, so there is nothing to measure here. The rest of this page stays as it was written." host={host} />;
  if (error.code === 'FORBIDDEN') return <Inert title="Undertow shows nothing here for you" text={`${error.message} Ask a Jira admin for access to the projects the case covers.`} host={host} />;
  return (
    <div className="ut-macro__body">
      <Header host={host} path="/" />
      <Notice tone="problem" icon={<IconAlert size={20} />} title="Undertow could not load this case" action={error.retryable ? <Button variant="secondary" onClick={retry}>Try again</Button> : undefined}>
        {error.message} The page itself is not affected.
      </Notice>
    </div>
  );
}

function paybackWords(p: { low: number; high: number }): string {
  const lo = Math.max(1, Math.round(p.low));
  const hi = Math.round(p.high);
  if (hi > 52) return `${lo} weeks or more`;
  return lo === hi ? `${lo} weeks` : `${lo} to ${hi} weeks`;
}

const BUILDING: ReworkCase['state'][] = ['draft', 'epic_created', 'stories_created', 'links_created'];

function Case({ c, host }: { c: ReworkCase; host: Host }) {
  if (BUILDING.includes(c.state))
    return <Inert title="Undertow is still building this case" text="The verdict appears here once the rework epic is done and the weeks after it can be compared with the weeks before." host={host} />;
  if (c.state === 'failed') {
    const epicUrl = c.epicKey && host.siteUrl ? `${host.siteUrl}/browse/${c.epicKey}` : undefined;
    return (
      <div className="ut-macro__body">
        <Header host={host} path={`/cases/${encodeURIComponent(c.caseId)}?dataset=${c.dataset}`} />
        <Notice tone="problem" icon={<IconAlert size={20} />} title="The case did not finish building">
          {buildProblem(c)} Open the case in Undertow to try again; nothing is created twice.
        </Notice>
        {epicUrl && c.epicKey && (
          <TextLink href={epicUrl} external onClick={() => open(epicUrl)}>
            Open epic {c.epicKey}
          </TextLink>
        )}
      </div>
    );
  }
  const v = c.verdict;
  const area = c.areaName;
  const { main, caveat } = splitSentence(v.sentence);
  const problem = buildProblem(c);
  const waiting = v.state === 'waiting';
  const cost = v.actualCostHours ?? c.plan.costHours;
  const logged = !waiting && c.actualCostHours !== undefined && c.actualCostHours > 0;
  const back = v.realisedSavingsHours ?? 0;
  const pay = c.plan.paybackWeeks;
  const check = c.reworkDoneAt ? windowEnd(c.reworkDoneAt, v.windowWeeks) : undefined;
  const epic = c.epicKey && host.siteUrl ? `${host.siteUrl}/browse/${c.epicKey}` : undefined;
  return (
    <div className="ut-macro__body" data-state={v.state}>
      <Header host={host} path={`/cases/${encodeURIComponent(c.caseId)}?dataset=${c.dataset}`} />

      {problem && (
        <Notice tone="problem" icon={<IconAlert size={20} />} title="The case did not finish building">
          {problem}
        </Notice>
      )}

      <section className="ut-macro__lead">
        <h2 className="ut-display ut-macro__verdict">{verdictHeadline(v.state, area, v.weeksAfter, v.windowWeeks)}</h2>
        <p className="ut-lead ut-macro__sentence">{main}</p>
      </section>

      <div className="ut-macro__grid">
        <CheckPlot c={c} />

        <section className="ut-macro__ledger" aria-label="Hours back against hours it cost">
          {waiting ? (
            <Figure size="l" value={cost} format={hours} caption="planned cost of the rework, to be paid back by the hours the area stops losing" />
          ) : (
            <>
              <Figure size="xl" value={Math.max(0, back)} format={hours} caption={`estimated back, against the ${hours(cost)}\u00a0h the rework cost`} />
              <Gauge back={back} cost={cost} />
            </>
          )}
          <p className="ut-small">
            {logged ? 'The cost is the hours logged on the epic and its stories.' : waiting ? 'Hours logged on the epic replace the estimate once work starts.' : 'No hours are logged on the epic yet, so the cost shown is the planned one.'}
            {pay ? ` Planned payback: ${paybackWords(pay)} after the rework is done.` : ''}
          </p>
        </section>
      </div>

      {caveat && (
        <Notice icon={<IconInfo size={20} />} title="Less reliable comparison">
          {caveat}
        </Notice>
      )}

      <footer className="ut-macro__foot">
        <p className="ut-small">
          {waiting
            ? 'Workload or issue mix could also explain the change.'
            : `${v.state === 'measuring' && check ? `The comparison closes on ${dayYear(check)}, after ${v.windowWeeks} full weeks. ` : `Compared over ${v.windowWeeks} weeks after the rework${c.reworkDoneAt ? `, since ${day(c.reworkDoneAt)}` : ''}. `}Workload or issue mix could also explain the change.`}
        </p>
        {epic && c.epicKey && (
          <TextLink href={epic} external onClick={() => open(epic)}>
            Open epic {c.epicKey}
          </TextLink>
        )}
      </footer>
    </div>
  );
}
