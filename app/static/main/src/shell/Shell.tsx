import { EXAMPLE_AS_OF } from '../../../../src/sample/clock';
// The global page: history, the frame above every screen, whose data and which period, and the route below it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { router } from '@forge/bridge';
import { Button, IconSettings, Logo, PeriodPicker, Segmented, Sounding } from '@kit';
import type { IssueKeyLink } from '@kit';
import type { Overview } from '@contract';
import type { DatasetId, PeriodKey } from '@engine-types';
import { inJira } from '../api/client';
import { SAMPLE_NAME } from '../api/adapter';
import { useCall } from '../api/useCall';
import { createHistory } from './history';
import type { Hist, Loc } from './history';
import { PATHS, ShellContext, useShell } from './context';
import type { Shell as ShellApi } from './context';
import { periodChoices, validPeriod } from './periods';
import { fill, resolve } from './routes';
import './shell.css';

const SAMPLE_KEY_NOTE = `${SAMPLE_NAME} is a sample: its issues live inside Undertow until you put the sample into your Jira`;

function defaultDataset(o: Overview): DatasetId {
  const site = o.datasets.site;
  return site.configured && (site.lastSyncAt || site.job) ? 'site' : 'sample';
}

export function App() {
  const [hist, setHist] = useState<Hist | null>(null);
  const [loc, setLoc] = useState<Loc | null>(null);
  const [now] = useState(() => new Date().toISOString());
  const ov = useCall('getOverview', undefined);

  useEffect(() => {
    let off: (() => void) | undefined;
    let active = true;
    createHistory().then((h) => {
      if (!active) return;
      setHist(h);
      setLoc(h.location);
      off = h.listen(setLoc);
    });
    return () => { active = false; off?.(); };
  }, []);

  if (!hist || !loc || ov.status === 'loading') return <Opening />;
  if (ov.status === 'error')
    return (
      <Frame>
        <main className="ut-page">
          <section className="ut-shell__problem">
            <h1 className="ut-display">Undertow could not open</h1>
            <p className="ut-lead-text">{ov.error.message} Your settings and maps are safe.</p>
            <Button variant="secondary" onClick={() => ov.reload()}>Try again</Button>
          </section>
          <div className="ut-shell__opening">
            <Sounding areas={[]} orientation="across" state="empty" height={220} empty={null} />
          </div>
        </main>
      </Frame>
    );
  return <Routed hist={hist} loc={loc} overview={ov.data} refresh={() => ov.reload(true)} now={now} />;
}

