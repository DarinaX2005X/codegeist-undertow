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
  const noWorklogs = noHours || source === 'estimate';
  const unplanned = bugs + incidents + reopened;
  const realAreas = map.areas.filter((a) => a.area.id !== NO_AREA_ID);

  const title = noHours ? `Your issues have no hours to measure ${phrase}` : `Your Jira shows no lost hours ${phrase}`;
  const why: string[] = [];
  if (noHours) why.push('None of them has worklogs or time in an In Progress status, so there are no hours to count.');
  else {
    why.push(
      unplanned === 0
        ? 'None of them is a bug, an incident or reopened work with time on it'
        : `Only ${unplanned} ${unplanned === 1 ? 'bug, incident or reopened issue has' : 'bugs, incidents or reopened issues have'} time on ${unplanned === 1 ? 'it' : 'them'}, less than an hour in all`,
    );
    why[0] += noWorklogs ? ', and no issue has worklogs: every hour here is estimated from time in progress.' : '.';
    why.push(
      features === 0
        ? 'No feature was finished either, so there is nothing to compare between areas.'
        : 'Finished features take about as long in every area, or too few were finished in an area to compare.',
    );
  }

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
            Undertow read the issues of {scope}: {fmtWhole(map.totals.issues)} had work {phrase}. {why.join(' ')}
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
        <article className="ut-sheet ut-noleak__found" aria-labelledby="ut-found">
          <h2 className="ut-heading" id="ut-found">What Undertow found {phrase}</h2>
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
        </article>

        <aside className="ut-noleak__next" aria-labelledby="ut-needs">
          <h2 className="ut-heading" id="ut-needs">What would show where time leaks</h2>
          <ul className="ut-noleak__needs">
            <li>
              <span className="ut-label">Bugs and incidents</span>
              <span className="ut-small">Issues of type Bug, Defect or Incident, or labelled incident. If your team files them under another type, count that type as a bug in settings.</span>
            </li>
            <li>
              <span className="ut-label">Time on issues</span>
              <span className="ut-small">Worklogs, or issues moved through an In Progress status, which Undertow turns into an estimate.</span>
            </li>
            <li>
              <span className="ut-label">Parts of the product</span>
              <span className="ut-small">Components, epics or labels, so the hours collect in areas that can be compared.</span>
            </li>
          </ul>
          <div className="ut-noleak__ways">
            {s.dataset === 'site' && (
              <>
                <Button variant="secondary" onClick={() => s.setDataset('sample')}>
                  See the sample map
                </Button>
                <SampleProject compact />
              </>
            )}
            <Button variant="quiet" onClick={() => s.navigate(PATHS.settings)}>
              Change how issues are counted
            </Button>
          </div>
        </aside>
      </div>
    </main>
  );
}
