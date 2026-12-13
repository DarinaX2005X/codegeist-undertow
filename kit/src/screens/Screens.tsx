import { useMemo, useState } from 'react';
import { PERIODS } from '../data/sample';
import {
  PRODUCT_FEATURE_MEDIAN_HOURS, SAMPLE_AREAS, SAMPLE_CASE, SAMPLE_CHECK, deriveCase, deriveCheck, fmtHours, fmtTax,
} from '../data/derive';
import type { Area } from '../data/derive';
import { Logo, Mark } from '../components/Mark';
import { Button, ChoiceList, Dialog, Field, IssueKey, Notice, PeriodPicker, Segmented, TextLink } from '../components/Controls';
import { Figure, basisText } from '../components/Figure';
import { Sounding, SoundingKey } from '../components/Sounding';
import { FeatureTax, Receipts } from '../components/Receipts';
import { CaseSheets, CaseStages, PaybackCheck } from '../components/Case';
import type { CaseState } from '../components/Case';
import { IconInfo, IconSettings } from '../components/Icons';

/*
  Composed screens: how the parts stand together in this world.
  The section is always the largest thing on the map; the statement above it is
  computed from the same records; sheets stand on the chart and overlap it.
*/

/* product order: the way a customer walks through the store, so the section reads like the product */
const JOURNEY = ['onboarding', 'auth', 'search', 'checkout', 'payments', 'notifications'];
export const byJourney = (areas: Area[]) => JOURNEY.map((id) => areas.find((a) => a.id === id)!).filter(Boolean);

const period = PERIODS[2];
const periodPhrase = 'last quarter';

function TopBar({ children }: { children?: React.ReactNode }) {
  return (
    <header className="ut-bar">
      <Logo height={22} />
      <div className="ut-bar__tools">{children}</div>
    </header>
  );
}

/* ---------- 1. The map: the first screen of the global page ---------- */
export function MapScreen({ initialSelected = 'payments', forceOrientation }: { initialSelected?: string; forceOrientation?: 'across' | 'down' }) {
  const areas = useMemo(() => byJourney(SAMPLE_AREAS), []);
  const [selected, setSelected] = useState(initialSelected);
  const [periodId, setPeriodId] = useState(period.id);
  const [source, setSource] = useState<'sample' | 'mine'>('sample');
  const area = areas.find((a) => a.id === selected)!;
  const worst = [...areas].sort((a, b) => b.lostHours - a.lostHours)[0];

  return (
    <div className="ut-root ut-screen ut-map">
      <TopBar>
        <Segmented
          label="Whose data"
          value={source}
          onChange={setSource}
          options={[
            { id: 'sample', label: 'Sample store' },
            { id: 'mine', label: 'Your Jira' },
          ]}
        />
        <PeriodPicker options={PERIODS} value={periodId} onChange={setPeriodId} />
        <button className="ut-iconbtn" aria-label="Settings: hourly rate, areas, period">
          <IconSettings />
        </button>
      </TopBar>

      <section className="ut-map__lead">
        <h1 className="ut-display ut-map__statement">
          {worst.name} lost {fmtHours(worst.lostHours)} hours to bugs, incidents and reopened work {periodPhrase}
        </h1>
        <p className="ut-map__sub">
          Features there take {worst.featureTax.toFixed(1)} times as long as the product median. Every number on this page opens the Jira issues it is counted from.
        </p>
        {source === 'sample' && (
          <p className="ut-map__sample">
            <IconInfo size={18} /> This is a sample online store with a quarter of history. Switch to Your Jira to map your own projects.
          </p>
        )}
      </section>

      <div className="ut-map__sea">
        <Sounding areas={areas} selectedId={selected} onSelect={setSelected} previousLabel="Q2" orientation={forceOrientation ?? 'auto'} />
      </div>

      <div className="ut-map__below">
        <article className="ut-sheet ut-map__area" aria-label={`${area.name} in ${period.label.toLowerCase()}`}>
          <header className="ut-map__areahead">
            <h2 className="ut-title">{area.name}</h2>
            <span className="ut-small">{period.range}</span>
          </header>
          <div className="ut-map__areafigs">
            <Figure
              size="xl"
              value={area.lostHours}
              caption="lost to bugs, incidents and reopened work"
              compare={area.previousLostHours != null ? { value: area.previousLostHours, label: 'Q2' } : undefined}
              loggedShare={area.loggedShare}
              onOpen={() => {}}
              openLabel={`Open the ${area.issues.length} issues behind ${area.lostHours} hours`}
            />
            <Figure
              size="l"
              unit="×"
              value={area.featureTax}
              format={(n) => n.toFixed(1)}
              caption={`an ordinary feature here takes ${fmtHours(area.featureMedianHours)} h of work, the product median is ${fmtHours(PRODUCT_FEATURE_MEDIAN_HOURS)} h`}
            />
          </div>
          <div className="ut-map__actions">
            <Button variant="primary">Build the case for {area.name}</Button>
            <Button variant="secondary">See all {area.issues.length} issues</Button>
          </div>
        </article>
        <aside className="ut-map__top" aria-label={`Heaviest issues in ${area.name}`}>
          <h3 className="ut-label ut-map__toph">Heaviest issues in {area.name}</h3>
          <ol className="ut-map__toplist">
            {area.issues.slice(0, 4).map((i) => (
              <li key={i.key}>
                <IssueKey k={i.key} />
                <span className="ut-map__topsum">{i.summary}</span>
                <span className="ut-fig-m">{fmtHours(i.hours)}<span className="ut-figure__unit"> h</span></span>
              </li>
            ))}
          </ol>
          <SoundingKey previousLabel="Q2" />
        </aside>
      </div>
    </div>
  );
}

