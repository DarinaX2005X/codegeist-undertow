// The map: the first screen of the global page. The computed statement about the area that lost the most, the
// product drawn as a cross-section whose trenches are the hours lost, and the selected area's sheet laid over the
// ground with its numbers (each opens its issues) and the way to build the case.
import { useEffect, useMemo, useState } from 'react';
import { Button, Figure, IconInfo, IssueKey, Sounding, SoundingKey } from '@kit';
import type { Area, LossKind } from '@kit';
import type { AreaResult, MapResult } from '@engine-types';
import type { MapView } from '@contract';
import {
  NO_AREA_ID, SAMPLE_NAME, basisWord, featureTaxHours, fmtH, fmtWhole, fmtX, inProductOrder, periodPhrase, rangeText,
  toKitArea, unplannedHours,
} from '../api/adapter';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';
import { previousPeriod } from '../shell/periods';
import { ReceiptsSheet } from '../area/ReceiptsSheet';
import type { ReceiptsRequest } from '../area/ReceiptsSheet';
import { JobNotice, useJob } from './job';
import { MapStateScreen } from './MapStates';
import './map.css';

export function MapScreen() {
  const s = useShell();
  const map = useCall('getMap', { dataset: s.dataset, period: s.period });
  const prev = useMemo(() => previousPeriod(s.period, s.now), [s.period, s.now]);
  const before = useCall('getMap', map.status === 'ok' ? { dataset: s.dataset, period: prev.key } : null, [map.status]);
  const job = useJob(s.dataset === 'site' ? (map.data?.job ?? s.overview.datasets.site.job) : undefined, () => {
    map.reload(true);
    s.refreshOverview();
  });

  if (s.dataset === 'site' && !s.overview.datasets.site.configured) return <MapStateScreen kind="not-configured" />;
  if (map.status === 'loading') return <MapStateScreen kind="loading" />;
  if (map.status === 'error') {
    const code = map.error.code;
    if (code === 'NOT_CONFIGURED') return <MapStateScreen kind="not-configured" />;
    if (code === 'NOT_SYNCED') return <MapStateScreen kind="first-sync" job={job.job} />;
    if (code === 'FORBIDDEN') return <MapStateScreen kind="forbidden" message={map.error.message} />;
    return <MapStateScreen kind="failed" message={map.error.message} onRetry={() => map.reload()} />;
  }
  if (map.data.totals.allHours <= 0) return <MapStateScreen kind="no-hours" map={map.data} />;

  const previous = before.status === 'ok' ? before.data : before.status === 'error' ? null : undefined;
  return <MapView map={map.data} previous={previous} previousLabel={prev.label} jobNotice={<JobNotice map={map.data} job={job} />} />;
}

