// One rework case through its whole life at /cases/<id>: being built (the epic and the page surface step by step),
// built and waiting for the rework, half built (the page step failed, with a retry), failed, and the check after,
// where the verdict is told in engineering hours given back against the hours the rework cost.
import { useEffect, useMemo, useState } from 'react';
import { rovo } from '@forge/bridge';
import { Button, Figure, IconAlert, IconChat, IconInfo, IssueKey, Notice, Sounding } from '@kit';
import type { ApiError } from '@contract';
import type { Job, PeriodKey, ReworkCase } from '@engine-types';
import { api, inJira } from '../api/client';
import { dateText, fmtH, fmtWhole } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { openUndertow, payoffQuestion } from '../../../../src/agent/questions';
import { Choose } from './Choose';
import { Balance, CaseStage, CheckPlot, OutLink, Steps, afterWeeks, sharesOf } from './parts';
import {
  VERDICT_WORD, buildPhase, caseSteps, hoursBalance, paybackRange, periodLabel, plural, verdictHeadline, verdictLead, pct,
} from './words';
import './cases.css';

const POLL_MS = 1500;

export function CaseScreen({ caseId }: { caseId: string }) {
  const s = useShell();
  const [jobId, setJobId] = useState(s.query.get('job'));
  const [c, setC] = useState<ReworkCase | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let off = false;
    api('getCase', { caseId }).then((r) => {
      if (off) return;
      if (r.ok) {
        setC(r.data);
        setErr(null);
      } else setErr(r.error);
    });
    if (jobId) api('getJob', { jobId }).then((r) => !off && r.ok && setJob(r.data));
    return () => {
      off = true;
    };
  }, [caseId, jobId, tick]);

  const running = job && job.state !== 'done' && job.state !== 'failed';
  const phase = c ? (running ? 'building' : buildPhase(c, job?.state === 'failed')) : null;
  useEffect(() => {
    if (phase !== 'building' || err) return;
    const t = setTimeout(() => setTick((x) => x + 1), POLL_MS);
    return () => clearTimeout(t);
  }, [phase, c, err]);

  if (err)
    return (
      <main className="ut-page uc-case">
        <div className="ut-gutter uc-case__problem">
          <Crumbs name="Case" />
          <Notice
            tone="problem"
            icon={<IconAlert />}
            title={err.code === 'FORBIDDEN' ? 'This case covers projects you cannot open' : 'This case could not be opened'}
            action={<Button variant="secondary" onClick={() => { setErr(null); setTick((x) => x + 1); }}>Try again</Button>}
          >
            {err.message}
          </Notice>
        </div>
      </main>
    );
  if (!c) return <CaseLoading />;
  const showCheck = phase === 'built' && (c.verdict.state !== 'waiting' || !!c.reworkDoneAt);
  return showCheck ? (
    <CheckView c={c} onChange={setC} />
  ) : (
    <BuildView c={c} job={job} phase={phase!} onRetried={(j) => { s.navigate(`${PATHS.case(c.caseId)}?job=${encodeURIComponent(j.jobId)}`, { replace: true }); setJobId(j.jobId); setJob(j); setTick((x) => x + 1); }} onChange={setC} />
  );
}

function Crumbs({ name }: { name: string }) {
  const s = useShell();
  return (
    <nav className="ut-crumbs" aria-label="Breadcrumb">
      <a className="ut-link" href={s.link(PATHS.cases)} onClick={(e) => { e.preventDefault(); s.navigate(PATHS.cases); }}>
        Rework cases
      </a>
      <span aria-hidden>/</span>
      <span aria-current="page">{name}</span>
    </nav>
  );
}

function useArea(c: ReworkCase) {
  return useCall('getArea', { dataset: c.dataset, period: c.plan.periodKey, areaId: c.areaId });
}

function useSpaceName(): (id?: string) => string | undefined {
  const s = useShell();
  const spaces = useCall('listSpaces', s.overview.confluenceConnected ? undefined : null);
  return (id) => (spaces.status === 'ok' ? spaces.data.find((x) => x.id === id)?.name : undefined);
}

/* ---------- building, built, half built, failed ---------- */