/* ---------- 2. One area: the receipts ---------- */
export function AreaScreen({ areaId = 'payments' }: { areaId?: string }) {
  const area = SAMPLE_AREAS.find((a) => a.id === areaId)!;
  const c = deriveCase(area, period.weeks);
  return (
    <div className="ut-root ut-screen ut-area">
      <TopBar>
        <PeriodPicker options={PERIODS} value={period.id} onChange={() => {}} />
      </TopBar>
      <nav className="ut-crumbs" aria-label="Breadcrumb">
        <TextLink>All areas</TextLink>
        <span aria-hidden>/</span>
        <span>{area.name}</span>
      </nav>
      <div className="ut-area__grid">
        <aside className="ut-area__side">
          <h1 className="ut-title">{area.name}</h1>
          <Figure
            size="xl"
            value={area.lostHours}
            caption={`lost to bugs, incidents and reopened work, ${period.range}`}
            compare={area.previousLostHours != null ? { value: area.previousLostHours, label: 'Q2' } : undefined}
            loggedShare={area.loggedShare}
          />
          <div className="ut-area__mini">
            <Sounding areas={byJourney(SAMPLE_AREAS)} selectedId={area.id} mini height={56} />
            <p className="ut-small">The deepest of six areas, {fmtHours(area.lostHours - SAMPLE_AREAS[1].lostHours)} h more than {SAMPLE_AREAS[1].name}</p>
          </div>
          <div className="ut-area__cta">
            <Button variant="primary" wide>Build the case for {area.name}</Button>
            <p className="ut-small">Creates a Confluence page for your manager and a Jira epic with {SAMPLE_CASE.stories.length} rework stories. It pays back in about {c.paybackWeeks} weeks.</p>
          </div>
        </aside>
        <main className="ut-area__main">
          <section className="ut-area__section">
            <h2 className="ut-heading">Where the {fmtHours(area.lostHours)} hours went</h2>
            <Receipts area={area} />
          </section>
          <section className="ut-area__section">
            <h2 className="ut-heading">Feature tax</h2>
            <FeatureTax area={area} productMedian={PRODUCT_FEATURE_MEDIAN_HOURS} />
          </section>
        </main>
      </div>
    </div>
  );
}

