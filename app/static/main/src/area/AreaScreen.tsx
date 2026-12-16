// One area at a deep link (/area/<id>?period=): its leak and what it is made of, week by week, the issues behind
// every number, where the trouble clusters, linked code activity, the team's notes and earlier cases, and
// "Build the case" as the one primary action.
import { useMemo, useState } from 'react';
import {
  Button, FeatureTax, IconAlert, IssueKey, Notice, Sounding,
} from '@kit';
import type { Area, LossKind } from '@kit';
import type { AreaView, DevActivity } from '@contract';
import type { CasePlan, MapResult, Receipt, ReworkCase } from '@engine-types';
import {
  NO_AREA_ID, basisWord, dateText, fmtH, periodPhrase, r1, rangeText, taxSentence,
  toKitArea,
} from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { previousPeriod } from '../shell/periods';
import { ReceiptsSheet } from './ReceiptsSheet';
import type { ReceiptsRequest } from './ReceiptsSheet';
import { quarterBudget, recoveryFrom } from '../cases/Quarter';
import { Trend } from './Trend';
import { AreaTrench } from './AreaTrench';
import { Draft, RovoQuestion } from './Assistant';
import './area.css';

export function AreaScreen({ areaId }: { areaId: string }) {
  const s = useShell();
  const area = useCall('getArea', { dataset: s.dataset, period: s.period, areaId });
  const map = useCall('getMap', { dataset: s.dataset, period: s.period });
  const prev = useMemo(() => previousPeriod(s.period, s.now), [s.period, s.now]);
  const before = useCall('getMap', area.status === 'ok' ? { dataset: s.dataset, period: prev.key } : null, [area.status]);

  if (area.status === 'loading') return <AreaLoading />;
  if (area.status === 'error') {
    const missing = area.error.code === 'AREA_NOT_FOUND';
    return (
      <main className="ut-page ut-area">
        <div className="ut-gutter ut-area__problem">
          <Crumbs name={missing ? 'Not in this map' : 'Area'} />
          <Notice
            tone="problem"
            icon={<IconAlert />}
            title={missing ? `There is no area “${areaId}” in this map` : 'This area could not be opened'}
            action={
              missing ? (
                <Button variant="secondary" onClick={() => s.navigate(PATHS.map)}>Open the map</Button>
              ) : (
                <Button onClick={() => area.reload()}>Try again</Button>
              )
            }
          >
            {missing ? 'It may belong to the other dataset, or its component was renamed. The map shows every area of this period.' : area.error.message}
          </Notice>
        </div>
      </main>
    );
  }
  const prevHours = before.status === 'ok' ? (before.data.areas.find((x) => x.area.id === areaId)?.leak.hours ?? 0) : before.status === 'error' ? null : null;
  return <AreaBody key={JSON.stringify([s.dataset, s.period, areaId])} onSaved={() => area.reload(true)} a={area.data} map={map.status === 'ok' ? map.data : null} prevHours={prevHours} prevLabel={prev.label} />;
}

function Crumbs({ name }: { name: string }) {
  const s = useShell();
  return (
    <nav className="ut-crumbs" aria-label="Breadcrumb">
      <a className="ut-link" href={s.link(PATHS.map)} onClick={(e) => { e.preventDefault(); s.navigate(PATHS.map); }}>
        All areas
      </a>
      <span aria-hidden>/</span>
      <span aria-current="page">{name}</span>
    </nav>
  );
}