function MapView({ map, previous, previousLabel, jobNotice }: { map: MapView; previous: MapResult | null | undefined; previousLabel: string; jobNotice: React.ReactNode }) {
  const s = useShell();
  const sample = map.dataset === 'sample';
  // "No area" stands in the section only when its issues cost hours; then it is shown like any area, never hidden
  const ordered = useMemo(
    () => inProductOrder(map.areas.filter((a) => a.area.id !== NO_AREA_ID || a.leak.hours > 0).map((a) => ({ ...a, id: a.area.id, name: a.area.name })), sample),
    [map, sample],
  );
  const kit = useMemo(
    () =>
      ordered.map((a) => {
        const p = previous === undefined || previous === null ? null : (previous.areas.find((x) => x.area.id === a.area.id)?.leak.hours ?? 0);
        return toKitArea(a, p);
      }),
    [ordered, previous],
  );
  const worst = useMemo(() => [...map.areas].filter((a) => a.area.id !== NO_AREA_ID).sort((x, y) => y.leak.hours - x.leak.hours)[0], [map]);
  const [selected, setSelected] = useState<string | undefined>(worst?.area.id);
  useEffect(() => setSelected(worst?.area.id), [worst?.area.id]);
  const [receipts, setReceipts] = useState<ReceiptsRequest | null>(null);

  const seaHeight = useSeaHeight();
  const sel = map.areas.find((a) => a.area.id === selected) ?? worst;
  const selKit = kit.find((a) => a.id === sel?.area.id);
  const anyFeature = map.areas.some((a) => featureTaxHours(a) > 0);
  const phrase = periodPhrase(map.period);

  return (
    <main className="ut-page ut-map" aria-labelledby="ut-map-statement">
      <section className="ut-map__lead ut-gutter">
        <div className="ut-map__say">
          <Statement worst={worst} phrase={phrase} />
          <p className="ut-map__sub">
            <LeadSentence worst={worst} />
            {' '}Every number below opens the Jira issues it is counted from.
          </p>
          {sample && (
            <p className="ut-map__sample">
              <IconInfo size={18} />
              <span>
                {SAMPLE_NAME} is a sample storefront product with a year of Jira history, measured by the same engine as your own issues. Switch to Your Jira to map your projects.
              </span>
            </p>
          )}
          {jobNotice}
        </div>
        <Total map={map} kit={kit} phrase={phrase} onOpen={setReceipts} />
      </section>

      <div className="ut-map__sea">
        <Sounding areas={kit} selectedId={sel?.area.id} onSelect={setSelected} previousLabel={previousLabel} height={seaHeight} />
      </div>

      {sel && selKit && (
        <div className="ut-map__below ut-gutter">
          <AreaSheet
            a={sel}
            kitArea={selKit}
            periodLabel={map.period.label}
            range={rangeText(map.period.from, map.period.to)}
            phrase={phrase}
            previousLabel={previousLabel}
            onReceipts={setReceipts}
          />
          <aside className="ut-map__top" aria-label={`Heaviest issues in ${sel.area.name}`}>
            <div className="ut-map__total-below">
              <Total map={map} kit={kit} phrase={phrase} onOpen={setReceipts} />
            </div>
            <h3 className="ut-label ut-map__toph">Heaviest issues in {sel.area.name}</h3>
            {selKit.issues.length ? (
              <ol className="ut-map__toplist">
                {selKit.issues.slice(0, 4).map((i) => (
                  <li key={`${i.kind}-${i.key}`}>
                    <IssueKey k={i.key} {...s.issueLink(i.key)} />
                    <span className="ut-map__topsum">
                      {i.summary}
                      <span className="ut-map__topkind">{KIND_WORD[i.kind]}</span>
                    </span>
                    <span className="ut-fig-m">
                      {fmtH(i.hours)}
                      <span className="ut-figure__unit"> h</span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ut-small">No issue in {sel.area.name} cost hours to fixes or slower features {phrase}.</p>
            )}
            <SoundingKey previousLabel={previousLabel} parts={anyFeature} previous={previous !== null} />
          </aside>
        </div>
      )}

      {receipts && <ReceiptsSheet req={receipts} onClose={() => setReceipts(null)} />}
    </main>
  );
}

/* The survey's title block, as a chart carries one: what share of all the hours worked in the period was lost,
   across how many areas. Opens every issue behind the total. */
function Total({ map, kit, phrase, onOpen }: { map: MapView; kit: Area[]; phrase: string; onOpen: (r: ReceiptsRequest) => void }) {
  const { leak, allHours } = map.totals;
  if (allHours <= 0 || leak <= 0) return null;
  const share = leak / allHours;
  const areas = map.areas.filter((a) => a.area.id !== NO_AREA_ID).length;
  const everything: Area = {
    ...kit[0]!,
    id: 'all',
    name: 'All areas',
    lostHours: leak,
    issues: kit.flatMap((a) => a.issues.map((i) => ({ ...i, status: `${a.name}. ${i.status}` }))).sort((x, y) => y.hours - x.hours),
    byKind: kit.reduce(
      (t, a) => ({ bug: t.bug + a.byKind.bug, incident: t.incident + a.byKind.incident, reopened: t.reopened + a.byKind.reopened, feature: t.feature + a.byKind.feature }),
      { bug: 0, incident: 0, reopened: 0, feature: 0 },
    ),
  };
  return (
    <aside className="ut-map__total" aria-label="The whole product">
      <Figure
        size="l"
        value={Math.round(share * 100)}
        unit="%"
        format={String}
        caption={`of the ${fmtWhole(allHours)} hours worked across ${areas} areas went to fixes and slower features ${phrase}, ${fmtWhole(leak)} h in all`}
        onOpen={() => onOpen({ title: `Lost across the product ${phrase}`, hours: leak, area: everything, kinds: ['bug', 'incident', 'reopened', 'feature'], note: basisWordTotals(map) })}
        openLabel={`Open the issues behind ${fmtWhole(leak)} hours lost across the product`}
      />
    </aside>
  );
}

function basisWordTotals(map: MapView): string {
  const s = map.totals.hoursSource;
  return s === 'logged' ? 'All from worklogs' : s === 'estimate' ? 'Estimated from time in progress, no worklogs' : 'Partly from worklogs, the rest estimated from time in progress';
}

/* Jira gives the page a frame of its own height (about 650 px on a 1280×720 laptop, no auto-resize): the section
   gives up depth in a short frame so the headline, the whole section and the top of the selected area fit in it. */
function useSeaHeight(): number {
  const [h, setH] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight));
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // never under 260: below that the deepest trench is too shallow to read as the subject
  return Math.round(Math.min(400, Math.max(260, h - 380)));
}

const KIND_WORD: Record<LossKind, string> = { bug: 'bug', incident: 'incident', reopened: 'reopened', feature: 'slower feature' };

/** "Payments lost 301 hours to fixes and slower features in the last 90 days": names what the hours are made of. */
function Statement({ worst, phrase }: { worst: AreaResult | undefined; phrase: string }) {
  if (!worst || worst.leak.hours <= 0)
    return (
      <h1 className="ut-display ut-map__statement" id="ut-map-statement">
        No area lost hours to fixes or slower features {phrase}
      </h1>
    );
  const u = unplannedHours(worst);
  const f = featureTaxHours(worst);
  const what = u > 0 && f > 0 ? 'fixes and slower features' : f > 0 ? 'slower features' : 'bugs, incidents and reopened work';
  return (
    <h1 className="ut-display ut-map__statement" id="ut-map-statement">
      {worst.area.name} lost {fmtWhole(worst.leak.hours)} hours to {what} {phrase}
    </h1>
  );
}

function LeadSentence({ worst }: { worst: AreaResult | undefined }) {
  if (!worst || worst.leak.hours <= 0) return <>The section below is calm: no bugs, incidents, reopened work or slower features cost hours in this period.</>;
  const u = unplannedHours(worst);
  const f = featureTaxHours(worst);
  const t = worst.featureTax;
  const tax = t.status === 'clear' && t.multiplier !== undefined ? `a typical feature there takes ${fmtX(t.multiplier)} as long as elsewhere in the product` : '';
  if (u > 0 && f > 0)
    return (
      <>
        {fmtWhole(u)} of them went to bugs, incidents and reopened work, and {fmtWhole(f)} to features that ran long: {tax}.
      </>
    );
  if (f > 0) return <>All of them went to features that ran long: {tax}.</>;
  if (t.status === 'clear' && t.multiplier !== undefined) return <>On top of that, {tax}.</>;
  return <>Features there show no clear extra cost in this period.</>;
}

function AreaSheet({
  a, kitArea, periodLabel, range, phrase, previousLabel, onReceipts,
}: {
  a: AreaResult; kitArea: Area; periodLabel: string; range: string; phrase: string; previousLabel: string; onReceipts: (r: ReceiptsRequest) => void;
}) {
  const s = useShell();
  const u = unplannedHours(a);
  const f = featureTaxHours(a);
  const t = a.featureTax;
  const noArea = a.area.id === NO_AREA_ID;
  const open = (title: string, hours: number, kinds: LossKind[], note?: string) => () => onReceipts({ title, hours, area: kitArea, kinds, note });
  const all: LossKind[] = ['bug', 'incident', 'reopened', 'feature'];
  const where = noArea ? 'in issues with no area' : `in ${a.area.name}`;

  const taxCaption =
    t.status === 'clear' && t.multiplier !== undefined
      ? `slower features: a typical feature here takes ${fmtX(t.multiplier)} as long as elsewhere, likely ${t.low?.toFixed(1)} to ${t.high?.toFixed(1)} times, from ${t.n} features`
      : t.status === 'unclear' && t.multiplier !== undefined
        ? `slower features: not counted, ${fmtX(t.multiplier)} over ${t.n} features is not clear yet (${t.low?.toFixed(1)} to ${t.high?.toFixed(1)} times)`
        : `slower features: not counted, ${t.n === 0 ? 'no feature finished here' : `only ${t.n} finished feature${t.n === 1 ? '' : 's'}, too few to compare`}`;

  return (
    <article className="ut-sheet ut-map__area" aria-label={`${a.area.name}, ${periodLabel}`}>
      <header className="ut-map__areahead">
        <h2 className="ut-title">{a.area.name}</h2>
        <span className="ut-small">{range}</span>
      </header>
      <div className="ut-map__areafigs">
        <Figure
          size="xl"
          value={a.leak.hours}
          format={fmtH}
          caption={`lost ${phrase}`}
          compare={kitArea.previousLostHours != null ? { value: kitArea.previousLostHours, label: previousLabel } : undefined}
          loggedShare={a.leak.hours > 0 ? a.leak.loggedShare : undefined}
          onOpen={open(`Lost ${where} ${phrase}`, a.leak.hours, all, basisWord(a.leak))}
          openLabel={`Open the ${kitArea.issues.length} issues behind ${fmtH(a.leak.hours)} hours`}
        />
        <div className="ut-map__parts">
          <Figure
            size="l"
            value={u}
            format={fmtH}
            caption="bugs, incidents and reopened work"
            onOpen={open(`Bugs, incidents and reopened work ${where}`, u, ['bug', 'incident', 'reopened'], basisWord(a.unplanned.total))}
            openLabel={`Open the issues behind ${fmtH(u)} hours of bugs, incidents and reopened work`}
          />
          <Figure
            size="l"
            value={f}
            format={fmtH}
            caption={taxCaption}
            onOpen={f > 0 ? open(`Feature tax ${where}`, f, ['feature'], 'Each feature counts the hours it took beyond what a typical feature takes elsewhere in the product.') : undefined}
            openLabel={`Open the features behind ${fmtH(f)} hours of feature tax`}
          />
        </div>
      </div>
      <div className="ut-map__actions">
        {noArea ? (
          <p className="ut-small ut-map__noarea">These issues have no component, epic or area label, so they belong to no part of the product. Give them one and they join the area.</p>
        ) : (
          <Button variant="primary" onClick={() => s.navigate(PATHS.buildCase(a.area.id))}>
            Build the case for {a.area.name}
          </Button>
        )}
        <Button variant="secondary" onClick={() => s.navigate(PATHS.area(a.area.id))}>
          See the {kitArea.issues.length} issues
        </Button>
      </div>
    </article>
  );
}