/* ---------- 3. Building the case: the dialog, then the result ---------- */
export function CaseDialogScreen() {
  const area = SAMPLE_AREAS.find((a) => a.id === 'payments')!;
  const [win, setWin] = useState<'6' | '8' | '12'>('8');
  const [rate, setRate] = useState('');
  const rateNum = Number(rate.replace(',', '.'));
  const rateErr = rate && (!isFinite(rateNum) || rateNum <= 0) ? 'Enter the hourly cost as a number, for example 85' : undefined;
  return (
    <div className="ut-root ut-screen ut-screen--flat">
      <Dialog
        inline
        title={`Build the case for ${area.name}`}
        onClose={() => {}}
        footer={
          <>
            <Button variant="quiet">Cancel</Button>
            <Button variant="primary" disabled={!!rateErr}>Create page and epic</Button>
          </>
        }
      >
        <p className="ut-body ut-quiet">
          Undertow writes a Confluence page with the {fmtHours(area.lostHours)} hours and the issues behind them, and creates an epic in {area.projectKey} with {SAMPLE_CASE.stories.length} rework stories. Nothing is created until you press the button.
        </p>
        <Field
          label="Hourly cost of an engineer (optional)"
          prefix="$"
          suffix="per hour"
          value={rate}
          onChange={setRate}
          placeholder="85"
          hint={rate && !rateErr ? `The page will show $${Math.round(rateNum * area.lostHours).toLocaleString('en-US')} next to the ${fmtHours(area.lostHours)} hours.` : 'Leave empty to show hours only.'}
          error={rateErr}
        />
        <div className="ut-field">
          <span className="ut-label">When to check whether it paid off</span>
          <ChoiceList
            label="Check after"
            value={win}
            onChange={setWin}
            options={[
              { id: '6', title: 'In 6 weeks', note: 'Feb 2, 2027. Early, fewer weeks to compare' },
              { id: '8', title: 'In 8 weeks', note: 'Feb 16, 2027. Enough weeks for a fair comparison' },
              { id: '12', title: 'In 12 weeks', note: 'Mar 16, 2027. Covers the payback point' },
            ]}
          />
        </div>
      </Dialog>
    </div>
  );
}

