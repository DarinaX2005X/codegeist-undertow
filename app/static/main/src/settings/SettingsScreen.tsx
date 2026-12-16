// Settings: what Undertow reads in your Jira and how it counts. Each choice says, where it is made, what it changes,
// with the counts of the chosen projects beside it. One save, optimistic, that loses honestly to a newer version.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, ChoiceList, Field, IconAlert, IconCheck, IconInfo, Notice, Segmented } from '@kit';
import type { ApiError, ProjectInfo, ScopePreview } from '@contract';
import type { Kind, PeriodKey, Settings } from '@engine-types';
import { api } from '../api/client';
import { dateText } from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { Choose } from '../cases/Choose';
import { SampleProject } from '../start/SampleProject';
import { KINDS, anchoredPeriod, autoChoice, caught, isQuiet, lookbackToReach, n, useScope } from './scope';
import type { ScopeState } from './scope';
import './settings.css';

const LOOKBACKS = [90, 180, 365, 730];
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'SEK', 'PLN', 'INR', 'JPY'];
/** Fields whose change means Jira is read again. */
const READS: (keyof Settings)[] = ['projectKeys', 'lookbackDays', 'areaSource', 'labelPrefix', 'areaLabels', 'kindMap'];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function SettingsScreen() {
  const s = useShell();
  const [base, setBase] = useState<Settings>(s.overview.settings);
  const [draft, setDraft] = useState<Settings>(s.overview.settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [conflict, setConflict] = useState<Settings | null>(null);
  const projects = useCall('listProjects', undefined);
  const scope = useScope(draft.projectKeys, draft.lookbackDays);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setSaved(null);
    setDraft((d) => ({ ...d, [k]: v }));
  };

  useEffect(() => {
    if (!s.query.get('section')) return;
    document.getElementById(`us-${s.query.get('section')}`)?.scrollIntoView({ block: 'start' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = (Object.keys(draft) as (keyof Settings)[]).filter((k) => k !== 'version' && !same(draft[k], base[k]));
  const reads = changed.some((k) => READS.includes(k));
  const rateErr = draft.hourlyRate !== undefined && (!Number.isFinite(draft.hourlyRate) || draft.hourlyRate < 0 || draft.hourlyRate > 100_000) ? 'Between 0 and 100,000' : undefined;

  const save = async (version = base.version) => {
    setSaving(true);
    setError(null);
    const patch: Record<string, unknown> = {};
    for (const k of changed) patch[k] = draft[k] === undefined ? null : draft[k];
    const r = await api('saveSettings', { patch: patch as Partial<Settings>, expectedVersion: version });
    setSaving(false);
    if (r.ok) {
      setBase(r.data);
      setDraft(r.data);
      setConflict(null);
      setSaved(reads ? 'Saved. Undertow is reading your Jira again; the map updates when it is done.' : 'Saved.');
      s.refreshOverview();
    } else if (r.error.code === 'VERSION_CONFLICT' && r.error.current) setConflict(r.error.current);
    else setError(r.error);
  };

  const p = scope.status === 'ok' ? scope.data : null;
  const quiet = p && isQuiet(p, s.now) ? p : null;

  return (
    <main className="ut-page us" aria-labelledby="us-title">
      <header className="us__lead ut-gutter">
        <h1 className="ut-title" id="us-title">Jira analysis settings</h1>
        <p className="ut-lead-text">This installation supports one private analysis. The first person to save settings owns the map. Shared Jira issues and Confluence pages keep their own permissions.</p>
      </header>

      <div className="us__body ut-gutter">
        <Section id="projects" title="Projects to analyse" why="Undertow reads their issues, worklogs and status history as you, so only projects you can open are listed. Nothing is written to them.">
          <Projects list={projects.status === 'ok' ? projects.data : null} failed={projects.status === 'error' ? projects.error.message : null} value={draft.projectKeys} onChange={(v) => set('projectKeys', v)} />
          <ScopeLine scope={scope} lookback={draft.lookbackDays} />
        </Section>

        <Section id="lookback" title="How far back" why={`Undertow reads issues updated in this window, at most ${n(p?.cap ?? 5000)} of them, the most recently updated first. A longer window gives steadier feature comparisons and the earlier quarters.`}>
          <Segmented
            label="Look back"
            value={String(LOOKBACKS.includes(draft.lookbackDays) ? draft.lookbackDays : 'other')}
            onChange={(v) => v !== 'other' && set('lookbackDays', Number(v))}
            options={[...LOOKBACKS.map((d) => ({ id: String(d), label: d >= 365 ? `${d / 365} year${d > 365 ? 's' : ''}` : `${d} days` })), ...(LOOKBACKS.includes(draft.lookbackDays) ? [] : [{ id: 'other', label: `${n(draft.lookbackDays)} days` }])]}
          />
          {p && <p className="ut-small">{p.capped ? `${n(p.inLookback)} issues were updated in this window, more than ${n(p.cap)}: Undertow reads the ${n(p.cap)} most recently updated and says so on the map.` : `${n(p.inLookback)} issues were updated in this window, within the ${n(p.cap)} Undertow reads.`}</p>}
          {quiet?.lastActivity && <QuietProjects p={quiet} draft={draft} set={set} />}
        </Section>

        <Section id="areas" title="Areas of the product" why="Every number on the map belongs to an area. Undertow finds areas in components, parent epics or labels; issues with none go to “No area”, which the map shows, never hides.">
          <Areas draft={draft} set={set} scope={p} />
        </Section>

        <Section id="kinds" title="How to classify work" why="Count bugs, incidents and reopened work as fixes. Compare features against typical effort elsewhere. Select the issue types and labels your team uses.">
          <Kinds draft={draft} set={set} scope={scope} />
        </Section>

        <Section id="period" title="Period and the check after" why="The period the map opens with, and how many weeks after a rework Undertow judges whether it paid off.">
          <div className="us__pair">
            <Choose
              label="The map opens on"
              value={draft.defaultPeriod}
              onChange={(v) => set('defaultPeriod', v as PeriodKey)}
              options={periodOptions(s.periods, draft.defaultPeriod, quiet?.lastActivity)}
            />
            <div className="ut-field">
              <span className="ut-label">Check a rework after</span>
              <Segmented label="Weeks after the rework" value={String(draft.afterWindowWeeks)} onChange={(v) => set('afterWindowWeeks', Number(v))} options={[4, 6, 8, 12].map((w) => ({ id: String(w), label: `${w} weeks` }))} />
              <p className="ut-small">A longer window provides more evidence. Large changes in workload can still make a comparison inconclusive.</p>
            </div>
          </div>
        </Section>

        <Section id="money" title="Money" why="Undertow counts in hours. With an hourly cost, cases and pages show money beside the hours; nothing else changes.">
          <div className="us__pair us__pair--rate">
            <Field
              label="Hourly cost of an engineer"
              value={draft.hourlyRate !== undefined ? String(draft.hourlyRate) : ''}
              onChange={(v) => set('hourlyRate', v.trim() === '' ? undefined : Number(v.replace(',', '.')))}
              placeholder="Not set"
              suffix="an hour"
              error={rateErr}
              hint="Leave it empty to show hours only."
            />
            <Choose label="Currency" value={draft.currency ?? 'USD'} onChange={(v) => set('currency', v)} options={CURRENCIES.map((c) => ({ id: c, label: c }))} />
          </div>
        </Section>

        <Section id="where" title="Where cases go" why="The defaults the case builder starts from. You can choose others each time.">
          <Where draft={draft} set={set} projects={projects.status === 'ok' ? projects.data : []} />
        </Section>

        <Section id="sample" title="The sample project" why="The sample can live in your Jira as a real project, so its keys open real issues and a case on it creates a real epic and page.">
          <SampleProject />
        </Section>
      </div>

      <div className="us__bar" data-dirty={changed.length > 0 || undefined}>
        <div className="us__barin ut-gutter">
          {conflict ? (
            <Conflict mine={draft} theirs={conflict} onKeepMine={() => save(conflict.version)} onTakeTheirs={() => { setBase(conflict); setDraft(conflict); setConflict(null); s.refreshOverview(); }} saving={saving} />
          ) : (
            <>
              <p className="ut-small us__state" aria-live="polite">
                {saved ? (
                  <>
                    <IconCheck size={16} /> {saved}
                  </>
                ) : changed.length ? (
                  `${changed.length} ${changed.length === 1 ? 'change' : 'changes'} not saved yet${reads ? '. Saving reads the chosen projects again, as you; the current map stays until the new one is ready.' : '.'}`
                ) : (
                  'Everything here is saved.'
                )}
              </p>
              {error && <p className="ut-field__error">{error.message} Your changes are still here.</p>}
              <div className="us__buttons">
                {changed.length > 0 && (
                  <Button variant="quiet" onClick={() => { setDraft(base); setError(null); }}>
                    Undo changes
                  </Button>
                )}
                <Button variant="primary" disabled={!changed.length || !!rateErr || (changed.includes('projectKeys') && !draft.projectKeys.length && !base.projectKeys.length)} pending={saving ? 'Saving' : false} onClick={() => save()}>
                  {reads ? 'Save and read Jira again' : 'Save'}
                </Button>
                {saved && reads && (
                  <Button variant="secondary" onClick={() => s.setDataset('site')}>
                    Open the map of your Jira
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function Section({ id, title, why, children }: { id: string; title: string; why: string; children: ReactNode }) {
  return (
    <section className="us__section" id={`us-${id}`} aria-labelledby={`us-${id}-h`}>
      <div className="us__say">
        <h2 className="ut-heading" id={`us-${id}-h`}>{title}</h2>
        <p className="ut-small">{why}</p>
      </div>
      <div className="us__controls">{children}</div>
    </section>
  );
}

/* ---------- projects ---------- */

function Projects({ list, failed, value, onChange }: { list: ProjectInfo[] | null; failed: string | null; value: string[]; onChange: (v: string[]) => void }) {
  const [all, setAll] = useState(false);
  if (failed) return <Notice tone="problem" icon={<IconAlert />} title="Jira did not list your projects">{failed}</Notice>;
  if (!list) return <p className="ut-small">Reading the projects you can open</p>;
  if (!list.length) return <p className="ut-body ut-quiet">You cannot open any Jira project on this site yet, so there is nothing to analyse.</p>;
  const sorted = [...list].sort((a, b) => Number(value.includes(b.key)) - Number(value.includes(a.key)) || Number(b.key === 'PLAT') - Number(a.key === 'PLAT'));
  const shown = all ? sorted : sorted.slice(0, 8);
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  return (
    <div className="us-projects">
      <ul className="us-projects__list">
        {shown.map((p) => (
          <li key={p.key}>
            <button role="checkbox" aria-checked={value.includes(p.key)} className="us-check" onClick={() => toggle(p.key)}>
              <span className="us-check__box" aria-hidden>{value.includes(p.key) && <IconCheck size={14} />}</span>
              <span className="us-check__name">
                <span className="ut-body">{p.name}</span>
                <span className="ut-small">
                  {p.key}
                  {p.key === 'PLAT' ? ', Atlassian’s sample project on every demo site' : p.key === 'TIDE' ? ', the Undertow sample in your Jira' : ''}
                </span>
              </span>
              {p.issueCount !== undefined && (
                <span className="ut-fig-s us-check__count">
                  {n(p.issueCount)} <span className="ut-figure__unit">issues</span>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {list.length > 8 && (
        <Button variant="quiet" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer projects' : `Show all ${list.length} projects`}
        </Button>
      )}
    </div>
  );
}

function ScopeLine({ scope, lookback }: { scope: ScopeState; lookback: number }) {
  if (scope.status === 'idle') return <p className="ut-small">Choose at least one project.</p>;
  if (scope.status === 'loading') return <p className="ut-small">Counting the issues in these projects</p>;
  if (scope.status === 'off') return <p className="ut-small">Undertow could not count these projects in advance ({scope.message}). They are counted when it reads them.</p>;
  if (scope.status !== 'ok') return null;
  const p = scope.data;
  const share = (x: number) => `${Math.round((x / Math.max(p.inLookback, 1)) * 100)}%`;
  return (
    <dl className="us-facts">
      <div>
        <dt className="ut-small">Issues</dt>
        <dd>
          <span className="ut-fig-m">{n(p.issues)}</span>
          <span className="ut-small"> in all, {n(p.inLookback)} updated in the last {n(lookback)} days</span>
        </dd>
      </div>
      <div>
        <dt className="ut-small">Hours from</dt>
        <dd className="ut-small">
          {p.withWorklogs > 0 ? `worklogs on ${share(p.withWorklogs)} of them` : 'no worklogs'}
          {p.withWorklogs < p.inLookback ? `; the rest are estimated from time in an In Progress status${p.withStatusHistory !== undefined ? ` (${share(p.withStatusHistory)} have one)` : ''}, and every estimate is labelled` : ''}
        </dd>
      </div>
      {p.lastActivity && (
        <div>
          <dt className="ut-small">Active</dt>
          <dd className="ut-small">
            {p.firstActivity ? `${dateText(p.firstActivity)}, ${new Date(p.firstActivity).getUTCFullYear()} to ` : 'until '}
            {dateText(p.lastActivity)}, {new Date(p.lastActivity).getUTCFullYear()}
          </dd>
        </div>
      )}
    </dl>
  );
}

/* Projects whose activity ended long ago (like PLAT): reach back to it and open the map on its last 90 days. */
type SetFn = <K extends keyof Settings>(k: K, v: Settings[K]) => void;

function QuietProjects({ p, draft, set }: { p: ScopePreview; draft: Settings; set: SetFn }) {
  const s = useShell();
  const anchor = anchoredPeriod(p.lastActivity!);
  const reach = lookbackToReach(p.lastActivity!, s.now);
  const applied = draft.lookbackDays >= reach && draft.defaultPeriod === anchor.key;
  return (
    <Notice
      tone="info"
      icon={<IconInfo />}
      title={`Nothing in these projects moved since ${dateText(p.lastActivity!)}, ${new Date(p.lastActivity!).getUTCFullYear()}`}
      action={
        applied ? (
          <p className="ut-small">
            <IconCheck size={14} /> Set: look back {n(reach)} days and open on {anchor.label}.
          </p>
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              set('lookbackDays', reach);
              set('defaultPeriod', anchor.key);
            }}
          >
            Map their last 90 days of activity
          </Button>
        )
      }
    >
      The usual periods end today, so their map would be empty. Undertow can look back {n(reach)} days and open the map on {anchor.label}.
    </Notice>
  );
}

/* ---------- areas ---------- */

function Areas({ draft, set, scope }: { draft: Settings; set: SetFn; scope: ScopePreview | null }) {
  const auto = scope ? autoChoice(scope, draft) : null;
  const pct = (x?: number) => (scope && x !== undefined ? `${Math.round((x / Math.max(scope.inLookback, 1)) * 100)}% of issues` : '');
  const labels = scope ? scope.labels.slice(0, 16) : (draft.areaLabels ?? []).map((name) => ({ name, count: 0 }));
  const ticked = new Set(draft.areaLabels ?? []);
  return (
    <div className="us-areas">
      <ChoiceList
        label="Where areas come from"
        value={draft.areaSource}
        onChange={(v) => set('areaSource', v)}
        options={[
          { id: 'auto', title: 'Automatic', note: auto ? `Now: ${auto.source === 'component' ? 'components' : auto.source === 'epic' ? 'parent epics' : 'area labels'}. ${auto.reason}` : 'Components when half the issues have one, else parent epics, else area labels.' },
          { id: 'component', title: 'Components', note: scope ? `${pct(scope.components.withComponent)} have one` : 'Each component is an area.' },
          { id: 'epic', title: 'Parent epics', note: scope ? `${pct(scope.components.withEpic)} sit under an epic` : 'Each epic is an area.' },
          { id: 'label', title: 'Labels', note: scope?.components.withAreaLabel !== undefined ? `${pct(scope.components.withAreaLabel)} carry an area label` : 'Labels with a prefix, or the labels you tick.' },
        ]}
      />
      {draft.areaSource === 'label' && (
        <div className="us-areas__labels">
          <Field
            label="Label prefix (optional)"
            value={draft.labelPrefix ?? ''}
            onChange={(v) => set('labelPrefix', v.trim() ? v : undefined)}
            inputMode="text"
            placeholder="area:"
            hint="With a prefix, every label that starts with it is an area: area:payments, area:search."
          />
          {!draft.labelPrefix && (
            <div className="ut-field">
              <span className="ut-label">Or tick the labels that are areas</span>
              <Tags
                items={labels.map((l) => ({ name: l.name, count: scope ? l.count : undefined, on: ticked.has(l.name) }))}
                onToggle={(name) => set('areaLabels', ticked.has(name) ? [...ticked].filter((x) => x !== name) : [...ticked, name])}
                empty="No labels found in these projects."
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- kinds ---------- */

function Kinds({ draft, set, scope }: { draft: Settings; set: <K extends keyof Settings>(k: K, v: Settings[K]) => void; scope: ScopeState }) {
  const p = scope.status === 'ok' ? scope.data : null;
  const km = draft.kindMap;
  const move = (field: 'types' | 'labels', name: string, to: Kind) => {
    const next = structuredClone(km);
    const has = next[to][field].some((x) => x.toLowerCase() === name.toLowerCase());
    // a type or label belongs to one kind: ticking it here takes it from any other
    for (const k of Object.keys(next) as Kind[]) next[k][field] = next[k][field].filter((x) => x.toLowerCase() !== name.toLowerCase());
    if (!has) next[to][field].push(name);
    set('kindMap', next);
  };
  const types = p ? p.types : [];
  const labels = p ? p.labels.slice(0, 14) : [];
  const bugsCaught = caught(km.bug, p);
  return (
    <div className="us-kinds">
      {p && bugsCaught !== null && bugsCaught < Math.max(5, p.inLookback * 0.02) && (
        <Notice tone="info" icon={<IconInfo />} title={`Only ${n(bugsCaught)} issues count as bugs in these projects`}>
          Teams often file fixes under another type or a label. Tick the types and labels that mean “something broke” below, and the map counts them as lost.
        </Notice>
      )}
      {KINDS.map(({ kind, title, what }) => {
        const c = caught(km[kind], p);
        const inScope = (field: 'types' | 'labels', list: { name: string; count: number }[]) => {
          const names = new Set(list.map((x) => x.name.toLowerCase()));
          const extra = km[kind][field].filter((x) => !names.has(x.toLowerCase())).map((name) => ({ name, count: undefined as number | undefined }));
          return [...list.map((x) => ({ name: x.name, count: x.count as number | undefined })), ...extra].map((x) => ({
            ...x,
            on: km[kind][field].some((y) => y.toLowerCase() === x.name.toLowerCase()),
            elsewhere: (Object.keys(km) as Kind[]).find((k) => k !== kind && km[k][field].some((y) => y.toLowerCase() === x.name.toLowerCase())),
          }));
        };
        const typeItems = p ? inScope('types', types) : km[kind].types.map((name) => ({ name, count: undefined, on: true, elsewhere: undefined }));
        const labelItems = p ? inScope('labels', labels) : km[kind].labels.map((name) => ({ name, count: undefined, on: true, elsewhere: undefined }));
        return (
          <div className="us-kind" key={kind}>
            <div className="us-kind__head">
              <h3 className="ut-label">{title}</h3>
              <p className="ut-small">{what}</p>
              {c !== null && (
                <p className="us-kind__caught">
                  <span className="ut-fig-m">{n(c)}</span>
                  <span className="ut-small"> issues, about</span>
                </p>
              )}
            </div>
            <div className="us-kind__tags">
              <span className="ut-small us-kind__sub">Types</span>
              <Tags items={typeItems.map((x) => ({ ...x, note: x.elsewhere && !x.on ? `now ${x.elsewhere}` : undefined }))} onToggle={(name) => move('types', name, kind)} empty="No issue types found." />
              <span className="ut-small us-kind__sub">Labels</span>
              <Tags items={labelItems.map((x) => ({ ...x, note: x.elsewhere && !x.on ? `now ${x.elsewhere}` : undefined }))} onToggle={(name) => move('labels', name, kind)} empty="No labels." />
              <AddTag onAdd={(name) => move('labels', name, kind)} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Tags({ items, onToggle, empty }: { items: { name: string; count?: number; on: boolean; note?: string }[]; onToggle: (name: string) => void; empty: string }) {
  if (!items.length) return <p className="ut-small">{empty}</p>;
  return (
    <ul className="us-tags">
      {items.map((t) => (
        <li key={t.name}>
          <button className="us-tag" aria-pressed={t.on} onClick={() => onToggle(t.name)}>
            <span className="us-tag__mark" aria-hidden>{t.on && <IconCheck size={14} />}</span>
            <span>{t.name}</span>
            {t.count !== undefined && <span className="ut-fig-s us-tag__count">{n(t.count)}</span>}
            {t.note && <span className="ut-small us-tag__note">{t.note}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function AddTag({ onAdd }: { onAdd: (name: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form
      className="us-addtag"
      onSubmit={(e) => {
        e.preventDefault();
        const t = v.trim();
        if (t && t.length <= 80) onAdd(t);
        setV('');
      }}
    >
      <label className="ut-visually-hidden" htmlFor={undefined}>Add a label</label>
      <input className="us-addtag__input" value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a label" aria-label="Add a label" />
      <Button variant="quiet" type="submit" disabled={!v.trim()}>
        Add
      </Button>
    </form>
  );
}

/* ---------- where cases go ---------- */

function Where({ draft, set, projects }: { draft: Settings; set: <K extends keyof Settings>(k: K, v: Settings[K]) => void; projects: ProjectInfo[] }) {
  const s = useShell();
  const spaces = useCall('listSpaces', s.overview.confluenceConnected ? undefined : null);
  return (
    <div className="us__pair">
      <Choose
        label="Jira project for epics"
        value={draft.epicProjectKey}
        onChange={(v) => set('epicProjectKey', v)}
        options={projects.map((p) => ({ id: p.key, label: p.name, note: p.key }))}
        placeholder="Ask each time"
      />
      {s.overview.confluenceConnected && !(spaces.status === 'error') ? (
        <Choose
          label="Confluence space for pages"
          value={draft.confluenceSpaceId}
          onChange={(v) => set('confluenceSpaceId', v)}
          options={spaces.status === 'ok' ? spaces.data.map((x) => ({ id: x.id, label: x.name, note: x.key })) : []}
          placeholder={spaces.status === 'loading' ? 'Reading your spaces' : 'Ask each time'}
        />
      ) : (
        <div className="ut-field">
          <span className="ut-label">Confluence space for pages</span>
          <p className="ut-small">Confluence is not connected to Undertow on this site. Cases still create the epic and stories; the page waits until Confluence is connected (Apps, Undertow, in Jira).</p>
        </div>
      )}
    </div>
  );
}

function periodOptions(periods: { id: PeriodKey; label: string; range: string }[], current: PeriodKey, lastActivity?: string) {
  const opts = periods.map((p) => ({ id: p.id as string, label: p.label, note: p.range }));
  if (lastActivity) {
    const a = anchoredPeriod(lastActivity);
    if (!opts.some((o) => o.id === a.key)) opts.push({ id: a.key, label: 'Last 90 days of activity', note: a.label.replace('the 90 days of activity ending ', 'to ') });
  }
  if (!opts.some((o) => o.id === current)) opts.push({ id: current, label: 'Chosen period', note: current.replace('custom:', '').replace('_', ' to ') });
  return opts;
}

/* ---------- a newer version saved elsewhere ---------- */

const FIELD_WORDS: Partial<Record<keyof Settings, string>> = {
  projectKeys: 'projects', lookbackDays: 'how far back', areaSource: 'where areas come from', labelPrefix: 'label prefix', areaLabels: 'area labels',
  kindMap: 'what counts as lost work', hourlyRate: 'hourly cost', currency: 'currency', defaultPeriod: 'opening period', afterWindowWeeks: 'weeks before the check',
  confluenceSpaceId: 'Confluence space', epicProjectKey: 'project for epics',
};

function Conflict({ mine, theirs, onKeepMine, onTakeTheirs, saving }: { mine: Settings; theirs: Settings; onKeepMine: () => void; onTakeTheirs: () => void; saving: boolean }) {
  const diff = useMemo(() => (Object.keys(FIELD_WORDS) as (keyof Settings)[]).filter((k) => !same(mine[k], theirs[k])).map((k) => FIELD_WORDS[k]!), [mine, theirs]);
  return (
    <div className="us__conflict">
      <Notice tone="problem" icon={<IconAlert />} title="Someone saved these settings while you were editing">
        Their version differs from yours in: {diff.join(', ') || 'nothing you changed'}. Keep yours to save over it, or take theirs and start from it. Nothing is lost until you choose.
      </Notice>
      <div className="us__buttons">
        <Button variant="secondary" onClick={onTakeTheirs}>
          Take their settings
        </Button>
        <Button variant="primary" pending={saving ? 'Saving' : false} onClick={onKeepMine}>
          Keep mine and save
        </Button>
      </div>
    </div>
  );
}