function AreaBody({ a, map, prevHours, prevLabel, onSaved }: { onSaved: () => void; a: AreaView; map: MapResult | null; prevHours: number | null; prevLabel: string }) {
  const s = useShell();
  const [receipts, setReceipts] = useState<ReceiptsRequest | null>(null);
  const kit = useMemo(() => toKitArea(a, prevHours), [a, prevHours]);
  const phrase = periodPhrase({ key: s.period, label: map?.period.label ?? s.periods.find((p) => p.id === s.period)?.label ?? '' });
  const noArea = a.area.id === NO_AREA_ID;
  const plan = useCall('previewCase', noArea ? null : { dataset: s.dataset, period: s.period, areaId: a.area.id });
  const dev = useCall('getDevActivity', { dataset: s.dataset, areaId: a.area.id, period: s.period });
  const token = s.query.get('draft');

  const [recovery, setRecovery] = useState(() => recoveryFrom(s.query.get('recovery')));
  const delta = prevHours !== null ? r1(a.leak.hours - prevHours) : null;
  const ranked = map?.areas.filter(x => x.area.id !== NO_AREA_ID) ?? [];
  const rank = ranked.filter(x => x.leak.hours > a.leak.hours).length + 1;
  const where = noArea ? 'in issues with no area' : `in ${a.area.name}`;
  const open = (r: Omit<ReceiptsRequest, 'area'>) => () => setReceipts({ area: kit, ...r });
  const all: LossKind[] = ['bug', 'incident', 'reopened', 'feature'];

  return (
    <main className="ut-page ut-area" aria-labelledby="ut-area-title">
      <div className="ut-gutter">
        <Crumbs name={a.area.name} />
        <div className="ut-area__main">
          {token && <Draft key={token} token={token} areaId={a.area.id} onSaved={onSaved} />}
          <header className="ut-area__intro">
            <div>
              <h1 id="ut-area-title" className="ut-display">{a.area.name}</h1>
              <p className="ut-small">
                {map && rangeText(map.period.from, map.period.to)}
                {!noArea && ranked.length > 1 && a.leak.hours > 0 && ` · #${rank} of ${ranked.length} by combined hours`}
              </p>
            </div>
            <div>
              <div className="ut-area__reading">
                <span className="ut-fig-l">{fmtH(a.leak.hours)} h</span>
                <span className="ut-heading">combined</span>
                {delta !== null && <span className="ut-fig-s" data-change={Math.sign(delta)}>
                  {delta === 0 ? 'Unchanged' : `${delta > 0 ? '+' : '−'}${fmtH(Math.abs(delta))} h`} vs {prevLabel}
                </span>}
              </div>
              <p className="ut-small">{basisWord(a.leak)}</p>
            </div>
            {kit.issues.length > 0 && <Button variant="secondary"
              onClick={open({ title: `Combined hours ${where} ${phrase}`, hours: a.leak.hours, kinds: all, note: basisWord(a.leak) })}>
              View {kit.issues.length} {kit.issues.length === 1 ? 'issue' : 'issues'}
            </Button>}
          </header>
          {a.leak.hours > 0 ? (
            <AreaTrench area={kit} onOpen={(kind, name) => setReceipts({
              area: kit,
              title: `${name} ${where} ${phrase}`,
              hours: kit.byKind[kind],
              kinds: [kind],
              note: kind === 'feature' ? 'Only hours beyond a typical feature elsewhere in the product count here.' : undefined,
            })} />
          ) : (
            <p className="ut-body ut-quiet">No hours associated with fixes or slower features {where} {phrase}.</p>
          )}
          {!noArea && <CaseAction areaName={a.area.name} areaId={a.area.id} plan={plan} recovery={recovery} setRecovery={setRecovery} />}
          <div className="ut-area__research">
            <section className="ut-area__section" aria-labelledby="ut-weeks">
              <h2 className="ut-heading" id="ut-weeks">Combined hours each week</h2>
              <Trend weeks={a.weekly} areaName={a.area.name} />
            </section>
            {plan.status === 'ok' && plan.data.stories.length > 0 && (
              <section className="ut-area__section" aria-labelledby="ut-clusters">
                <h2 className="ut-heading" id="ut-clusters">Which fixes belong together?</h2>
                <Clusters plan={plan.data} kit={kit} onOpen={setReceipts} />
                <p className="ut-small">Issues grouped by component, label or shared words. Each group becomes one story in the proposal.</p>
              </section>
            )}
            {a.invested.hours > 0 && (
              <button className="ut-area__invested" onClick={open({
                title: `Time invested ${where} ${phrase}`,
                hours: a.invested.hours,
                kinds: [],
                plain: a.invested.receipts,
                note: 'Refactoring and tech debt work are tracked separately from hours lost.',
              })}>
                <span>Already spent on reducing technical debt</span>
                <span className="ut-fig-m">{fmtH(a.invested.hours)} h</span>
              </button>
            )}
          </div>
          <section className="ut-area__section" aria-labelledby="ut-tax">
            <h2 className="ut-heading" id="ut-tax">How long do features take?</h2>
            <p className="ut-body ut-area__prose">{taxSentence(a.featureTax, a.area.name)}</p>
            {a.featureTax.status === 'clear' && a.featureTax.medianHoursRest !== undefined && kit.features.length > 0 && (
              <FeatureTax area={kit} productMedian={a.featureTax.medianHoursRest} keyLink={s.issueLink} />
            )}
          </section>
          <section className="ut-area__section" aria-labelledby="ut-code">
            <h2 className="ut-heading" id="ut-code">Who could review the work?</h2>
            <DevBlock dev={dev.status === 'ok' ? dev.data : null} failed={dev.status === 'error'} />
          </section>

          {a.debtNotes.length > 0 && (
            <section className="ut-area__section" aria-labelledby="ut-notes">
              <h2 className="ut-heading" id="ut-notes">Notes from the team</h2>
              <ul className="ut-notes">
                {a.debtNotes.map((n) => (
                  <li key={n.noteId}>
                    <span className="ut-fig-m">
                      {fmtH(n.hours)}
                      <span className="ut-figure__unit"> h</span>
                    </span>
                    <span className="ut-notes__text">
                      <span className="ut-body">{n.note}</span>
                      <span className="ut-small ut-notes__meta">
                        {dateText(n.createdAt)}, logged {n.source === 'mcp' ? 'from a coding assistant' : n.source === 'rovo' ? 'in Rovo' : 'in Undertow'}
                        {n.issueKey && (
                          <>
                            {' '}about <IssueKey k={n.issueKey} {...s.issueLink(n.issueKey)} />
                          </>
                        )}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {a.similarCases.length > 0 && (
            <section className="ut-area__section" aria-labelledby="ut-cases">
              <h2 className="ut-heading" id="ut-cases">Earlier rework here</h2>
              <ul className="ut-cases">
                {a.similarCases.map((c) => (
                  <CaseRow key={c.caseId} c={c} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
      {receipts && <ReceiptsSheet req={receipts} onClose={() => setReceipts(null)} />}
    </main>
  );
}

function CaseAction({ areaName, areaId, plan, recovery, setRecovery }: {
  areaName: string;
  areaId: string;
  plan: ReturnType<typeof useCall<'previewCase'>>;
  recovery: number;
  setRecovery: (pct: number) => void;
}) {
  const s = useShell();
  if (plan.status === 'loading') return <p className="ut-body" role="status">Estimating the cost of a fix…</p>;
  if (plan.status === 'error' && plan.error.code !== 'NO_CASE_POSSIBLE') return (
    <div className="ut-area__fallback">
      <p className="ut-body">Could not load a rework proposal.</p>
      <Button variant="secondary" onClick={() => plan.reload()}>Try again</Button>
      <RovoQuestion name={areaName} />
    </div>
  );
  if (plan.status !== 'ok' || !plan.data.paybackWeeks) return (
    <div className="ut-area__fallback">
      <p className="ut-body">A proposal needs evidence that fixes and slower features account for a larger share of hours here than the median elsewhere. We don’t have that evidence yet.</p>
      <RovoQuestion name={areaName} />
    </div>
  );

  const p = plan.data;
  const { budget, balance, gap } = quarterBudget({plan: p, recovery});
  return (
    <section className="ut-area__scenario" aria-label="Rework proposal">
      <div>
        <h2 className="ut-heading">Can a fix pay off in 13 weeks?</h2>
        <p className="ut-small">Matching the median share in other areas could free {fmtH(p.savingsPerWeek.mid)} h a week.</p>
        <label className="ut-label">
          <span>Share of potential savings recovered</span>
          <span className="ut-fig-m">{recovery}%</span>
          <input type="range" min="1" max="100" value={recovery} aria-valuetext={recovery + '%'} aria-label="Share of potential savings recovered" onChange={e => setRecovery(Number(e.target.value))} />
        </label>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <p className="ut-small">Estimated balance after 13 weeks</p>
        <p className="ut-fig-l" data-change={-Math.sign(gap)}>{balance}</p>
        <p className="ut-body">{fmtH(budget)} h back − {fmtH(p.costHours)} h to fix</p>
      </div>
      <div className="ut-area__actions">
        <Button variant="primary" onClick={() => s.navigate(PATHS.buildCase(areaId) + '?recovery=' + recovery)}>
          Build the case for {areaName}
        </Button>
        <RovoQuestion name={areaName} />
        <p className="ut-small">Preview the epic before creating it in Jira.</p>
      </div>
    </section>
  );
}

/** "label:currency" → Currency, "issues labelled currency"; the remainder → "Everything else". */
function clusterName(key: string): { name: string; why: string } {
  if (key === 'remainder') return { name: 'Everything else', why: 'that share no theme' };
  const i = key.indexOf(':');
  const kind = i > 0 ? key.slice(0, i) : '';
  const value = i > 0 ? key.slice(i + 1) : key;
  const name = value.charAt(0).toUpperCase() + value.slice(1);
  if (kind === 'label') return { name, why: `labelled “${value}”` };
  if (kind === 'component') return { name, why: `in the component ${value}` };
  return { name, why: `that mention “${value}”` };
}

function Clusters({ plan, kit, onOpen }: { plan: CasePlan; kit: Area; onOpen: (r: ReceiptsRequest) => void }) {
  const kindOf = (r: Receipt): LossKind => (r.kind === 'bug' ? 'bug' : r.kind === 'incident' ? 'incident' : 'reopened');
  const max = Math.max(...plan.stories.map((st) => st.receipts.reduce((t, r) => t + r.contribution, 0)), 0.1);
  return (
    <ul className="ut-clusters">
      {plan.stories.map((st) => {
        const hours = r1(st.receipts.reduce((t, r) => t + r.contribution, 0));
        const issues = st.receipts.map((r) => ({ key: r.issueKey, summary: r.summary, kind: kindOf(r), hours: r.contribution, basis: r.hoursSource === 'logged' ? ('logged' as const) : ('estimated' as const), status: r.reason }));
        const view: Area = { ...kit, issues, byKind: { bug: 0, incident: 0, reopened: 0, feature: 0 } };
        issues.forEach((i) => (view.byKind[i.kind] = r1(view.byKind[i.kind] + i.hours)));
        return (
          <li key={st.clusterKey}>
            <button className="ut-clusters__row" onClick={() => onOpen({ title: st.title, hours, area: view, kinds: ['bug', 'incident', 'reopened'] })}>
              <span className="ut-clusters__what">
                <span className="ut-body">{clusterName(st.clusterKey).name}</span>
                <span className="ut-small">
                  {st.receipts.length} {st.receipts.length === 1 ? 'issue' : 'issues'} {clusterName(st.clusterKey).why}
                </span>
              </span>
              <span className="ut-clusters__bar" aria-hidden>
                <span style={{ width: `${(hours / max) * 100}%` }} />
              </span>
              <span className="ut-fig-m">
                {fmtH(hours)}
                <span className="ut-figure__unit"> h</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DevBlock({ dev, failed }: { dev: DevActivity | null; failed: boolean }) {
  if (failed) return <p className="ut-body ut-quiet">Could not load team suggestions. The rest of this page is not affected.</p>;
  if (!dev) return <p className="ut-small">Checking assignees and team memberships…</p>;
  if (!dev.available || (!dev.pullRequests.length && !dev.deployments.length && !dev.teams.length))
    return <p className="ut-body ut-quiet ut-area__prose">{dev.reason ?? 'No team memberships are visible for these issues.'}</p>;
  const rows = (title: string, items: DevActivity['pullRequests']) =>
    items.length ? (
      <div className="ut-dev__group">
        <h3 className="ut-label">{title}</h3>
        <ul className="ut-dev__rows">
          {items.map((d) => (
            <li key={d.id}>
              {d.url ? <a className="ut-link" href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : <span>{d.title}</span>}
              <span className="ut-small">{[d.status, d.issueKey].filter(Boolean).join(', ')}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className="ut-dev">
      {rows('Pull requests', dev.pullRequests)}
      {rows('Deployments', dev.deployments)}
      {dev.teams.length > 0 && (
        <div className="ut-dev__group">
          <h3 className="ut-label">Teams of current Jira assignees</h3>
          <p className="ut-body">{dev.teams.map((t) => t.name).join(', ')}</p>
          <p className="ut-small">{dev.reason}</p>
        </div>
      )}
    </div>
  );
}

const VERDICT_WORD: Record<ReworkCase['verdict']['state'], string> = {
  waiting: 'Waiting for the rework',
  measuring: 'Measuring',
  paid_off: 'Paid off',
  not_clear: 'Not clear yet',
  no_improvement: 'No improvement',
};

/** The verdict's sentence without the state word the label above it already says ("Not clear yet: after…" → "After…"). */
function withoutLead(sentence: string, word: string): string {
  if (!sentence.toLowerCase().startsWith(`${word.toLowerCase()}:`)) return sentence;
  const rest = sentence.slice(word.length + 1).trim();
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/* The case's own trench in small: the dotted tide is the leak share before the rework, the floor the share after it.
   Paid off, the seabed has risen; still waiting or measuring, there is only the tide and the surface. */
function CaseMark({ v }: { v: ReworkCase['verdict'] }) {
  const k = 40; // px for a share of 1
  const y = (share: number) => 6 + Math.min(1, share) * k;
  const before = y(v.beforeShare);
  const after = v.afterShare !== undefined ? y(v.afterShare) : null;
  return (
    <svg className="ut-cases__mark" width="44" height="34" viewBox="0 0 44 34" aria-hidden>
      <rect x="0" y="6" width="44" height="28" className="ut-cases__water" />
      <path d={`M0 9 H8 L12 ${Math.max(after ?? before, 10)} H32 L36 9 H44 V34 H0 Z`} className="ut-cases__ground" data-after={after !== null || undefined} />
      <path d={`M10 ${before} H34`} className="ut-cases__tide" />
      <path d="M0 6 H44" className="ut-cases__surface" />
    </svg>
  );
}

function CaseRow({ c }: { c: ReworkCase }) {
  const s = useShell();
  const canOpen = s.has(PATHS.case(c.caseId));
  return (
    <li className="ut-cases__row" data-verdict={c.verdict.state}>
      <CaseMark v={c.verdict} />
      <span className="ut-cases__what">
        <span className="ut-label">
          {VERDICT_WORD[c.verdict.state]}
          <span className="ut-small">. Rework case of {dateText(c.createdAt)}{c.epicKey ? `, epic ${c.epicKey}` : ''}</span>
        </span>
        <span className="ut-body">{withoutLead(c.verdict.sentence, VERDICT_WORD[c.verdict.state])}</span>
      </span>
      {canOpen && (
        <Button variant="quiet" onClick={() => s.navigate(PATHS.case(c.caseId))}>
          Open the case
        </Button>
      )}
    </li>
  );
}

function AreaLoading() {
  return (
    <main className="ut-page ut-area" aria-busy>
      <div className="ut-area__grid ut-gutter">
        <aside className="ut-area__side">
          <div className="ut-skel ut-skel--title" />
          <div className="ut-skel ut-skel--fig" />
          <div className="ut-skel ut-skel--line" />
        </aside>
        <div className="ut-area__main">
          <Sounding areas={[]} orientation="across" state="loading" stage="Adding up the hours of this area" height={220} />
        </div>
      </div>
    </main>
  );
}
