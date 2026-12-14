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
  VERDICT_WORD, buildPhase, caseSteps, hoursBalance, hoursSentence, paybackRange, periodLabel, plural, shareWords, verdictHeadline,
} from './words';
import './cases.css';

const POLL_MS = 1500;

export function CaseScreen({ caseId }: { caseId: string }) {
  const s = useShell();
  const jobId = s.query.get('job');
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

  const phase = c ? buildPhase(c, job?.state === 'failed') : null;
  useEffect(() => {
    if (phase !== 'building') return;
    const t = setTimeout(() => setTick((x) => x + 1), POLL_MS);
    return () => clearTimeout(t);
  }, [phase, c]);

  if (err && !c)
    return (
      <main className="ut-page uc-case">
        <div className="ut-gutter uc-case__problem">
          <Crumbs name="Case" />
          <Notice
            tone="problem"
            icon={<IconAlert />}
            title={err.code === 'FORBIDDEN' ? 'This case covers projects you cannot open' : 'This case could not be opened'}
            action={<Button variant="secondary" onClick={() => s.navigate(PATHS.cases)}>All cases</Button>}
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
    <BuildView c={c} job={job} phase={phase!} onRetried={(j) => { setJob(j); setTick((x) => x + 1); }} onChange={setC} />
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
        : phase === 'half' ? `The epic is ready, the page is not`
          : `The case for ${c.areaName} could not be created`;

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
              {phase === 'building' && <p className="ut-small">Undertow writes as you, so the epic, the stories and the page show you as their author. You can leave this page; the case keeps building and this page picks it up again.</p>}
              {phase === 'half' && <PageRetry c={c} onRetried={onRetried} />}
              {phase === 'failed' && <EpicRetry c={c} project={project} message={job?.error?.message} onRetried={onRetried} />}
            </>
          )}
        </aside>
      </div>
      {(phase === 'built' || phase === 'half') && (
        <div className="ut-gutter">
          <Waiting c={c} onChange={onChange} />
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
          caption={`to pay back. The ${plural(c.plan.stories.length, 'story', 'stories')} take ${fmtWhole(c.plan.costHours)} hours; bringing ${c.areaName} to a typical share of lost hours saves about ${fmtH(c.plan.savingsPerWeek.mid)} hours a week.`}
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
    if (!space && spaces.status === 'ok' && spaces.data[0]) setSpace(spaces.data[0].id);
  }, [spaces.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = async () => {
    setPending(true);
    setError(null);
    const r = await api('buildCase', { plan: c.plan, epicProjectKey: c.epicKey?.split('-')[0] ?? '', caseId: c.caseId, ...(space ? { spaceId: space } : {}) });
    setPending(false);
    if (r.ok) onRetried(r.data.job);
    else setError(r.error.message);
  };
  return (
    <div className="uc-retry">
      <Notice tone="problem" icon={<IconAlert />} title="Confluence did not take the page">
        {c.pageError} The epic {c.epicKey} and its stories are created and safe; only the page is missing.
      </Notice>
      {off ? (
        <p className="ut-small">Connect Confluence to Undertow first: Jira asks for it when an admin opens Apps, Undertow. Then come back and write the page.</p>
      ) : (
        <Choose
          label="Confluence space for the page"
          value={space}
          onChange={setSpace}
          options={spaces.status === 'ok' ? spaces.data.map((x) => ({ id: x.id, label: x.name, note: x.key })) : []}
          placeholder={spaces.status === 'loading' ? 'Reading your spaces' : 'Choose a space'}
        />
      )}
      {error && <p className="ut-field__error">{error}</p>}
      <Button variant="primary" pending={pending ? 'Writing the page' : false} disabled={off || !space} onClick={retry}>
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
      <Notice tone="problem" icon={<IconAlert />} title={`Jira did not let Undertow create the epic in ${project}`}>
        {message ?? 'Jira refused the request.'} Nothing half-made was left behind. Ask a Jira admin for the “Create issues” permission in {project}, then try again; Undertow picks up where it stopped.
      </Notice>
      {error && <p className="ut-field__error">{error}</p>}
      <Button variant="secondary" pending={pending ? 'Trying again' : false} onClick={retry}>
        Try the epic again
      </Button>
    </div>
  );
}

/* Built, rework not done yet: the check after in its waiting state, with the way to start it. */
function Waiting({ c, onChange }: { c: ReworkCase; onChange: (c: ReworkCase) => void }) {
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
        {!sample && <MarkDone c={c} onChange={onChange} />}
      </div>
      <CheckPlot areaName={c.areaName} before={before} after={[]} windowWeeks={c.verdict.windowWeeks} />
    </section>
  );
}

