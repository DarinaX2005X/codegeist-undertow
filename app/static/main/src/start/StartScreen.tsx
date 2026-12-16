// First run: a one-minute walk on the sample that the person performs (pick a trench, open what it is made of, see a
// rework's check after), then the two ways to real data: the sample as a real project in their Jira, and their own
// projects. Skippable; where they stopped is kept on this device.
import { useEffect, useMemo, useState } from 'react';
import { Bathymetry } from '../map/Bathymetry';
import { Button, IconCheck, IssueKey } from '@kit';
import type { ProjectInfo } from '@contract';
import type { Settings } from '@engine-types';
import { api } from '../api/client';
import { NO_AREA_ID, SAMPLE_NAME, fmtH, fmtWhole, inProductOrder, toKitArea } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { hoursBalance } from '../cases/words';
import { anchoredPeriod, isQuiet, lookbackToReach, n, useScope } from '../settings/scope';
import { SampleProject } from './SampleProject';
import '../settings/settings.css';
import './start.css';

const KEY = 'undertow.walk.v1';
type Step = 0 | 1 | 2 | 3;
const readStep = (): Step => {
  try {
    const v = Number(window.localStorage.getItem(KEY));
    return (v >= 0 && v <= 3 ? v : 0) as Step;
  } catch {
    return 0;
  }
};
const writeStep = (s: Step) => {
  try {
    window.localStorage.setItem(KEY, String(s));
  } catch {
    /* storage off: the walk simply starts again next time */
  }
};

export function StartScreen() {
  return (
    <main className="ut-page ust" aria-labelledby="ust-title">
      <header className="ust__lead ut-gutter">
        <h1 className="ut-display ust__title" id="ust-title">Read the rework map</h1>
        <p className="ut-lead-text">
          Explore a year of sample Jira history without creating a single issue.
        </p>
      </header>
      <div className="ust__grid ut-gutter">
        <Walk />
        <aside className="ust__yours" aria-label="Your own data">
          <section className="ust__block" aria-labelledby="ust-sample-h">
            <h2 className="ut-heading" id="ust-sample-h">Optional sample import</h2>
            <p className="ut-small">Import only if you want to create a real epic from the example. You can copy a proposal without importing.</p>
            <SampleProject compact primary />
          </section>
          <section className="ust__block" aria-labelledby="ust-mine-h">
            <h2 className="ut-heading" id="ust-mine-h">Analyse my Jira</h2>
            <Mine />
          </section>
        </aside>
      </div>
    </main>
  );
}

/* ---------- the walk ---------- */

