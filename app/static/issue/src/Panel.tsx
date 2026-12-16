import { EXAMPLE_AS_OF } from '../../../src/sample/clock';
// The warning on an issue (jira:issueContext): the right column of the issue view, about 320 to 400 px wide.
// Costly area: one figure, the weeks it was lost in, why it matters, the closest past bugs, the way into Undertow.
// Typical area: one calm sentence. Everything else is a state with its reason in words.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Figure, IconAlert, IconInfo, IssueKey, Notice, TextLink } from '@kit';
import type { ApiResponse } from '@contract';
import type { AreaResult, Receipt } from '@engine-types';
import { areaQuestion, issueQuestion } from '../../../src/agent/questions';
import { hours, ordinal, pct, similarWords, times } from '../../../src/issue';
import { getIssueContext } from './client';
import { askUndertow, goTo, openInUndertow, openIssue, readHost } from './host';
import type { Host } from './host';
import type { PanelView } from './view';
import { WeekStrip } from './WeekStrip';
import './panel.css';

type Load = { status: 'loading' } | { status: 'done'; res: ApiResponse<PanelView> };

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
        if (!h.issueKey) return setLoad({ status: 'done', res: { ok: false, error: { code: 'INTERNAL', message: 'Jira did not say which issue this is.', retryable: false } } });
        const res = await getIssueContext(h.issueKey);
        if (live) setLoad({ status: 'done', res });
      })
      .catch(() => live && setLoad({ status: 'done', res: { ok: false, error: { code: 'INTERNAL', message: 'Undertow could not read this issue’s page.', retryable: true } } }));
    return () => {
      live = false;
    };
  }, [attempt]);

  return (
    <div className="ut-issue">
      {load.status === 'loading' || !host ? (
        <Reading issueKey={host?.issueKey} />
      ) : load.res.ok ? (
        <Body view={load.res.data} host={host} />
      ) : (
        <Problem error={load.res.error} host={host} retry={() => setAttempt((n) => n + 1)} />
      )}
    </div>
  );
}

/* ---------- loading: the real step, over the empty strip ---------- */
function Reading({ issueKey }: { issueKey?: string }) {
  return (
    <div className="ut-issue__stack" aria-busy>
      <div className="ut-issue__strip ut-issue__strip--waiting" aria-hidden>
        <span className="ut-check__surface" />
      </div>
      <p className="ut-small" role="status">
        {issueKey ? `Looking up the area of ${issueKey}` : 'Reading this issue'}
      </p>
    </div>
  );
}

/* ---------- failures, each with what it means for the person ---------- */
function Problem({ error, host, retry }: { error: { code: string; message: string; retryable: boolean }; host: Host; retry: () => void }) {
  const open = openInUndertow(host, '/');
  const openBtn = <Button variant="secondary" wide onClick={() => open && goTo(open)}>Open Undertow</Button>;
  switch (error.code) {
    case 'FORBIDDEN':
      return <Notice icon={<IconInfo size={20} />} title="Undertow shows nothing for this issue">{error.message} Ask a Jira admin for access to the projects the numbers cover.</Notice>;
    case 'NOT_SYNCED':
    case 'NOT_CONFIGURED':
      return (
        <div className="ut-issue__stack">
          <Notice icon={<IconInfo size={20} />} title="Undertow has not read your Jira yet">
            The first read takes a few minutes. When it is done, this panel shows what the area of an issue has cost.
          </Notice>
          {openBtn}
        </div>
      );
    default:
      return (
        <div className="ut-issue__stack">
          <Notice tone="problem" icon={<IconAlert size={20} />} title="Undertow could not load this panel">
            {error.message}
          </Notice>
          {error.retryable && (
            <Button variant="secondary" wide onClick={retry}>
              Try again
            </Button>
          )}
        </div>
      );
  }
}

/* ---------- the answer ---------- */
function periodPhrase(v: PanelView, a: AreaResult): string {
  if (v.period) return v.period.key.startsWith('last-') ? `in the ${v.period.label.toLowerCase()}` : `in ${v.period.label}`;
  return `in the last ${a.weekly.length} weeks`;
}

function Body({ view, host }: { view: PanelView; host: Host }) {
  const a = view.area;
  if (!a) return <NoArea host={host} />;
  return view.warn ? <Costly view={view} a={a} host={host} /> : <Typical view={view} a={a} host={host} />;
}

function NoArea({ host }: { host: Host }) {
  const open = openInUndertow(host, '/settings');
  return (
    <div className="ut-issue__stack">
      <Notice icon={<IconInfo size={20} />} title="No numbers for this issue yet">
        Undertow has not placed it in a product area. Its project may be outside the ones Undertow reads, it may have no component, or the first read of your Jira may still be running.
      </Notice>
      <TextLink href={open} onClick={open ? () => goTo(open) : undefined}>
        Choose how areas are defined
      </TextLink>
    </div>
  );
}

function SampleNote({ view }: { view: PanelView }) {
  if (view.dataset !== 'sample') return null;
  return <p className="ut-small">Quayside sample project in Jira.</p>;
}

