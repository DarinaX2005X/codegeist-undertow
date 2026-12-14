// One area at a deep link (/area/<id>?period=): its leak and what it is made of, week by week, the issues behind
// every number, where the trouble clusters, linked code activity, the team's notes and earlier cases, and
// "Build the case" as the one primary action.
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Button, FeatureTax, Figure, IconAlert, IconBug, IconFeature, IconIncident, IconReopen, IssueKey, Notice, Receipts, Sounding,
} from '@kit';
import type { Area, LossKind } from '@kit';
import type { AreaView, DevActivity } from '@contract';
import type { CasePlan, MapResult, Receipt, ReworkCase } from '@engine-types';
import {
  NO_AREA_ID, basisWord, dateText, featureTaxHours, fmtH, fmtWhole, fmtX, inProductOrder, periodPhrase, r1, rangeText, taxSentence,
  toKitArea, unplannedHours,
} from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { previousPeriod } from '../shell/periods';
import { ReceiptsSheet } from './ReceiptsSheet';
import type { ReceiptsRequest } from './ReceiptsSheet';
import { Trend } from './Trend';
import { AreaTrench } from './AreaTrench';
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
  return <AreaBody a={area.data} map={map.status === 'ok' ? map.data : null} prevHours={prevHours} prevLabel={prev.label} />;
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

const KIND_ROWS: { kind: LossKind; label: string; icon: ReactNode }[] = [
  { kind: 'bug', label: 'Bugs', icon: <IconBug size={18} /> },
  { kind: 'incident', label: 'Incidents', icon: <IconIncident size={18} /> },
  { kind: 'reopened', label: 'Reopened work', icon: <IconReopen size={18} /> },
  { kind: 'feature', label: 'Slower features', icon: <IconFeature size={18} /> },
];

