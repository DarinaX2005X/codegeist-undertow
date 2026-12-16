// The sample project in the judge's Jira: put it in, follow it, continue an interrupted run, remove it (to the trash).
import { useState } from 'react';
import { Button, IconAlert, IconCheck, Notice } from '@kit';
import { useShell } from '../shell/context';
import { SEED_SIZE, seedStage, useSeed } from './seed';
import type { SeedHandle } from './seed';

export function SampleProject({ compact = false, primary = false }: { compact?: boolean; primary?: boolean }) {
  const s = useShell();
  const seed = useSeed();
  const [reviewSeed, setReviewSeed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const key = seed.state?.projectKey ?? s.overview.datasets.sample.projectKey ?? 'TIDE';
  const busy = seed.phase === 'running' || seed.phase === 'waiting';
  const admin = s.overview.isJiraAdmin;

  if (seed.phase === 'done')
    return (
      <div className="us-sample">
        <p className="ut-body">
          <IconCheck size={16} /> The sample is in your Jira as {key}, {seed.state?.counts.issues ? `${seed.state.counts.issues.toLocaleString('en-US')} issues` : 'with its issues'}. Its keys open real issues, and a case on it creates a real epic and page.
        </p>
        {confirm ? (
          <Notice
            tone="problem"
            icon={<IconAlert />}
            title={`Move ${key} to the Jira trash?`}
            action={
              <div className="us-sample__confirm">
                <Button variant="quiet" onClick={() => setConfirm(false)}>Keep it</Button>
                <Button variant="secondary" pending={seed.removing ? `Moving ${key} to the trash` : false} onClick={async () => { if (await seed.remove()) setConfirm(false); }}>
                  Move {key} to the trash
                </Button>
              </div>
            }
          >
            The project and its issues go to the trash, where a Jira admin can restore them for 60 days. Cases built on the sample stay in Undertow, but their epics go with the project.
          </Notice>
        ) : (
          admin && (
            <Button variant="quiet" onClick={() => setConfirm(true)}>
              Remove the sample project
            </Button>
          )
        )}
      </div>
    );

  return (
    <div className="us-sample">
      {!compact && (
        <p className="ut-body">
          Undertow creates a project {key} with the sample’s {SEED_SIZE.issues} issues, {SEED_SIZE.worklogs.toLocaleString('en-US')} worklogs and their links under your account. This can take several minutes. Then it reads the project back through the same path as your own projects.
        </p>
      )}
      {busy && <SeedBar seed={seed} />}
      {(seed.phase === 'interrupted' || seed.phase === 'failed') && (
        <p className="ut-small">The last run stopped at {seed.state?.counts.issues ?? 0} issues. Continuing picks up there and creates nothing twice.</p>
      )}
      {seed.error && (
        <Notice tone="problem" icon={<IconAlert />} title="The sample project was not created">
          {seed.error.message}
        </Notice>
      )}
      {reviewSeed && !busy ? <Notice title="Create a project in Jira?" action={
        <div className="us-sample__confirm">
          <Button variant="quiet" onClick={() => setReviewSeed(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => { setReviewSeed(false); seed.start(); }}>Confirm import</Button>
        </div>
      }>The full sample adds {SEED_SIZE.issues} issues and {SEED_SIZE.worklogs.toLocaleString('en-US')} worklogs.</Notice> :
      <Button
        variant={primary ? 'primary' : 'secondary'}
        disabled={!admin}
        reason={!admin ? 'Creating a project needs a Jira administrator.' : undefined}
        pending={seed.starting ? 'Starting the sample project' : busy ? seedStage(seed) : false}
        onClick={() => setReviewSeed(true)}
      >
        {seed.phase === 'interrupted' || seed.phase === 'failed' ? 'Continue putting the sample into Jira' : 'Put the sample into my Jira'}
      </Button>}
    </div>
  );
}

export function SeedBar({ seed }: { seed: SeedHandle }) {
  const j = seed.state?.job;
  const frac = j?.total ? Math.min(1, j.processed / j.total) : 0;
  return (
    <div className="uc-seedbar" role="progressbar" aria-valuemin={0} aria-valuemax={j?.total ?? 0} aria-valuenow={j?.processed ?? 0} aria-label={seedStage(seed)}>
      <span className="uc-seedbar__fill" style={{ width: `${frac * 100}%` }} />
      <span className="ut-small uc-seedbar__text">{seedStage(seed)}</span>
    </div>
  );
}