function Routed({ hist, loc, overview, refresh, now: liveNow }: { hist: Hist; loc: Loc; overview: Overview; refresh: () => void; now: string }) {
  const query = useMemo(() => new URLSearchParams(loc.search), [loc.search]);
  const qd = query.get('dataset');
  const dataset: DatasetId = qd === 'site' || qd === 'sample' ? qd : defaultDataset(overview);
  const now = loc.pathname !== PATHS.settings && loc.pathname !== PATHS.start && dataset === 'sample' && overview.datasets.sample.source === 'bundled' ? EXAMPLE_AS_OF : liveNow;
  const period: PeriodKey = validPeriod(query.get('period')) ?? validPeriod(overview.settings.defaultPeriod) ?? 'last-90d';
  const periods = useMemo(() => {
    const list = periodChoices(now);
    if (!list.some((p) => p.id === period)) list.push({ id: period, label: 'Chosen period', range: period.replace('custom:', '').replace('_', ' – ') });
    return list;
  }, [now, period]);

  const withState = useCallback(
    (path: string, over: { dataset?: DatasetId; period?: PeriodKey } = {}) => {
      const [p, s] = path.split('?');
      const q = new URLSearchParams(s ?? '');
      if (!q.has('dataset')) q.set('dataset', over.dataset ?? dataset);
      if (!q.has('period')) q.set('period', over.period ?? period);
      return `${p || '/'}?${q.toString()}`;
    },
    [dataset, period],
  );

  const navigate = useCallback((path: string, opts?: { replace?: boolean }) => {
    const to = withState(path);
    if (opts?.replace) hist.replace(to);
    else hist.push(to);
    window.scrollTo?.({ top: 0 });
  }, [hist, withState]);

  const shell: ShellApi = {
    pathname: loc.pathname,
    query,
    navigate,
    link: (path) => (inJira ? withState(path) : `#${withState(path)}`),
    dataset,
    setDataset: (d) => hist.push(withState(PATHS.map, { dataset: d })),
    period,
    setPeriod: (p) => hist.push(withState(`${loc.pathname}`, { period: p })),
    periods,
    overview,
    refreshOverview: refresh,
    now,
    issueLink: (key): IssueKeyLink => {
      if (dataset === 'sample' && overview.datasets.sample.source === 'bundled') return { plain: true, note: SAMPLE_KEY_NOTE };
      if (inJira) return { href: `/browse/${key}`, onOpen: () => void router.open(`/browse/${key}`) };
      return { href: `#${key}` };
    },
    has: (path) => resolve(path.split('?')[0] ?? path) !== null,
  };

  const found = resolve(loc.pathname);
  let body: ReactNode;
  if (!found) body = <NotFound onMap={() => navigate(PATHS.map)} />;
  else {
    const screen = found.route.render({ params: found.params });
    const under = found.route.backdrop ? resolve(fill(found.route.backdrop, found.params)) : null;
    body = under ? (
      <>
        {under.route.render({ params: under.params })}
        {screen}
      </>
    ) : (
      screen
    );
  }

  return (
    <ShellContext.Provider value={shell}>
      {found?.route.bare ? body : <Frame tools={<Tools />} onHome={() => navigate(PATHS.map)}>{body}</Frame>}
    </ShellContext.Provider>
  );
}

function Frame({ tools, onHome, children }: { tools?: ReactNode; onHome?: () => void; children: ReactNode }) {
  return (
    <div className="ut-shell">
      <header className="ut-shell__bar">
        <a
          className="ut-shell__home"
          href="#/"
          aria-label="Undertow, the map"
          onClick={(e) => {
            e.preventDefault();
            onHome?.();
          }}
        >
          <Logo height={22} />
        </a>
        {tools}
      </header>
      {children}
    </div>
  );
}

function Tools() {
  const s = useShell();
  return (
    <div className="ut-shell__tools">
      <nav aria-label="Undertow" className="ut-shell__links">
        {([['Map', PATHS.map], ['Cases', PATHS.cases], ['Tour', PATHS.start]] as const).map(([title, path]) =>
          <a key={path} href={s.link(path)} onClick={(e) => {e.preventDefault(); s.navigate(path);}}
            aria-current={s.pathname === path || (path === PATHS.cases && s.pathname.startsWith('/cases/')) ? 'page' : undefined}>
            {title}
          </a>)}
      </nav>
      <Segmented
        label="Whose issues"
        value={s.dataset}
        onChange={s.setDataset}
        options={[
          { id: 'sample', label: 'Sample' },
          { id: 'site', label: 'Your Jira' },
        ]}
      />
      <PeriodPicker options={s.periods} value={s.period} onChange={(id) => s.setPeriod(id as PeriodKey)} />
      <button className="ut-iconbtn ut-shell__settings" aria-label="Settings" onClick={() => s.navigate(PATHS.settings)}>
        <IconSettings />
      </button>
    </div>
  );
}

function Opening() {
  return (
    <Frame>
      <div className="ut-shell__opening">
        <Sounding areas={[]} orientation="across" state="loading" stage="Opening Undertow" height={220} />
      </div>
    </Frame>
  );
}

function NotFound({ onMap }: { onMap: () => void }) {
  return (
    <section className="ut-shell__missing">
      <h1 className="ut-title">There is nothing at this address in Undertow</h1>
      <p className="ut-body ut-quiet">The link may be from an older version of the app. The map of your areas is one click away.</p>
      <Button variant="secondary" onClick={onMap}>Open the map</Button>
    </section>
  );
}