function AreaBody({ a, map, prevHours, prevLabel }: { a: AreaView; map: MapResult | null; prevHours: number | null; prevLabel: string }) {
  const s = useShell();
  const [receipts, setReceipts] = useState<ReceiptsRequest | null>(null);
  const kit = useMemo(() => toKitArea(a, prevHours), [a, prevHours]);
  const phrase = periodPhrase({ key: s.period, label: map?.period.label ?? s.periods.find((p) => p.id === s.period)?.label ?? '' });
  const noArea = a.area.id === NO_AREA_ID;
  const plan = useCall('previewCase', noArea ? null : { dataset: s.dataset, period: s.period, areaId: a.area.id });
  const dev = useCall('getDevActivity', { dataset: s.dataset, areaId: a.area.id });

  const strip = useMemo(
    () => (map ? inProductOrder(map.areas.filter((x) => x.area.id !== NO_AREA_ID || x.leak.hours > 0).map((x) => toKitArea(x, null)), map.dataset === 'sample') : []),
    [map],
  );
  const ranked = map ? [...map.areas].filter((x) => x.area.id !== NO_AREA_ID).sort((x, y) => y.leak.hours - x.leak.hours) : [];
  const rank = ranked.findIndex((x) => x.area.id === a.area.id);
  const u = unplannedHours(a);
  const f = featureTaxHours(a);
  const where = noArea ? 'in issues with no area' : `in ${a.area.name}`;
  const open = (r: Omit<ReceiptsRequest, 'area'> & { area?: Area }) => () => setReceipts({ area: kit, ...r });
  const all: LossKind[] = ['bug', 'incident', 'reopened', 'feature'];

  return (
    <main className="ut-page ut-area" aria-labelledby="ut-area-title">
      <div className="ut-gutter">
        <Crumbs name={a.area.name} />
      </div>
      <div className="ut-area__grid ut-gutter">
        <aside className="ut-area__side">
          <header className="ut-area__titles">
            <h1 className="ut-title" id="ut-area-title">{a.area.name}</h1>
            <p className="ut-small">{map ? `${map.period.label}, ${rangeText(map.period.from, map.period.to)}` : ''}</p>
          </header>
          <Figure
            size="xl"
            value={a.leak.hours}
            format={fmtH}
            caption={`lost ${phrase} to ${u > 0 && f > 0 ? 'fixes and slower features' : f > 0 ? 'slower features' : 'bugs, incidents and reopened work'}`}
            compare={prevHours != null ? { value: prevHours, label: prevLabel } : undefined}
            loggedShare={a.leak.hours > 0 ? a.leak.loggedShare : undefined}
            onOpen={open({ title: `Lost ${where} ${phrase}`, hours: a.leak.hours, kinds: all, note: basisWord(a.leak) })}
            openLabel={`Open the ${kit.issues.length} issues behind ${fmtH(a.leak.hours)} hours`}
          />
          {strip.length > 1 && (
            <div className="ut-area__strip">
              <Sounding areas={strip} selectedId={a.area.id} mini height={56} />
              {rank >= 0 && <p className="ut-small">{rankSentence(ranked, rank)}</p>}
            </div>
          )}
          {!noArea && <CaseAction areaName={a.area.name} areaId={a.area.id} plan={plan} />}
        </aside>

        <div className="ut-area__main">
          <section className="ut-area__section" aria-labelledby="ut-made">
            <h2 className="ut-heading" id="ut-made">What the {fmtWhole(a.leak.hours)} hours are made of</h2>
            {a.leak.hours > 0 ? (
              <AreaTrench
                area={kit}
                depth={Math.round(150 + 210 * (a.leak.hours / Math.max(a.leak.hours, ...(map?.areas.map((x) => x.leak.hours) ?? [0]))))}
                totalLabel={`lost ${phrase}`}
                layers={KIND_ROWS.map((k) => {
                  const n = kit.issues.filter((i) => i.kind === k.kind).length;
                  return { ...k, note: k.kind === 'feature' ? featureRowNote(a) : `${n} ${n === 1 ? 'issue' : 'issues'}` };
                })}
                onOpen={(kind) => {
                  const k = KIND_ROWS.find((x) => x.kind === kind)!;
                  setReceipts({
                    area: kit,
                    title: `${k.label} ${where} ${phrase}`,
                    hours: kit.byKind[kind],
                    kinds: [kind],
                    note: kind === 'feature' ? 'Each feature counts the hours it took beyond a typical feature elsewhere in the product.' : undefined,
                  });
                }}
              />
            ) : (
              <p className="ut-body ut-quiet">Nothing {where} was lost to bugs, incidents, reopened work or slower features {phrase}.</p>
            )}
            {a.leak.hours > 0 && <p className="ut-small ut-area__absent">{absentWords(kit, a)}</p>}
            {a.invested.hours > 0 && (
              <button
                className="ut-area__invested"
                onClick={open({ title: `Already invested in debt ${where} ${phrase}`, hours: a.invested.hours, kinds: [], plain: a.invested.receipts, note: 'Refactoring and tech-debt issues. Undertow counts them apart: this is time spent paying debt down, not time lost to it.' })}
              >
                <span className="ut-small">Already invested in paying debt down, not counted as lost</span>
                <span className="ut-fig-m">
                  {fmtH(a.invested.hours)}
                  <span className="ut-figure__unit"> h</span>
                </span>
              </button>
            )}
          </section>

          <section className="ut-area__section" aria-labelledby="ut-weeks">
            <h2 className="ut-heading" id="ut-weeks">Week by week</h2>
            <Trend weeks={a.weekly} areaName={a.area.name} />
          </section>

          <section className="ut-area__section" aria-labelledby="ut-went">
            <h2 className="ut-heading" id="ut-went">The issues behind the {fmtWhole(a.leak.hours)} hours</h2>
            {kit.issues.length ? (
              <Receipts area={kit} kinds={all} limit={5} keyLink={s.issueLink} />
            ) : (
              <p className="ut-body ut-quiet">No issue {where} cost hours to fixes or slower features {phrase}.</p>
            )}
          </section>

          <section className="ut-area__section" aria-labelledby="ut-tax">
            <h2 className="ut-heading" id="ut-tax">Feature tax</h2>
            {a.featureTax.status === 'clear' && a.featureTax.medianHoursRest !== undefined && kit.features.length > 0 ? (
              <>
                <p className="ut-body ut-area__prose">
                  Likely between {a.featureTax.low?.toFixed(1)} and {a.featureTax.high?.toFixed(1)} times, from {a.featureTax.n} features finished {phrase}. Each feature that ran long counts only the hours beyond a typical feature elsewhere, {fmtH(a.featureTax.medianHoursRest)} h{a.featureTax.perPoint ? ' per story point' : ''}.
                </p>
                <FeatureTax area={kit} productMedian={a.featureTax.medianHoursRest} keyLink={s.issueLink} />
              </>
            ) : (
              <p className="ut-body ut-area__prose">{taxSentence(a.featureTax, a.area.name)}</p>
            )}
          </section>

          {plan.status === 'ok' && plan.data.stories.length > 0 && (
            <section className="ut-area__section" aria-labelledby="ut-clusters">
              <h2 className="ut-heading" id="ut-clusters">Where the trouble clusters</h2>
              <p className="ut-small ut-area__prose">Unplanned issues grouped by the component, label or words they share. The case turns each group into one rework story.</p>
              <Clusters plan={plan.data} kit={kit} onOpen={(r) => setReceipts(r)} />
            </section>
          )}

          <section className="ut-area__section" aria-labelledby="ut-code">
            <h2 className="ut-heading" id="ut-code">Code and teams behind the costliest issues</h2>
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

function rankSentence(ranked: MapResult['areas'], i: number): string {
  const me = ranked[i]!;
  if (i === 0) {
    const next = ranked[1];
    return next ? `The most of ${ranked.length} areas, ${fmtH(r1(me.leak.hours - next.leak.hours))} h more than ${next.area.name}` : 'The only area in this map';
  }
  const top = ranked[0]!;
  return `${ordinal(i + 1)} of ${ranked.length} areas, ${fmtH(r1(top.leak.hours - me.leak.hours))} h less than ${top.area.name}`;
}

const ordinal = (n: number) => ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'][n - 1] ?? `Number ${n}`;

/** The kinds that cost nothing here, said once under the trench, so a missing layer is not a mystery. */
function absentWords(kit: Area, a: AreaView): string {
  const none: string[] = [];
  if (kit.byKind.bug <= 0) none.push('bugs');
  if (kit.byKind.incident <= 0) none.push('incidents');
  if (kit.byKind.reopened <= 0) none.push('reopened work');
  const parts: string[] = [];
  if (none.length) parts.push(`No hours went to ${none.length > 1 ? `${none.slice(0, -1).join(', ')} or ${none[none.length - 1]}` : none[0]} in this period.`);
  if (kit.byKind.feature <= 0) parts.push(`Slower features add nothing here: ${featureRowNote(a).replace('not counted: ', '')}.`);
  return parts.join(' ');
}

function featureRowNote(a: AreaView): string {
  const t = a.featureTax;
  if (t.status === 'clear' && t.multiplier !== undefined) return `features take ${fmtX(t.multiplier)} as long as elsewhere, ${t.excess.receipts.length} ran long`;
  if (t.status === 'unclear') return `not counted: ${fmtX(t.multiplier ?? 1)} over ${t.n} features is not clear yet`;
  return t.n === 0 ? 'not counted: no feature finished' : `not counted: ${t.n} finished feature${t.n === 1 ? '' : 's'}, too few`;
}

function CaseAction({ areaName, areaId, plan }: { areaName: string; areaId: string; plan: ReturnType<typeof useCall<'previewCase'>> }) {
  const s = useShell();
  if (plan.status === 'loading')
    return (
      <div className="ut-area__cta">
        <Button variant="primary" wide pending="Working out the rework plan">Build the case</Button>
      </div>
    );
  const none = (plan.status === 'ok' && plan.data.paybackWeeks === null) || (plan.status === 'error' && plan.error.code === 'NO_CASE_POSSIBLE');
  if (none)
    return (
      <div className="ut-area__cta ut-area__typical">
        <p className="ut-body">{areaName} leaks no more than a typical area, so there is no rework case to make here.</p>
        <p className="ut-small">A case needs a share of lost hours above the median of the other areas; the savings would not pay the rework back.</p>
      </div>
    );
  const p = plan.status === 'ok' ? plan.data : null;
  return (
    <div className="ut-area__cta">
      <Button variant="primary" wide onClick={() => s.navigate(PATHS.buildCase(areaId))}>
        Build the case for {areaName}
      </Button>
      <p className="ut-small">
        {p
          ? `Creates a Confluence page for your manager and a Jira epic with ${p.stories.length} rework ${p.stories.length === 1 ? 'story' : 'stories'}. ${paybackWords(p)}`
          : 'Creates a Confluence page for your manager and a Jira epic with the rework stories. Nothing is created until you confirm.'}
      </p>
    </div>
  );
}

function paybackWords(p: CasePlan): string {
  const w = p.paybackWeeks;
  if (!w) return '';
  const r = (x: number) => Math.max(1, Math.round(x));
  const range = r(w.low) !== r(w.high) ? `, between ${r(w.low)} and ${r(w.high)}` : '';
  return `The rework costs about ${fmtWhole(p.costHours)} hours and pays back in about ${r(w.mid)} weeks${range}.`;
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
  if (failed) return <p className="ut-body ut-quiet">Jira did not answer about linked code activity. The rest of this page is not affected.</p>;
  if (!dev) return <p className="ut-small">Asking Jira for linked pull requests and deployments</p>;
  if (!dev.available || (!dev.pullRequests.length && !dev.deployments.length && !dev.teams.length))
    return <p className="ut-body ut-quiet ut-area__prose">{dev.reason ?? 'No pull requests or deployments are linked to the costliest issues here.'}</p>;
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
          <h3 className="ut-label">Teams of the people who worked on them</h3>
          <p className="ut-body">{dev.teams.map((t) => t.name).join(', ')}</p>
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
