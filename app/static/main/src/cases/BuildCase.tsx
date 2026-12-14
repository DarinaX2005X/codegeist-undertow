// Build the case: a large sheet over the area that commits nothing until "Create epic and page". On the left the epic
// as it will be created, still under the surface: one story per cluster of the area's unplanned issues, each with the
// issues it targets and a cost the person can edit. On the right what the rework buys, in weeks and hours, and where it
// goes: the Jira project, the Confluence space, when to check it, an optional hourly cost.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Button, Field, IconAlert, IconChevronDown, IconClose, IconEpic, IconInfo, IconPage, IssueKey, Notice, Segmented,
} from '@kit';
import type { ApiError, CaseOverrides, ProjectInfo, SpaceInfo } from '@contract';
import type { CasePlan, CaseStory } from '@engine-types';
import { api } from '../api/client';
import { fmtH, fmtWhole } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { SEED_SIZE, seedStage, useSeed } from '../start/seed';
import { Choose } from './Choose';
import { clusterWhy, money, pct, paybackRange, periodWords, plural } from './words';
import './cases.css';

const WINDOWS = [4, 6, 8, 12] as const;
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'SEK', 'PLN', 'INR', 'JPY'];

export function BuildCase({ areaId }: { areaId: string }) {
  const s = useShell();
  const close = () => s.navigate(PATHS.area(areaId));
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [windowWeeks, setWindowWeeks] = useState<number>(s.overview.settings.afterWindowWeeks || 6);
  const valid = Object.fromEntries(Object.entries(costs).filter(([, c]) => Number.isFinite(c) && c >= 0 && c <= 2000));
  const overrides = useDebounced<CaseOverrides>({ afterWindowWeeks: windowWeeks, ...(Object.keys(valid).length ? { storyCosts: valid } : {}) }, 350);
  const plan = useCall('previewCase', { dataset: s.dataset, period: s.period, areaId, overrides });
  const [last, setLast] = useState<CasePlan | null>(null);
  useEffect(() => {
    if (plan.status === 'ok') setLast(plan.data);
  }, [plan.status, plan.data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.uc-choose__menu') && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    sheet.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const current = plan.status === 'ok' ? plan.data : last;
  const areaName = useAreaName(areaId);
  let body: ReactNode;
  if (!current && plan.status === 'error') body = <PlanFailed error={plan.error} onRetry={() => plan.reload()} onClose={close} />;
  else if (!current) body = <PlanLoading />;
  else if (!current.paybackWeeks) body = <NoCase plan={current} areaName={areaName} onClose={close} />;
  else
    body = (
      <CaseForm
        plan={current}
        areaName={areaName}
        updating={plan.status === 'loading'}
        costs={costs}
        setCost={(k, v) => setCosts((c) => ({ ...c, [k]: v }))}
        windowWeeks={windowWeeks}
        setWindowWeeks={setWindowWeeks}
        onClose={close}
      />
    );

  return (
    <div className="uc-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="uc-build ut-sheet" role="dialog" aria-modal aria-labelledby="uc-build-title" tabIndex={-1} ref={sheet}>
        <header className="uc-build__head">
          <div className="uc-build__titles">
            <h2 className="ut-title" id="uc-build-title">
              {current && !current.paybackWeeks ? `No case to build for ${areaName}` : `Build the case for ${areaName}`}
            </h2>
            <p className="ut-small">
              From {periodWords(s.period, s.now).replace(/^in /, '')} of {areaName}. Nothing is created in Jira or Confluence until you press the button.
            </p>
          </div>
          <button className="ut-iconbtn" aria-label="Close" onClick={close}>
            <IconClose size={18} />
          </button>
        </header>
        {body}
      </div>
    </div>
  );
}

function useAreaName(areaId: string): string {
  const s = useShell();
  const map = useCall('getMap', { dataset: s.dataset, period: s.period });
  return map.status === 'ok' ? (map.data.areas.find((a) => a.area.id === areaId)?.area.name ?? areaId) : areaId.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function useDebounced<T>(value: T, ms: number): T {
  const key = JSON.stringify(value);
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(JSON.parse(key) as T), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return v;
}

/* ---------- the form ---------- */

function CaseForm({
  plan, areaName, updating, costs, setCost, windowWeeks, setWindowWeeks, onClose,
}: {
  plan: CasePlan; areaName: string; updating: boolean; costs: Record<string, number>; setCost: (k: string, v: number) => void;
  windowWeeks: number; setWindowWeeks: (w: number) => void; onClose: () => void;
}) {
  const s = useShell();
  const o = s.overview;
  const sample = s.dataset === 'sample';
  const bundled = sample && o.datasets.sample.source === 'bundled';
  const seed = useSeed();
  const projects = useCall('listProjects', sample ? null : undefined);
  const spaces = useCall('listSpaces', o.confluenceConnected ? undefined : null);
  const confluenceOff = !o.confluenceConnected || (spaces.status === 'error' && spaces.error.code === 'CONFLUENCE_NOT_CONNECTED');

  const [project, setProject] = useState<string | undefined>(sample ? (o.datasets.sample.projectKey ?? 'TIDE') : (o.settings.epicProjectKey ?? o.settings.projectKeys[0]));
  const [space, setSpace] = useState<string | undefined>(o.settings.confluenceSpaceId);
  useEffect(() => {
    if (!space && spaces.status === 'ok' && spaces.data[0]) setSpace(spaces.data[0].id);
  }, [spaces.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sample && o.datasets.sample.projectKey) setProject(o.datasets.sample.projectKey);
  }, [sample, o.datasets.sample.projectKey]);

  const [rate, setRate] = useState(o.settings.hourlyRate ? String(o.settings.hourlyRate) : '');
  const [currency, setCurrency] = useState(o.settings.currency ?? 'USD');
  const rateNum = Number(rate.replace(',', '.'));
  const rateErr = rate.trim() && (!Number.isFinite(rateNum) || rateNum <= 0 || rateNum > 100_000) ? 'Enter the hourly cost as a number, for example 85' : undefined;
  const hasRate = !!rate.trim() && !rateErr;

  const [pending, setPending] = useState<string | false>(false);
  const [error, setError] = useState<ApiError | null>(null);
  const costErr = Object.values(costs).some((c) => !Number.isFinite(c) || c < 0 || c > 2000);

  const pb = plan.paybackWeeks!;
  const spaceInfo = spaces.status === 'ok' ? spaces.data.find((x) => x.id === space) : undefined;

  const create = async () => {
    if (!project) {
      setError({ code: 'INVALID_INPUT', message: 'Choose the Jira project for the epic.', retryable: false });
      return;
    }
    setError(null);
    setPending('Saving your choices');
    // the rate and the places become the defaults for the next case; a newer settings version is taken and kept
    const patch = {
      ...(hasRate ? { hourlyRate: rateNum, currency } : o.settings.hourlyRate && !rate.trim() ? { hourlyRate: null as unknown as number } : {}),
      ...(!sample && project ? { epicProjectKey: project } : {}),
      ...(space && !confluenceOff ? { confluenceSpaceId: space } : {}),
    };
    if (Object.keys(patch).length) {
      let r = await api('saveSettings', { patch, expectedVersion: o.settings.version });
      if (!r.ok && r.error.code === 'VERSION_CONFLICT' && r.error.current) r = await api('saveSettings', { patch, expectedVersion: r.error.current.version });
    }
    setPending(`Starting: creating the epic in ${project}`);
    const r = await api('buildCase', {
      plan: { ...plan, stories: plan.stories.map((st) => ({ ...st, costHours: costs[st.clusterKey] ?? st.costHours })) },
      epicProjectKey: project,
      ...(space && !confluenceOff ? { spaceId: space } : {}),
    });
    if (!r.ok) {
      setPending(false);
      setError(r.error);
      return;
    }
    s.refreshOverview();
    s.navigate(PATHS.case(r.data.caseId), { replace: true });
  };

  const seedBusy = seed.phase === 'running' || seed.phase === 'waiting';
  const primary = bundled ? (
    <Button
      variant="primary"
      pending={seed.starting ? 'Starting the sample project' : seedBusy ? seedStage(seed) : false}
      disabled={!o.isJiraAdmin}
      onClick={seed.start}
    >
      {seed.phase === 'interrupted' || seed.phase === 'failed' ? 'Continue putting the sample into Jira' : 'Put the sample into my Jira'}
    </Button>
  ) : (
    <Button variant="primary" pending={pending} disabled={!!rateErr || costErr || !project} onClick={create}>
      {confluenceOff ? `Create the epic and ${plural(plan.stories.length, 'story', 'stories')}` : 'Create epic and page'}
    </Button>
  );

  return (
    <>
      <div className="uc-build__body" aria-busy={updating || undefined}>
        <section className="uc-build__epic" aria-labelledby="uc-epic-h">
          <EpicUnderwater plan={plan} areaName={areaName} project={project} costs={costs} setCost={setCost} confluenceOff={confluenceOff} spaceName={spaceInfo?.name} />
        </section>

        <section className="uc-build__side" aria-label="What the rework buys and where it goes">
          <div className="uc-payback" data-updating={updating || undefined}>
            <p className="ut-figure__num ut-fig-xl uc-payback__num">
              {fmtH(pb.mid)}
              <span className="ut-figure__unit">weeks</span>
            </p>
            <p className="ut-figure__caption">to pay back {fmtWhole(plan.costHours)} hours of rework{paybackRange(plan) ? `, ${paybackRange(plan)}` : ''}</p>
            <ShareBar plan={plan} areaName={areaName} />
            <p className="ut-small uc-payback__why">
              {areaName} loses {pct(plan.currentShare)} of its hours to fixes and slower features; a typical area of this product loses {pct(plan.targetShare)}. Bringing it down to typical saves about{' '}
              <span className="ut-fig-s">{fmtH(plan.savingsPerWeek.mid)} h</span> a week (between {fmtH(plan.savingsPerWeek.low)} and {fmtH(plan.savingsPerWeek.high)} in a quiet or a busy week).
              {hasRate && (
                <>
                  {' '}At {money(1, rateNum, currency)} an hour the rework costs {money(plan.costHours, rateNum, currency)} and saves {money(plan.savingsPerWeek.mid, rateNum, currency)} a week.
                </>
              )}
            </p>
          </div>

          <div className="uc-build__where">
            {bundled ? (
              <SampleFirst seed={seed} admin={o.isJiraAdmin} />
            ) : (
              <>
                {sample ? (
                  <p className="ut-small uc-build__fixed">
                    <IconEpic size={18} /> The epic goes into <strong>{project}</strong>, the sample project in your Jira.
                  </p>
                ) : (
                  <Choose
                    label="Jira project for the epic"
                    icon={<IconEpic size={18} />}
                    value={project}
                    onChange={setProject}
                    options={projectOptions(projects.status === 'ok' ? projects.data : [], project)}
                    placeholder={projects.status === 'loading' ? 'Reading your projects' : 'Choose a project'}
                    hint={projects.status === 'error' ? `Jira did not list your projects: ${projects.error.message}` : 'You need permission to create issues there.'}
                  />
                )}
                {confluenceOff ? (
                  <Notice tone="info" icon={<IconPage size={18} />} title="Confluence is not connected to Undertow">
                    The epic and its stories are created now. The page for your manager can be written from the case later: connect Confluence when Jira asks for it (Apps, Undertow), then press “Write the page”.
                  </Notice>
                ) : (
                  <Choose
                    label="Confluence space for the page"
                    icon={<IconPage size={18} />}
                    value={space}
                    onChange={setSpace}
                    options={spaceOptions(spaces.status === 'ok' ? spaces.data : [])}
                    placeholder={spaces.status === 'loading' ? 'Reading your spaces' : 'Choose a space'}
                    hint={spaces.status === 'error' ? `Confluence did not list your spaces: ${spaces.error.message}` : 'The page is written as you, so your space permissions apply.'}
                  />
                )}
              </>
            )}

            <div className="ut-field">
              <span className="ut-label" id="uc-window">Check whether it paid off</span>
              <Segmented
                label="Weeks after the rework is done"
                value={String(windowWeeks)}
                onChange={(v) => setWindowWeeks(Number(v))}
                options={WINDOWS.map((w) => ({ id: String(w), label: `${w} weeks` }))}
              />
              <p className="ut-small">
                Counted from the day the epic is done. A real 30% fall shows up {windowWeeks >= 12 ? 'about 9 times in 10' : windowWeeks >= 8 ? 'about 4 times in 5' : windowWeeks >= 6 ? 'about 3 times in 4' : 'about 6 times in 10'} at {windowWeeks} weeks.
              </p>
            </div>

            <div className="uc-build__rate">
              <Field
                label="Hourly cost of an engineer (optional)"
                value={rate}
                onChange={setRate}
                placeholder="85"
                suffix="an hour"
                error={rateErr}
                hint={hasRate ? `The page shows ${money(plan.costHours, rateNum, currency)} next to the ${fmtWhole(plan.costHours)} hours.` : 'Leave it empty and the page shows hours only.'}
              />
              <Choose label="Currency" value={currency} onChange={setCurrency} options={CURRENCIES.map((c) => ({ id: c, label: c }))} />
            </div>
          </div>
        </section>
      </div>

      <footer className="uc-build__foot">
        {error && (
          <div className="uc-build__error">
            <Notice tone="problem" icon={<IconAlert />} title={errorTitle(error)}>
              {error.message} Your choices above are kept.
            </Notice>
          </div>
        )}
        {bundled && !o.isJiraAdmin && <p className="ut-small uc-build__reason">Creating a project needs a Jira administrator. Ask one to open Undertow and put the sample in, or build the case on your own projects.</p>}
        <div className="uc-build__buttons">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          {primary}
        </div>
      </footer>
    </>
  );
}

function errorTitle(e: ApiError): string {
  if (e.code === 'FORBIDDEN') return 'Jira did not allow it';
  if (e.code === 'JOB_RUNNING') return 'A case for this area is already being built';
  if (e.code === 'NO_CASE_POSSIBLE') return 'There is no case to build here any more';
  return 'The case was not started';
}

function projectOptions(list: ProjectInfo[], current?: string) {
  const opts = list.map((p) => ({ id: p.key, label: p.name, note: p.key }));
  if (current && !opts.some((o) => o.id === current)) opts.unshift({ id: current, label: current, note: current });
  return opts;
}
function spaceOptions(list: SpaceInfo[]) {
  return list.map((x) => ({ id: x.id, label: x.name, note: x.key }));
}

/* The share bar: how much of the area's hours leak now, and the typical level the rework aims for. */
function ShareBar({ plan, areaName }: { plan: CasePlan; areaName: string }) {
  const max = Math.max(plan.currentShare, plan.targetShare, 0.05) * 1.15;
  const x = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="uc-share" role="img" aria-label={`${areaName} loses ${pct(plan.currentShare)} of its hours; the typical area ${pct(plan.targetShare)}`}>
      <div className="uc-share__water">
        <span className="uc-share__now" style={{ height: x(plan.currentShare) }} />
        <span className="uc-share__saved" style={{ top: x(plan.targetShare), height: `calc(${x(plan.currentShare)} - ${x(plan.targetShare)})` }} />
        <span className="uc-share__target" style={{ top: x(plan.targetShare) }} />
      </div>
      <div className="uc-share__labels">
        <span className="ut-small" style={{ top: x(plan.targetShare) }}>
          typical area <span className="ut-fig-s">{pct(plan.targetShare)}</span>
        </span>
        <span className="ut-small" style={{ top: x(plan.currentShare) }}>
          {areaName} now <span className="ut-fig-s">{pct(plan.currentShare)}</span>
        </span>
      </div>
    </div>
  );
}

/* The epic as it will be created, lying under the surface: real stories, real issues, editable costs. */
function EpicUnderwater({
  plan, areaName, project, costs, setCost, confluenceOff, spaceName,
}: {
  plan: CasePlan; areaName: string; project?: string; costs: Record<string, number>; setCost: (k: string, v: number) => void; confluenceOff: boolean; spaceName?: string;
}) {
  const reason = plan.stories.find((st) => st.costReason !== 'Edited')?.costReason;
  return (
    <div className="uc-under">
      <p className="ut-small uc-under__line">
        <span>Under the surface until you create it</span>
      </p>
      <article className="uc-under__epic" aria-label="The epic to be created">
        <header className="uc-under__head">
          <IconEpic size={18} />
          <span className="ut-small">New epic{project ? ` in ${project}` : ''}</span>
        </header>
        <h3 className="ut-heading" id="uc-epic-h">
          Rework {areaName}: {plural(plan.stories.length, 'story', 'stories')}
        </h3>
        <ol className="uc-stories">
          {plan.stories.map((st) => (
            <StoryRow key={st.clusterKey} st={st} value={costs[st.clusterKey]} onCost={(v) => setCost(st.clusterKey, v)} />
          ))}
        </ol>
        <footer className="uc-under__foot">
          <p className="ut-small">{reason ? `${reason.replace(/^Sized/, 'Each story is sized')}. Change any cost to your own estimate.` : 'Costs are your own estimates.'}</p>
          <p className="uc-under__total">
            <span className="ut-label">Rework in all</span>
            <span className="ut-fig-m">
              {fmtH(plan.costHours)}
              <span className="ut-figure__unit"> h</span>
            </span>
          </p>
        </footer>
      </article>
      <div className="uc-under__page">
        <IconPage size={18} />
        <span className="ut-small">
          {confluenceOff
            ? 'The Confluence page waits until Confluence is connected.'
            : `And a Confluence page${spaceName ? ` in ${spaceName}` : ''} for your manager: the hours, the issues behind them, this plan and the date of the check.`}
        </span>
      </div>
    </div>
  );
}

function StoryRow({ st, value, onCost }: { st: CaseStory; value: number | undefined; onCost: (v: number) => void }) {
  const s = useShell();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(String(value ?? st.costHours));
  useEffect(() => {
    if (value === undefined) setText(String(st.costHours));
  }, [st.costHours, value]);
  const lost = st.receipts.reduce((t, r) => t + r.contribution, 0);
  const num = Number(text.replace(',', '.'));
  const bad = text.trim() === '' || !Number.isFinite(num) || num < 0 || num > 2000;
  const rows = useMemo(() => [...st.receipts].sort((a, b) => b.contribution - a.contribution), [st.receipts]);
  return (
    <li className="uc-story" data-open={open || undefined}>
      <div className="uc-story__main">
        <button className="uc-story__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="ut-body uc-story__title">{st.title}</span>
          <span className="ut-small">
            {plural(st.receipts.length, 'issue')} {clusterWhy(st.clusterKey)}, <span className="ut-fig-s">{fmtH(lost)} h</span> lost
            <IconChevronDown size={14} />
          </span>
        </button>
        <label className="uc-story__cost" data-invalid={bad || undefined}>
          <span className="ut-visually-hidden">Cost of “{st.title}” in hours</span>
          <input
            className="ut-field__input"
            inputMode="decimal"
            value={text}
            aria-invalid={bad || undefined}
            onChange={(e) => {
              setText(e.target.value);
              const v = Number(e.target.value.replace(',', '.'));
              onCost(e.target.value.trim() === '' ? NaN : v);
            }}
          />
          <span className="ut-field__affix">h</span>
        </label>
      </div>
      {bad && <p className="ut-field__error uc-story__err">Between 0 and 2,000 hours</p>}
      {open && (
        <ol className="uc-story__issues">
          {rows.map((r) => (
            <li key={r.issueKey}>
              <IssueKey k={r.issueKey} {...s.issueLink(r.issueKey)} />
              <span className="ut-small uc-story__sum">{r.summary}</span>
              <span className="ut-fig-s">{fmtH(r.contribution)} h</span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/* A case on the bundled sample needs the sample in Jira first: real epics link to real issues. */
function SampleFirst({ seed, admin }: { seed: ReturnType<typeof useSeed>; admin: boolean }) {
  const busy = seed.phase === 'running' || seed.phase === 'waiting';
  return (
    <div className="uc-samplefirst">
      <p className="ut-label">First, the sample goes into your Jira</p>
      <p className="ut-small">
        A case is a real epic with stories linked to the issues they target, and these issues live inside Undertow for now. Undertow creates a project TIDE with the sample’s {SEED_SIZE.issues} issues and {SEED_SIZE.worklogs.toLocaleString('en-US')} worklogs, as you, in {SEED_SIZE.minutes} minutes. You can remove it later; it goes to the Jira trash.
      </p>
      {busy && <SeedProgress seed={seed} />}
      {seed.error && (
        <Notice tone="problem" icon={<IconAlert />} title="The sample project was not created">
          {seed.error.message}
        </Notice>
      )}
      {!admin && !busy && <p className="ut-small">Only a Jira administrator can create a project.</p>}
      {(seed.phase === 'interrupted' || seed.phase === 'failed') && (
        <p className="ut-small">
          <IconInfo size={16} /> The last run stopped at {seed.state?.counts.issues ?? 0} issues. Continuing picks up there and creates nothing twice.
        </p>
      )}
    </div>
  );
}

export function SeedProgress({ seed }: { seed: ReturnType<typeof useSeed> }) {
  const j = seed.state?.job;
  const frac = j?.total ? Math.min(1, j.processed / j.total) : 0;
  return (
    <div className="uc-seedbar" role="progressbar" aria-valuemin={0} aria-valuemax={j?.total ?? 0} aria-valuenow={j?.processed ?? 0} aria-label={seedStage(seed)}>
      <span className="uc-seedbar__fill" style={{ width: `${frac * 100}%` }} />
      <span className="ut-small uc-seedbar__text">{seedStage(seed)}</span>
    </div>
  );
}

/* ---------- other states of the sheet ---------- */

function PlanLoading() {
  return (
    <div className="uc-build__body" aria-busy>
      <div className="uc-under uc-under--loading">
        <p className="ut-small uc-under__line">
          <span>Grouping the area’s issues into rework stories</span>
        </p>
        <div className="uc-under__epic">
          <div className="ut-skel uc-skel-line" />
          <div className="ut-skel uc-skel-row" />
          <div className="ut-skel uc-skel-row" />
          <div className="ut-skel uc-skel-row" />
        </div>
      </div>
      <div className="uc-build__side">
        <div className="ut-skel uc-skel-fig" />
        <div className="ut-skel uc-skel-line" />
      </div>
    </div>
  );
}

function PlanFailed({ error, onRetry, onClose }: { error: ApiError; onRetry: () => void; onClose: () => void }) {
  return (
    <div className="uc-build__single">
      <Notice
        tone="problem"
        icon={<IconAlert />}
        title={error.code === 'AREA_NOT_FOUND' ? 'This area is not in the map any more' : 'The rework plan could not be worked out'}
        action={
          error.code === 'AREA_NOT_FOUND' ? (
            <Button variant="secondary" onClick={onClose}>Back to the area</Button>
          ) : (
            <Button variant="secondary" onClick={onRetry}>Try again</Button>
          )
        }
      >
        {error.message} Nothing was created.
      </Notice>
    </div>
  );
}

function NoCase({ plan, areaName, onClose }: { plan: CasePlan; areaName: string; onClose: () => void }) {
  return (
    <div className="uc-build__single uc-nocase">
      <div className="uc-nocase__say">
        <p className="ut-lead-text">
          {areaName} leaks no more than a typical area. {pct(plan.currentShare)} of its hours went to fixes and slower features; a typical area of this product loses {pct(plan.targetShare)}. Rework here would not pay itself back in hours, so Undertow does not make a case for it.
        </p>
        <p className="ut-small">A case appears for an area whose share of lost hours is above the typical one. The map shows which areas those are.</p>
        <div className="uc-nocase__actions">
          <Button variant="secondary" onClick={onClose}>
            Back to {areaName}
          </Button>
        </div>
      </div>
      <ShareBar plan={plan} areaName={areaName} />
    </div>
  );
}