function Costly({ view, a, host }: { view: PanelView; a: AreaResult; host: Host }) {
  const name = a.area.name;
  const when = periodPhrase(view, a);
  const excess = a.featureTax.excess.hours;
  const fixes = a.unplanned.total.hours;
  const t = a.featureTax;
  const areaLink = openInUndertow(host, `/area/${encodeURIComponent(a.area.id)}?dataset=${view.dataset}${view.period ? `&period=${encodeURIComponent(view.period.key)}` : ''}`);
  const ratio = view.typicalLeakShare && view.typicalLeakShare > 0 ? a.leakShare / view.typicalLeakShare : undefined;
  return (
    <div className="ut-issue__stack">
      <section className="ut-issue__lead" aria-label={`${name} has ${hours(a.leak.hours)} combined hours`}>
        <Figure
          size="l"
          value={a.leak.hours}
          format={hours}
          caption={`${excess > 0 ? "Fixes + estimated feature gap" : "Fixes"} in ${name} ${when}`}
          loggedShare={a.leak.loggedShare}
        />
      </section>

      <WeekStrip weeks={a.weekly} areaName={name} now={import.meta.env.DEV ? Date.parse(EXAMPLE_AS_OF) : undefined} />

      <details className="ut-issue__why">
        <summary>How the hours compare</summary>
        {view.rank > 0 && (
          <p className="ut-label ut-issue__rank">
            {view.rank === 1 ? 'The costliest' : `The ${ordinal(view.rank)} costliest`}
            {view.areaCount ? ` of ${view.areaCount} areas` : ' area'}
          </p>
        )}

        <p className="ut-body">
          {pct(a.leakShare)} of the hours worked in {name} went to fixes and slower features
          {ratio && ratio >= 1.05 ? `, ${times(ratio)} the typical area’s ${pct(view.typicalLeakShare ?? 0)}` : ''}.
        </p>
        <p className="ut-small">
          {hours(fixes)} h to bugs, incidents and reopened work{excess > 0 ? `, ${hours(excess)} h above typical feature effort elsewhere (estimate)` : ''}.
        </p>
        {t.status === 'clear' && t.multiplier !== undefined && (
          <p className="ut-small ut-issue__tax">
            Features here take {times(t.multiplier)} as long as elsewhere in the product
            {t.low !== undefined && t.high !== undefined ? `, likely ${t.low.toFixed(1)} to ${t.high.toFixed(1)} times` : ''}.
          </p>
        )}
      </details>

      <Similar similar={view.similar} area={name} issueKey={host.issueKey} />

      <footer className="ut-issue__actions">
        <Button variant="secondary" wide onClick={() => askUndertow(areaQuestion(name, view.period?.key, view.period?.label))}>
          Ask Rovo about {name}
        </Button>
        <TextLink href={areaLink} onClick={areaLink ? () => goTo(areaLink) : undefined}>
          Open {name} in Undertow
        </TextLink>
      </footer>
      <SampleNote view={view} />
    </div>
  );
}

function Similar({ similar, area, issueKey }: { similar: Receipt[]; area: string; issueKey: string }) {
  const total = similar.reduce((t, r) => t + r.hours, 0);
  return (
    <section className="ut-issue__similar" aria-labelledby="ut-sim">
      <header className="ut-issue__band">
        <h3 className="ut-label" id="ut-sim">
          Similar past bugs
        </h3>
        {similar.length > 1 && total > 0 && <span className="ut-fig-s">{hours(total)} h together</span>}
      </header>
      {similar.length === 0 ? (
        <p className="ut-small ut-issue__none">No past bug in {area} reads like this one.</p>
      ) : (
        <>
          <ol className="ut-issue__list">
            {similar.map((r) => (
              <li key={r.issueKey}>
                <span className="ut-issue__row1">
                  <IssueKey k={r.issueKey} href={`/browse/${r.issueKey}`} onOpen={() => openIssue(r.issueKey)} />
                  <Hours r={r} />
                </span>
                <span className="ut-issue__sum">{r.summary}</span>

              </li>
            ))}
          </ol>
          <details className="ut-issue__why">
            <summary>Why these bugs match</summary>
            {similar.map(r => <p key={r.issueKey}>{r.issueKey} <Words reason={r.reason} /></p>)}
            <TextLink onClick={() => askUndertow(issueQuestion(issueKey))}>Find similar bugs in Rovo</TextLink>
          </details>
        </>
      )}
    </section>
  );
}

function Hours({ r }: { r: Receipt }): ReactNode {
  if (r.hours <= 0) return <span className="ut-small">no time logged</span>;
  return (
    <span className="ut-figure__num ut-fig-m" data-estimated={r.hoursSource === 'estimate' || undefined} title={r.hoursSource === 'estimate' ? 'Estimated from time in status' : 'Hours from worklogs'}>
      {hours(r.hours)}
      <span className="ut-figure__unit">h</span>
    </span>
  );
}

function Words({ reason }: { reason: string }) {
  const w = similarWords(reason).words;
  if (!w.length) return null;
  return <span className="ut-issue__words">same words: {w.join(', ')}</span>;
}

/* ---------- a typical area: nothing to warn about, said once ---------- */
function Typical({ view, a, host }: { view: PanelView; a: AreaResult; host: Host }) {
  const name = a.area.name;
  const link = openInUndertow(host, `/area/${encodeURIComponent(a.area.id)}?dataset=${view.dataset}${view.period ? `&period=${encodeURIComponent(view.period.key)}` : ''}`);
  const typical = view.typicalLeakShare;
  return (
    <div className="ut-issue__stack">
      <section className="ut-issue__lead">
        <Figure size="m" value={a.leak.hours} format={hours} caption={`Fixes and estimated feature gap in ${name} ${periodPhrase(view, a)}`} loggedShare={a.leak.hours > 0 ? a.leak.loggedShare : undefined} />
      </section>
      <p className="ut-body">
        That is {pct(a.leakShare)} of the hours worked there
        {typical !== undefined && typical > 0 ? `; the typical area loses ${pct(typical)}` : ''}. Nothing here stands out.
      </p>
      <TextLink href={link} onClick={link ? () => goTo(link) : undefined}>
        Open {name} in Undertow
      </TextLink>
      <SampleNote view={view} />
    </div>
  );
}