export function CaseScreen({ state = 'done' as CaseState, stage = 4 }: { state?: CaseState; stage?: number }) {
  const area = SAMPLE_AREAS.find((a) => a.id === 'payments')!;
  const c = deriveCase(area, period.weeks);
  return (
    <div className="ut-root ut-screen ut-case-screen">
      <TopBar />
      <div className="ut-case-screen__grid">
        <div className="ut-case-screen__stage">
          <CaseSheets area={area} model={SAMPLE_CASE} state={state} periodLabel="Q3 2026" paybackWeeks={c.paybackWeeks} />
        </div>
        <aside className="ut-case-screen__side">
          {state === 'done' && (
            <>
              <h1 className="ut-title">The case for {area.name} is ready</h1>
              <Figure
                size="xl"
                unit="weeks"
                value={c.paybackWeeks}
                format={(n) => String(n)}
                caption={`to pay back. The ${SAMPLE_CASE.stories.length} stories take ${c.storyHours} hours; the issues they target cost ${fmtHours(c.weeklyTargeted)} hours a week last quarter.`}
              />
              <p className="ut-small">Undertow will compare {area.name} before and after on Feb 16, 2027 and tell you whether it paid off.</p>
            </>
          )}
          {state === 'building' && (
            <>
              <h1 className="ut-title">Building the case for {area.name}</h1>
              <CaseStages current={stage} />
            </>
          )}
          {state === 'partial' && (
            <>
              <h1 className="ut-title">The page is ready, the epic is not</h1>
              <CaseStages current={1} failedAt={1} />
              <Notice
                tone="problem"
                title="Jira did not let Undertow create the epic"
                action={<Button variant="secondary">Try the epic again</Button>}
              >
                The Confluence page is saved and links to the issues. Ask a Jira admin to let you create epics in {area.projectKey}, or create the epic again once you can.
              </Notice>
            </>
          )}
          {state === 'preview' && (
            <>
              <h1 className="ut-title">What the case will contain</h1>
              <p className="ut-body ut-quiet">A page your manager can read in two minutes, and an epic your team can plan from.</p>
              <Button variant="primary">Build the case for {area.name}</Button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

/* ---------- 4. The check after ---------- */
export function CheckScreen() {
  const k = deriveCheck();
  return (
    <div className="ut-root ut-screen ut-check-screen">
      <TopBar />
      <div className="ut-check-screen__grid">
        <section>
          <h1 className="ut-display ut-check-screen__verdict">The Payments rework is paying off</h1>
          <p className="ut-body ut-check-screen__text">
            Payments lost {k.before} hours a week before the rework and {k.after} in the {k.weeksAfter} weeks since. {fmtHours(Math.round(k.savedSoFar))} of the {k.reworkHours} hours it cost are already back, and at this rate it breaks even in week {k.paybackWeek}.
          </p>
        </section>
        <section className="ut-sheet ut-check-screen__plot">
          <PaybackCheck areaName="Payments" before={SAMPLE_CHECK.beforeWeeks} after={SAMPLE_CHECK.afterWeeks} reworkDone={SAMPLE_CHECK.reworkDone} reworkHours={SAMPLE_CHECK.reworkHours} verdict="paying" />
          <div className="ut-check-screen__figs">
            <Figure size="l" value={k.savedPerWeek} unit="h" caption="fewer hours lost each week" compare={undefined} />
            <Figure size="l" value={k.paybackWeek} unit="weeks" format={String} caption="after the rework it has paid for itself" />
          </div>
          <p className="ut-small">Weekly hours are {basisText(0.68)}. Undertow compares the same kinds of issues before and after; it does not claim the rework caused every change.</p>
        </section>
      </div>
    </div>
  );
}

/* ---------- 5. The Jira issue panel ---------- */
export function IssuePanelScreen({ mode = 'costly' }: { mode?: 'costly' | 'calm' | 'unmapped' }) {
  const area = SAMPLE_AREAS.find((a) => a.id === (mode === 'calm' ? 'onboarding' : 'payments'))!;
  const similar = area.issues.filter((i) => i.kind !== 'incident').slice(0, 3);
  return (
    <div className="ut-root ut-panel">
      <header className="ut-panel__head">
        <Mark size={18} />
        <span className="ut-label">Undertow</span>
      </header>
      {mode === 'unmapped' ? (
        <div className="ut-panel__body">
          <p className="ut-body">This issue has no component, so Undertow cannot tell which part of the product it belongs to.</p>
          <TextLink>Choose how areas are defined</TextLink>
        </div>
      ) : (
        <div className="ut-panel__body">
          <p className="ut-small ut-panel__where">This issue is in {area.name}</p>
          <Figure
            size="l"
            value={area.lostHours}
            caption={`lost there to bugs, incidents and reopened work last quarter${mode === 'costly' ? `, the most of ${SAMPLE_AREAS.length} areas` : ''}`}
            loggedShare={area.loggedShare}
          />
          <Sounding areas={byJourney(SAMPLE_AREAS)} selectedId={area.id} mini height={44} />
          {mode === 'costly' && (
            <>
              <p className="ut-small">Features here take {fmtTax(area.featureTax)} the product median. Plan this one with that in mind.</p>
              <h3 className="ut-label ut-panel__h">Similar past bugs</h3>
              <ol className="ut-panel__list">
                {similar.map((i) => (
                  <li key={i.key}>
                    <span className="ut-panel__row1">
                      <IssueKey k={i.key} />
                      <span className="ut-fig-s">{fmtHours(i.hours)} h</span>
                    </span>
                    <span className="ut-panel__sum">{i.summary}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          <TextLink>Open {area.name} in Undertow</TextLink>
        </div>
      )}
    </div>
  );
}

/* ---------- 6. Your Jira, before there is anything to map ---------- */
export function MapEmptyScreen({ state }: { state: 'loading' | 'empty' }) {
  const areas = byJourney(SAMPLE_AREAS);
  return (
    <div className="ut-root ut-screen ut-map">
      <TopBar>
        <Segmented label="Whose data" value="mine" onChange={() => {}} options={[{ id: 'sample', label: 'Sample store' }, { id: 'mine', label: 'Your Jira' }]} />
        <PeriodPicker options={PERIODS} value={period.id} onChange={() => {}} />
      </TopBar>
      <section className="ut-map__lead">
        <h1 className="ut-display ut-map__statement">{state === 'loading' ? 'Reading your Jira' : 'No areas to map in this period yet'}</h1>
        <p className="ut-map__sub">
          {state === 'loading'
            ? 'Undertow reads issues, worklogs and status history for the projects you can see. Nothing is written anywhere.'
            : 'Undertow groups issues by component. The 3 projects you can see have issues without components, so there is nothing to put on the map.'}
        </p>
      </section>
      <div className="ut-map__sea">
        <Sounding
          areas={areas}
          state={state}
          stage="Reading worklogs, 1,240 of 3,108 issues"
          height={300}
          empty={
            <>
              <p className="ut-body">Group by labels or epics instead, or try the sample store.</p>
              <div className="ut-map__actions">
                <Button variant="secondary">Group by labels</Button>
                <Button variant="quiet">Back to the sample store</Button>
              </div>
            </>
          }
        />
      </div>
    </div>
  );
}
