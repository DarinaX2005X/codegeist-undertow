// The map before there is a map to show: being opened, Your Jira not analysed yet, read for the first time,
// out of the viewer's reach, without hours to measure, or failed. Each says what is happening, why, and offers the
// one next step; the calm section stays where the trenches will be.
import type { ReactNode } from 'react';
import { Button, IconAlert, Notice, Sounding } from '@kit';
import type { Job } from '@engine-types';
import { SAMPLE_NAME } from '../api/adapter';
import { PATHS, useShell } from '../shell/context';
import { jobStage } from './job';
import './map.css';

// A synced scope with no leak (or no hours at all) has its own screen: NoLeak.tsx.
type Kind = 'loading' | 'not-configured' | 'first-sync' | 'forbidden' | 'failed';

export function MapStateScreen({ kind, job, message, onRetry }: { kind: Kind; job?: Job; message?: string; onRetry?: () => void }) {
  const s = useShell();
  const toSample = (
    <Button variant="quiet" onClick={() => s.setDataset('sample')}>
      Back to the sample
    </Button>
  );
  const settings = (label: string) => (
    <Button variant="secondary" onClick={() => s.navigate(PATHS.settings)}>
      {label}
    </Button>
  );
  const projects = s.overview.settings.projectKeys;
  const scope = projects.length ? listWords(projects) : 'the projects you chose';

  let title: string;
  let lead: ReactNode;
  let sea: ReactNode;
  switch (kind) {
    case 'loading':
      title = s.dataset === 'sample' ? `Measuring ${SAMPLE_NAME}` : 'Opening the map of your Jira';
      lead = 'Undertow adds up the hours of every bug, incident, reopened issue and finished feature in the period.';
      sea = <Sounding areas={[]} orientation="across" state="loading" stage={s.dataset === 'sample' ? `Reading ${SAMPLE_NAME}’s issues` : 'Opening the last map'} height={260} />;
      break;
    case 'not-configured':
      title = 'Find recurring work in your Jira';
      lead = 'Choose projects with worklogs or status history. Undertow reads them with your access and keeps one private analysis for this installation. You can review the results before creating an epic.';
      sea = (
        <Sounding
          areas={[]}
          orientation="across"
          state="empty"
          height={260}
          empty={
            <div className="ut-map__stateactions">
              {settings('Choose projects to analyse')}
              {toSample}
            </div>
          }
        />
      );
      break;
    case 'first-sync':
      title = 'Reading your Jira';
      lead = `Undertow is reading the issues, worklogs and status history of ${scope} as you. The map appears when the first reading is done; Jira works as usual meanwhile.`;
      sea = <Sounding areas={[]} orientation="across" state="loading" stage={jobStage(job)} height={260} />;
      break;
    case 'forbidden':
      title = 'This map is private';
      lead = (
        <>
          {message} Only the person who synced these projects can view the analysis. Ask them to share a case with you.
        </>
      );
      sea = (
        <Sounding
          areas={[]}
          orientation="across"
          state="empty"
          height={260}
          empty={
            <div className="ut-map__stateactions">
              {settings('Map the projects I can open')}
              {toSample}
            </div>
          }
        />
      );
      break;
    default:
      title = 'The map could not be drawn';
      lead = 'Your settings and earlier maps are safe.';
      sea = (
        <div className="ut-map__stateproblem ut-gutter">
          <Notice tone="problem" icon={<IconAlert />} title={message ?? 'Undertow did not answer'} action={onRetry ? <Button onClick={onRetry}>Try again</Button> : undefined} />
        </div>
      );
  }

  return (
    <main className="ut-page ut-map" aria-labelledby="ut-map-statement" data-state={kind}>
      <section className="ut-map__lead ut-gutter">
        <div className="ut-map__say">
          <h1 className="ut-display ut-map__statement" id="ut-map-statement">{title}</h1>
          <p className="ut-map__sub">{lead}</p>
        </div>
      </section>
      <div className="ut-map__sea">{sea}</div>
    </main>
  );
}

function listWords(xs: string[]): string {
  if (xs.length <= 1) return xs.join('');
  if (xs.length > 4) return `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more projects`;
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}
