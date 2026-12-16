// A synced scope where nothing leaks, or nothing can be measured: Undertow read the issues and found no hours lost.
// Says what it read (issues, their kinds, where hours come from), why that gives no leak, what data would show one,
// and offers the two ways on: the sample map, and the sample put into this Jira.
import { Button, Sounding } from '@kit';
import type { MapView } from '@contract';
import { NO_AREA_ID, fmtWhole, inProductOrder, periodPhrase, toKitArea } from '../api/adapter';
import { PATHS, useShell } from '../shell/context';
import { SampleProject } from '../start/SampleProject';

const MAX_AREAS = 12;

function words(xs: string[]): string {
  if (xs.length <= 1) return xs.join('');
  if (xs.length > 4) return `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more projects`;
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

export function NoLeak({ map }: { map: MapView }) {
  const s = useShell();
  const phrase = periodPhrase(map.period);
  const scope = s.overview.settings.projectKeys.length ? words(s.overview.settings.projectKeys) : 'the projects you chose';
  const keysOf = (pick: (a: MapView['areas'][number]) => { receipts: { issueKey: string }[] }) =>
    new Set(map.areas.flatMap((a) => pick(a).receipts.map((r) => r.issueKey))).size;
  const bugs = keysOf((a) => a.unplanned.bugs);
  const incidents = keysOf((a) => a.unplanned.incidents);
  const reopened = keysOf((a) => a.unplanned.reopened);
  const features = map.areas.reduce((t, a) => t + a.featureTax.n, 0);
  const hours = map.totals.allHours;
  const source = map.totals.hoursSource;
  const noHours = hours <= 0;
  const realAreas = map.areas.filter((a) => a.area.id !== NO_AREA_ID);
  const title = noHours ? `No hours to measure ${phrase}` : `Under an hour of rework ${phrase}`;
  const why = noHours ? 'No worklogs or time in progress were recorded.' : 'No clear feature gap or substantial time on fixes appeared.';

  const areas = inProductOrder(
    [...realAreas]
      .sort((a, b) => b.issueCount - a.issueCount)
      .slice(0, MAX_AREAS)
      // under each name: how many of the issues fell there, the shape the hours would take
      .map((a) => ({ ...toKitArea(a, null), featureTaxLabel: `${fmtWhole(a.issueCount)} ${a.issueCount === 1 ? 'issue' : 'issues'}` })),
    false,
  );
  const capped = map.notes.some((n) => /most recently updated/i.test(n));

  return (
    <main className="ut-page ut-map" aria-labelledby="ut-map-statement" data-state="no-leak">
      <section className="ut-map__lead ut-gutter">
        <div className="ut-map__say">
          <h1 className="ut-display ut-map__statement" id="ut-map-statement">{title}</h1>
          <p className="ut-map__sub">
            {why} Check the period or change how issues are counted.
          </p>
        </div>
      </section>

      {areas.length > 0 && (
        <div className="ut-map__sea ut-noleak__sea">
          <Sounding areas={areas} orientation="across" state="empty" height={240} empty={null} />
          {realAreas.length > MAX_AREAS && (
            <p className="ut-small ut-gutter ut-noleak__more">
              The {MAX_AREAS} areas with the most issues, of {realAreas.length}.
            </p>
          )}
        </div>
      )}

      <div className="ut-map__below ut-noleak ut-gutter" data-flat={areas.length === 0 || undefined}>
        <details className="ut-sheet ut-noleak__found">
          <summary className="ut-heading" style={{cursor:'pointer'}}>Review {fmtWhole(map.totals.issues)} issues in {scope}</summary>
          <dl className="ut-noleak__rows">
            <div>
              <dt className="ut-body">Issues with work in this period</dt>
              <dd className="ut-fig-m">{fmtWhole(map.totals.issues)}</dd>
              <dd className="ut-small ut-noleak__why">from {scope}{capped ? ', among the most recently updated issues Undertow reads' : ''}</dd>
            </div>
            <div>
              <dt className="ut-body">Hours of work on them</dt>
              <dd className="ut-fig-m">
                {fmtWhole(hours)}
                <span className="ut-figure__unit"> h</span>
              </dd>
              <dd className="ut-small ut-noleak__why">
                {noHours ? 'no worklogs and no time in progress' : source === 'estimate' ? 'all estimated from time in progress, no worklogs' : source === 'logged' ? 'all from worklogs' : 'partly from worklogs'}
              </dd>
            </div>
            <div>
              <dt className="ut-body">Bugs and incidents with time on them</dt>
              <dd className="ut-fig-m">{bugs + incidents}</dd>
              <dd className="ut-small ut-noleak__why">what Undertow counts as fixing</dd>
            </div>
            <div>
              <dt className="ut-body">Reopened issues</dt>
              <dd className="ut-fig-m">{reopened}</dd>
              <dd className="ut-small ut-noleak__why">work that came back after it was done</dd>
            </div>
            <div>
              <dt className="ut-body">Features finished</dt>
              <dd className="ut-fig-m">{fmtWhole(features)}</dd>
              <dd className="ut-small ut-noleak__why">an area needs 5 to be compared with the rest</dd>
            </div>
          </dl>
        </details>

        <aside className="ut-noleak__next">
          <div className="ut-noleak__ways">
            {s.dataset === 'site' && (
              <>
                <Button variant="secondary" onClick={() => s.setDataset('sample')}>
                  See the sample map
                </Button>
                <SampleProject compact />
              </>
            )}
            <Button variant="primary" onClick={() => s.navigate(PATHS.settings)}>
              Review settings
            </Button>
          </div>
        </aside>
      </div>
    </main>
  );
}