function BuildView({ c, job, phase, onRetried, onChange }: { c: ReworkCase; job: Job | null; phase: ReturnType<typeof buildPhase>; onRetried: (j: Job) => void; onChange: (c: ReworkCase) => void }) {
  const s = useShell();
  const area = useArea(c);
  const spaceName = useSpaceName();
  const sample = c.dataset === 'sample';
  const project = c.epicKey?.split('-')[0] ?? (sample ? (s.overview.datasets.sample.projectKey ?? 'TIDE') : (s.overview.settings.epicProjectKey ?? 'Jira'));
  const space = spaceName(s.overview.settings.confluenceSpaceId);
  const steps = caseSteps(c, { project, ...(space ? { space } : {}) }, job?.error?.message);
  const title =
    phase === 'building' ? `Building the case for ${c.areaName}`
      : phase === 'built' ? `The case for ${c.areaName} is ready`
        : phase === 'half' ? `The Jira epic is ready but the page is missing`
          : `Work on the ${c.areaName} case stopped`;

  return (
    <main className="ut-page uc-case" aria-labelledby="uc-case-title" data-phase={phase}>
      <div className="ut-gutter">
        <Crumbs name={`${c.areaName}, ${dateText(c.createdAt)}`} />
      </div>
      <div className="uc-case__grid ut-gutter">
        <div className="uc-case__stage">
          <CaseStage c={c} area={area.status === 'ok' ? area.data : null} spaceName={space} />
        </div>
        <aside className="uc-case__side">
          <h1 className="ut-title" id="uc-case-title">{title}</h1>
          {phase === 'built' ? (
            <Built c={c} />
          ) : (
            <>
              <Steps steps={steps} />
              {phase === 'building' && <p className="ut-small">Undertow is creating the case on your behalf. You can leave and return to Rework cases to check progress.</p>}
              {phase === 'half' && <PageRetry c={c} onRetried={onRetried} />}
              {phase === 'failed' && <EpicRetry c={c} project={project} message={c.buildError ?? job?.error?.message} onRetried={onRetried} />}
            </>
          )}
        </aside>
      </div>
      {phase !== 'failed' && (
        <div className="ut-gutter">
          <Waiting c={c} onChange={onChange} canMark={phase !== 'building'} />
        </div>
      )}
    </main>
  );
}

function Built({ c }: { c: ReworkCase }) {
  const pb = c.plan.paybackWeeks;
  return (
    <div className="uc-built">
      {pb && (
        <Figure
          size="xl"
          unit="weeks"
          value={pb.mid}
          format={fmtH}
          caption={`to break even on the ${fmtH(c.plan.costHours)} h estimate if ${c.areaName} reaches the median and recovers ${fmtH(c.plan.savingsPerWeek.mid)} h a week.`}
        />
      )}
      {pb && paybackRange(c.plan) && <p className="ut-small">Payback is {paybackRange(c.plan)}, depending on how busy the weeks are.</p>}
      <div className="uc-built__links">
        {c.epicKey && <EpicLink k={c.epicKey} />}
        {c.pageUrl && <OutLink href={c.pageUrl} className="ut-link uc-built__link">Open the page for your manager</OutLink>}
      </div>
    </div>
  );
}

function EpicLink({ k }: { k: string }) {
  const s = useShell();
  const l = s.issueLink(k);
  if (!l.href || l.plain) return <span className="ut-small">Epic <IssueKey k={k} {...l} /></span>;
  return <OutLink href={l.href} className="ut-link uc-built__link">Open epic {k}</OutLink>;
}