function Walk() {
  const s = useShell();
  const map = useCall('getMap', { dataset: 'sample', period: 'last-90d' });
  const cases = useCall('listCases', { dataset: 'sample' });
  const [step, setStepRaw] = useState<Step>(readStep);
  const [picked, setPicked] = useState<string | undefined>();
  const setStep = (x: Step) => {
    setStepRaw(x);
    writeStep(x);
  };

  const areas = useMemo(
    () => (map.status === 'ok' ? inProductOrder(map.data.areas.filter((a) => a.area.id !== NO_AREA_ID).map((a) => toKitArea(a, null)), true) : []),
    [map.status, map.data],
  );
  const worst = map.status === 'ok' ? [...map.data.areas].filter((a) => a.area.id !== NO_AREA_ID).sort((a, b) => b.leak.hours - a.leak.hours)[0] : undefined;
  const sel = map.status === 'ok' ? map.data.areas.find((a) => a.area.id === picked) : undefined;
  const paid = cases.status === 'ok' ? cases.data.find((c) => c.verdict.state === 'paid_off') ?? cases.data.find(c => c.areaName === 'Checkout') ?? cases.data[0] : undefined;
  const balance = paid ? hoursBalance(paid, s.now) : null;

  useEffect(() => {
    if (step >= 1 && !picked && worst) setPicked(worst.area.id);
  }, [step, picked, worst]);

  const contributing = sel ? sel.leak.receipts.filter((item) => item.contribution > 0) : [];
  const top = contributing.sort((a, b) => b.contribution - a.contribution).slice(0, 3);
  const topSum = top.reduce((t, r) => t + r.contribution, 0);

  return (
    <section className="ust-walk ut-sheet" aria-labelledby="ust-walk-h" data-step={step}>
      <header className="ust-walk__head">
        <h2 className="ut-heading" id="ust-walk-h">A minute on {SAMPLE_NAME}</h2>
        <ol className="ust-walk__dots" aria-label="Steps">
          {[0, 1, 2].map((i) => (
            <li key={i} data-on={step >= i || undefined} aria-current={step === i ? 'step' : undefined}>
              <span className="ut-visually-hidden">Step {i + 1} of 3</span>
            </li>
          ))}
        </ol>
        {step < 3 ? (
          <Button variant="quiet" onClick={() => setStep(3)}>
            Skip the walk
          </Button>
        ) : (
          <Button variant="quiet" onClick={() => { setPicked(undefined); setStep(0); }}>
            Walk again
          </Button>
        )}
      </header>

      <div className="ust-walk__sea">
        {map.status === 'loading' ? <p className="ut-body">Preparing the sample…</p> : map.status === 'error' ? <p role="alert">{map.error.message}</p> :
          <Bathymetry tour areas={areas} selected={step>=1 ? picked ?? '' : ''} onPick={(id) => {setPicked(id); if (step===0) setStep(1);}}/>}
      </div>

      <div className="ust-walk__say" aria-live="polite">
        {step === 0 && (
          <>
            <p className="ut-body ust-walk__line">
              The figures combine fixes and estimated extra time on features in the last 90 days. <strong>Select the area with the highest total.</strong>
            </p>
          </>
        )}
        {step === 1 && sel && (
          <>
            <p className="ut-body ust-walk__line">
              {sel.area.name} accounted for <span className="ut-fig-m">{fmtH(sel.leak.hours)} h</span>. These issues contributed the most.
            </p>
            <ol className="ust-walk__issues">
              {top.map((r) => (
                <li key={r.issueKey}>
                  <IssueKey k={r.issueKey} plain />
                  <span className="ut-small ust-walk__sum">{r.summary}</span>
                  <span className="ut-fig-s">{fmtH(r.contribution)} h</span>
                </li>
              ))}
            </ol>
            <p className="ut-small">
              These account for {fmtH(topSum)} of the {fmtH(sel.leak.hours)} hours. The area page lists {contributing.length} contributing {contributing.length === 1 ? 'issue' : 'issues'}.{sel.area.id !== worst?.area.id ? ` The highest total belongs to ${worst?.area.name}.` : ''}
            </p>
            <div className="ust-walk__next">
              <Button variant="secondary" onClick={() => setStep(2)}>
                Check an earlier fix
              </Button>
            </div>
          </>
        )}
        {step === 2 && paid && (
          <>
            <p className="ut-body ust-walk__line">
              {SAMPLE_NAME} reworked {paid.areaName}. Undertow compared the weeks before and after. {balance ? `Estimated return so far is ${fmtH(balance.back)} h against ${fmtH(balance.cost)} h invested` : paid.verdict.sentence}.
            </p>
            <div className="ust-walk__next">
              <Button variant="secondary" onClick={() => s.navigate(PATHS.case(paid.caseId) + "?dataset=sample")}>
                See the result
              </Button>
              <Button variant="quiet" onClick={() => setStep(3)}>
                Finish the walk
              </Button>
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <p className="ut-body ust-walk__line">
              <IconCheck size={16} /> Now try changing the estimated cost of one story. Watch how the break-even point moves.
            </p>
            <div className="ust-walk__next">
              <Button variant="secondary" onClick={() => s.navigate(PATHS.map+"?dataset=sample&period=last-90d")}>
                Open the map
              </Button>
              {worst && (
                <Button variant="quiet" onClick={() => s.navigate(PATHS.buildCase(worst.area.id) + "?dataset=sample&period=last-90d")}>
                  See the case for {worst.area.name}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/* ---------- your own projects ---------- */

function Mine() {
  const s = useShell();
  const projects = useCall('listProjects', undefined);
  const [picked, setPicked] = useState<string[]>(s.overview.settings.projectKeys);
  const scope = useScope(picked, s.overview.settings.lookbackDays);
  const p = scope.status === 'ok' ? scope.data : null;
  const quiet = p && isQuiet(p, s.now) && p.lastActivity ? p.lastActivity : null;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list: ProjectInfo[] = projects.status === 'ok' ? projects.data.filter((x) => x.key !== (s.overview.datasets.sample.projectKey ?? 'TIDE')) : [];
  const toggle = (k: string) => setPicked((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]));

  const read = async () => {
    setPending(true);
    setError(null);
    const patch: Partial<Settings> = { projectKeys: picked };
    if (quiet) {
      patch.lookbackDays = lookbackToReach(quiet, s.now);
      patch.defaultPeriod = anchoredPeriod(quiet).key;
    }
    let r = await api('saveSettings', { patch, expectedVersion: s.overview.settings.version });
    if (!r.ok && r.error.code === 'VERSION_CONFLICT' && r.error.current) r = await api('saveSettings', { patch, expectedVersion: r.error.current.version });
    setPending(false);
    if (!r.ok) {
      setError(r.error.message);
      return;
    }
    s.refreshOverview();
    s.setDataset('site');
  };

  return (
    <div className="ust-mine">
      <p className="ut-small">Pick the projects to map. Undertow reads them as you, so only projects you can open are listed, and nothing is written to them.</p>
      {projects.status === 'loading' && <p className="ut-small">Reading the projects you can open</p>}
      {projects.status === 'error' && <p className="ut-field__error">Jira did not list your projects: {projects.error.message}</p>}
      {list.length > 0 && (
        <ul className="us-projects__list ust-mine__list">
          {list.slice(0, 6).map((x) => (
            <li key={x.key}>
              <button role="checkbox" aria-checked={picked.includes(x.key)} className="us-check" onClick={() => toggle(x.key)}>
                <span className="us-check__box" aria-hidden>{picked.includes(x.key) && <IconCheck size={14} />}</span>
                <span className="us-check__name">
                  <span className="ut-body">{x.name}</span>
                  <span className="ut-small">{x.key}</span>
                </span>
                {x.issueCount !== undefined && <span className="ut-fig-s us-check__count">{n(x.issueCount)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {p && (
        <p className="ut-small">
          {n(p.inLookback)} issues updated in the last {n(s.overview.settings.lookbackDays)} days
          {p.withWorklogs === 0 ? '; no worklogs, so hours are estimated from time in progress and labelled so' : ''}
          {p.capped ? `; Undertow reads the ${n(p.cap)} most recently updated` : ''}.
          {quiet ? ` Nothing moved there since ${new Date(quiet).toISOString().slice(0, 10)}, so the map opens on ${anchoredPeriod(quiet).label}.` : ''}
        </p>
      )}
      {error && <p className="ut-field__error">{error}</p>}
      <div className="ust-mine__actions">
        <Button variant="secondary" disabled={!picked.length} pending={pending ? 'Saving the projects' : false} onClick={read}>
          {picked.length ? `Map ${picked.length === 1 ? picked[0] : `${picked.length} projects`}` : 'Choose a project first'}
        </Button>
        <Button variant="quiet" onClick={() => s.navigate(`${PATHS.settings}?section=kinds`)}>
          More choices in settings
        </Button>
      </div>
    </div>
  );
}