const DAY = 86_400_000;
function MarkDone({ c, onChange }: { c: ReworkCase; onChange: (c: ReworkCase) => void }) {
  const s = useShell();
  const now = Date.parse(s.now);
  const opts = [0, 7, 14, 28].map((d) => ({ id: String(d), label: d === 0 ? 'Today' : d === 7 ? 'A week ago' : `${d / 7} weeks ago`, note: dateText(new Date(now - d * DAY).toISOString()) }));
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
  const to = s.now.slice(0, 10);
  const after = useCall('getArea', from && from < to ? { dataset: c.dataset, period: `custom:${from}_${to}` as PeriodKey, areaId: c.areaId } : null);
  const b = hoursBalance(c, s.now);
  const shares = shareWords(v);
  const verdictLine = v.sentence.replace(/^(Not clear yet|Not clear|No improvement|Measuring|Waiting for the rework):\s*/, '');

  return (
    <main className="ut-page uc-case uc-check" aria-labelledby="uc-check-title" data-verdict={v.state}>
      <div className="ut-gutter">
        <Crumbs name={`${c.areaName}, ${dateText(c.createdAt)}`} />
      </div>
      <section className="uc-check__lead ut-gutter">
        <p className="ut-label uc-check__state">
          <VerdictMark c={c} /> {VERDICT_WORD[v.state]}
          {v.activityChanged ? ', with a caution' : ''}
        </p>
        <h1 className="ut-display uc-check__verdict" id="uc-check-title">{verdictHeadline(c)}</h1>
        <p className="uc-check__text">{hoursSentence(c, s.now)}</p>
      </section>

      <div className="uc-check__grid ut-gutter">
        <div className="uc-check__plot ut-sheet">
          <CheckPlot
            areaName={c.areaName}
            before={before}
            after={after.status === 'ok' ? afterWeeks(after.data.weekly) : []}
            doneAt={c.reworkDoneAt}
            windowWeeks={v.windowWeeks}
            loadingAfter={after.status === 'loading'}
          />
          <div className="uc-check__judged">
            <p className="ut-body">
              {shares ? `${shares}. ` : ''}
              {verdictLine}
            </p>
            {v.activityChanged && (
              <Notice tone="info" icon={<IconInfo />} title="The team’s hours in this area changed a lot">
                When much more or much less work happens in an area, its share of lost hours moves for reasons of its own, so Undertow does not call this a payoff on its own.
              </Notice>
            )}
            <p className="ut-small">
              Undertow compares the same kinds of issues in the same area before and after; a fall that lines up with the rework correlates with it. It does not claim the rework caused every change.
            </p>
          </div>
        </div>
        <aside className="uc-check__side">
          {b ? <Balance b={b} areaName={c.areaName} /> : <p className="ut-body ut-quiet">The hours come back into view once full weeks after the rework are recorded.</p>}
          <Made c={c} />
          <div className="uc-check__actions">
            <Button variant="secondary" onClick={() => s.navigate(`${PATHS.area(c.areaId)}?period=${c.plan.periodKey}`)}>
              Open {c.areaName}
            </Button>
            {inJira && (
              <Button variant="quiet" icon={<IconChat size={18} />} onClick={() => void rovo.open({ type: 'forge', ...openUndertow(payoffQuestion(c.areaName)) })}>
                Ask Undertow about it
              </Button>
            )}
          </div>
        </aside>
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

/* The case's trench in small: the dotted tide is the share before, the floor the share after (risen when it paid off). */
export function VerdictMark({ c, size = 'm' }: { c: ReworkCase; size?: 'm' | 'l' }) {
  const v = c.verdict;
  const W = size === 'l' ? 120 : 28;
  const H = size === 'l' ? 72 : 20;
  const top = size === 'l' ? 10 : 4;
  const k = (H - top - 4) / Math.max(v.beforeShare, v.afterShare ?? 0, 0.05);
  const before = top + v.beforeShare * k;
  const after = v.afterShare !== undefined ? top + v.afterShare * k : null;
  const floor = after ?? before;
  const x1 = W * 0.2;
  const x2 = W * 0.8;
  return (
    <svg className="uc-vmark" data-size={size} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <rect x="0" y={top} width={W} height={H - top} className="uc-vmark__water" />
      <path d={`M0 ${top + 2} H${x1 - 3} L${x1} ${floor} H${x2} L${x2 + 3} ${top + 2} H${W} V${H} H0 Z`} className="uc-vmark__ground" data-rose={after !== null && after < before - 0.5 ? true : undefined} />
      {after !== null && <path d={`M${x1} ${before} H${x2}`} className="uc-vmark__tide" />}
      <path d={`M0 ${top} H${W}`} className="uc-vmark__surface" />
    </svg>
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