function PageRetry({ c, onRetried }: { c: ReworkCase; onRetried: (j: Job) => void }) {
  const s = useShell();
  const spaces = useCall('listSpaces', undefined);
  const [space, setSpace] = useState<string | undefined>(s.overview.settings.confluenceSpaceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = spaces.status === 'error' && spaces.error.code === 'CONFLUENCE_NOT_CONNECTED';
  useEffect(() => {
    if (spaces.status === 'ok' && !spaces.data.some((x) => x.canCreate && x.id === space)) setSpace(undefined);
  }, [spaces.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = async () => {
    setPending(true);
    setError(null);
    const r = await api('buildCase', { plan: c.plan, epicProjectKey: c.epicKey?.split('-')[0] ?? '', caseId: c.caseId, withPage: true, ...(space ? { spaceId: space } : {}) });
    setPending(false);
    if (r.ok) onRetried(r.data.job);
    else setError(r.error.message);
  };
  return (
    <div className="uc-retry">
      <Notice tone="info" icon={<IconInfo />} title={`${c.epicKey} and its stories are safe in Jira`}>
        Only the page is missing. Choose a space you can write in and Undertow writes just the page, then links it from the epic.
      </Notice>
      {off ? (
        <p className="ut-small">Connect Confluence to Undertow first: Jira asks for it when an admin opens Apps, Undertow. Then come back and write the page.</p>
      ) : (
        <Choose
          label="Confluence space for the page"
          value={space}
          onChange={setSpace}
          options={spaces.status === 'ok' ? spaces.data.filter((x) => x.canCreate).map((x) => ({ id: x.id, label: x.name, note: x.key })) : []}
          placeholder={spaces.status === 'loading' ? 'Reading your spaces' : 'Choose a space'}
        />
      )}
      {error && <p className="ut-field__error">{error}</p>}
      <Button variant="primary" pending={pending ? 'Writing the page' : false} disabled={off || !space || !spaces.data?.some((x) => x.id === space && x.canCreate)} onClick={retry}>
        Write the page
      </Button>
    </div>
  );
}

function EpicRetry({ c, project, message, onRetried }: { c: ReworkCase; project: string; message?: string; onRetried: (j: Job) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = useShell();
  const retry = async () => {
    setPending(true);
    const r = await api('buildCase', { plan: c.plan, epicProjectKey: project, caseId: c.caseId, ...(s.overview.settings.confluenceSpaceId ? { spaceId: s.overview.settings.confluenceSpaceId } : {}) });
    setPending(false);
    if (r.ok) onRetried(r.data.job);
    else setError(r.error.message);
  };
  return (
    <div className="uc-retry">
      <Notice tone="problem" icon={<IconAlert />} title="The case is incomplete">
        {message ?? 'Undertow could not finish this step.'} {c.epicKey ? `The epic ${c.epicKey} already exists. A retry resumes from the last completed step.` : 'Check your Jira permissions before retrying.'}
      </Notice>
      {error && <p className="ut-field__error">{error}</p>}
      <Button variant="secondary" pending={pending ? 'Trying again' : false} onClick={retry}>
        Resume building
      </Button>
    </div>
  );
}

/* Built, rework not done yet: the check after in its waiting state, with the way to start it. */
function Waiting({ c, onChange, canMark = true }: { c: ReworkCase; onChange: (c: ReworkCase) => void; canMark?: boolean }) {
  const s = useShell();
  const before = useMemo(() => sharesOf(c.baseline.weeks), [c.baseline.weeks]);
  const sample = c.dataset === 'sample' && s.overview.datasets.sample.source === 'bundled';
  return (
    <section className="uc-waiting" aria-labelledby="uc-wait-h">
      <div className="uc-waiting__say">
        <h2 className="ut-heading" id="uc-wait-h">The check after</h2>
        <p className="ut-body">
          {c.epicKey ? `When ${c.epicKey} is done in Jira` : 'When the rework is marked done'}, Undertow measures {c.areaName} week by week for {c.verdict.windowWeeks} weeks and compares it with the {before.length} weeks below. Then it tells you, in hours, what came back against the {fmtWhole(c.plan.costHours)} hours planned.
        </p>
        {!sample && canMark && <MarkDone c={c} onChange={onChange} />}
      </div>
      <CheckPlot areaName={c.areaName} before={before} after={[]} windowWeeks={c.verdict.windowWeeks} />
    </section>
  );
}

const DAY = 86_400_000;
function MarkDone({ c, onChange }: { c: ReworkCase; onChange: (c: ReworkCase) => void }) {
  const s = useShell();
  const now = Date.parse(s.now);
  const opts = [0, 7, 14, 28].filter((d) => !d || now - d * DAY >= Date.parse(c.createdAt)).map((d) => ({ id: String(d), label: d === 0 ? 'Today' : d === 7 ? 'A week ago' : `${d / 7} weeks ago`, note: dateText(new Date(now - d * DAY).toISOString()) }));
  const [when, setWhen] = useState('0');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mark = async () => {
    setPending(true);
    setError(null);
    const r = await api('markReworkDone', { caseId: c.caseId, ...(when !== '0' ? { doneAt: new Date(now - Number(when) * DAY).toISOString() } : {}) });
    setPending(false);
    if (r.ok) onChange(r.data);
    else setError(r.error.message);
  };
  return (
    <div className="uc-markdone">
      <Choose label="The rework was done" value={when} onChange={setWhen} options={opts} />
      <Button variant="secondary" pending={pending ? 'Starting the check' : false} onClick={mark}>
        Mark the rework done
      </Button>
      {error && <p className="ut-field__error">{error}</p>}
      <p className="ut-small">Use this if the work is finished but the epic is still open.</p>
    </div>
  );
}

/* ---------- the check after: did it pay off, in hours ---------- */

function CheckView({ c, onChange }: { c: ReworkCase; onChange: (c: ReworkCase) => void }) {
  const s = useShell();
  const v = c.verdict;
  const before = useMemo(() => sharesOf(c.baseline.weeks), [c.baseline.weeks]);
  const from = c.reworkDoneAt ? mondayAfter(c.reworkDoneAt) : null;
  // The chart and verdict both stop at the most recent fully elapsed Sunday.
  const fullWeeks = from ? Math.min(52, Math.floor((Date.parse(s.now) - Date.parse(from)) / (7 * DAY))) : 0;
  const to = from && fullWeeks > 0 ? new Date(Date.parse(from) + (fullWeeks * 7 - 1) * DAY).toISOString().slice(0, 10) : '';
  const after = useCall('getArea', from && from < to ? { dataset: c.dataset, period: `custom:${from}_${to}` as PeriodKey, areaId: c.areaId } : null);
  const b = hoursBalance(c, s.now);

  return (
    <main className="ut-page uc-case uc-check" aria-labelledby="uc-check-title" data-verdict={v.state}>
      <div className="ut-gutter">
        <Crumbs name={`${c.areaName}, ${dateText(c.createdAt)}`} />
      </div>
      <section className="uc-review ut-gutter">
        <div className="uc-check__lead">
          <h1 className="ut-display uc-check__verdict" id="uc-check-title">Did the {c.areaName} fix pay off?</h1>
          {b && v.afterShare !== undefined && (v.realisedSavingsHours ?? 0) >= 0 ? <>
            <p className="ut-budget__result" data-short={b.cost>b.back}>
              <strong>{fmtH(Math.abs(b.cost-b.back))} <small>h</small></strong>
              <span>{b.cost>b.back?'short':b.cost===b.back?'break-even':'ahead'}</span>
            </p>
            <p className="uc-check__text">
              {v.changePct != null ? `Rework’s share of time ${v.changePct===0?'held steady':(v.changePct<0?'fell ':'rose ')+pct(Math.abs(v.changePct))} over ${plural(v.weeksAfter,'week')}.` : verdictLead(c,s.now)}
              {' '}{v.activityChanged?'Workload changed too much to judge the result.':v.state === 'not_clear' && b.back < b.cost ? '' : VERDICT_WORD[v.state]+'.'}
            </p>
          </> : <p className="uc-check__text">{verdictHeadline(c,s.now)}</p>}
          <div className="uc-check__actions">
            {b && b.weeksLeft && b.weeksLeft>0 && b.perWeek && !v.activityChanged && v.afterShare!==undefined ?
              <details className="uc-more uc-outlook">
                <summary>What would it take to break even?</summary>
                <p>Recover {fmtH(Math.ceil((b.cost-b.back)*10/13)/10)} h/week over the next 13 weeks. The average so far is {fmtH(b.perWeek)} h/week.</p>
              </details> : null}
            <Button variant="secondary" onClick={() => s.navigate(`${PATHS.area(c.areaId)}?period=${c.plan.periodKey}`)}>
              Open {c.areaName}
            </Button>
            {inJira && (
              <Button variant="quiet" icon={<IconChat size={18} />} onClick={() => void rovo.open({ type: 'forge', ...openUndertow(payoffQuestion(c.areaName)) })}>
                Ask Undertow about it
              </Button>
            )}
          </div>
        </div>
        {b && <Balance b={b} areaName={c.areaName} />}
      </section>
      <div className="ut-gutter">
        <details className="uc-more uc-weekly">
          <summary>Weekly comparison</summary>
          <div className="uc-check__plot">
          <header className="uc-check__readout">
            <div><span className="uc-kicker">Before</span><b>{Math.round(v.beforeShare * 100)}%</b></div>
            <div><span className="uc-kicker">After {v.weeksAfter} {v.weeksAfter === 1 ? 'week' : 'weeks'}</span><b>{v.afterShare === undefined ? '—' : Math.round(v.afterShare * 100) + '%'}</b></div>
            <p className="ut-small">Share of hours spent on fixes and slower features</p>
          </header>
          <CheckPlot
            areaName={c.areaName}
            before={before}
            after={after.status === 'ok' ? afterWeeks(after.data.weekly) : []}
            doneAt={c.reworkDoneAt}
            windowWeeks={v.windowWeeks}
            loadingAfter={!!to && after.status === 'loading'}
          />
          <div className="uc-check__judged">
            {after.status === 'error' && <Notice tone="info" title="Weekly detail unavailable" action={<Button variant="secondary" onClick={() => after.reload()}>Try again</Button>}>{after.error.message}</Notice>}

            <p className="ut-body">{v.sentence}</p>
            {v.activityChanged && (
              <Notice tone="info" icon={<IconInfo />} title="The team’s hours in this area changed a lot">
                The workload changed too much to confirm payback.
              </Notice>
            )}
            <p className="ut-small">
              Changes in workload or issue mix could also explain the difference.
            </p>
          </div>
        </div>
        </details>
        <details className="uc-more uc-weekly">
          <summary>{c.epicKey ? `Epic ${c.epicKey} and stories` : 'Case details'}</summary>
          <Made c={c} />
        </details>
      </div>
      {v.state === 'waiting' && (
        <div className="ut-gutter">
          <Waiting c={c} onChange={onChange} />
        </div>
      )}
    </main>
  );
}

function mondayAfter(iso: string): string {
  const t = Date.parse(iso);
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY;
  return new Date(monday === t ? monday : monday + 7 * DAY).toISOString().slice(0, 10);
}

/* What the case made: the epic, its stories and the page, and when. */
function Made({ c }: { c: ReworkCase }) {
  const s = useShell();
  return (
    <dl className="uc-made">
      <div>
        <dt className="ut-small">Case built</dt>
        <dd className="ut-small">{dateText(c.createdAt)}, from {periodLabel(c.plan.periodKey, c.createdAt).toLowerCase()}</dd>
      </div>
      {c.reworkDoneAt && (
        <div>
          <dt className="ut-small">Rework done</dt>
          <dd className="ut-small">{dateText(c.reworkDoneAt)}</dd>
        </div>
      )}
      {c.epicKey && (
        <div>
          <dt className="ut-small">Epic</dt>
          <dd className="ut-small">
            <IssueKey k={c.epicKey} {...s.issueLink(c.epicKey)} />
          </dd>
        </div>
      )}
      {c.storyKeys.length > 0 && (
        <div>
          <dt className="ut-small">Stories</dt>
          <dd className="ut-small uc-made__keys">
            {c.storyKeys.map((k) => (
              <IssueKey key={k} k={k} {...s.issueLink(k)} />
            ))}
          </dd>
        </div>
      )}
      {c.pageUrl && (
        <div>
          <dt className="ut-small">Page</dt>
          <dd className="ut-small">
            <OutLink href={c.pageUrl} className="ut-link">Open in Confluence</OutLink>
          </dd>
        </div>
      )}
    </dl>
  );
}

function CaseLoading() {
  return (
    <main className="ut-page uc-case" aria-busy>
      <div className="uc-case__grid ut-gutter">
        <div className="uc-case__stage">
          <Sounding areas={[]} orientation="across" state="loading" stage="Opening the case" height={260} />
        </div>
        <aside className="uc-case__side">
          <div className="ut-skel uc-skel-title" />
          <div className="ut-skel uc-skel-row" />
          <div className="ut-skel uc-skel-row" />
        </aside>
      </div>
    </main>
  );
}
