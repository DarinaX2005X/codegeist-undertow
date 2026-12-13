// The sync of "Your Jira" as the map sees it: polled while it runs, its stage in words, a retry when it failed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconAlert, IconInfo, Notice } from '@kit';
import type { Job } from '@engine-types';
import type { MapView } from '@contract';
import { api } from '../api/client';
import { dateText, timeText } from '../api/adapter';
import { useShell } from '../shell/context';

const ACTIVE: Job['state'][] = ['queued', 'running', 'waiting_rate_limit'];
const POLL_MS = 5000;

export interface JobHandle {
  job?: Job;
  starting: boolean;
  start: () => void;
}

export function useJob(initial: Job | undefined, onDone: () => void): JobHandle {
  const [job, setJob] = useState<Job | undefined>(initial);
  const [starting, setStarting] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => setJob(initial), [initial?.jobId, initial?.state, initial?.processed]);

  useEffect(() => {
    if (!job || !ACTIVE.includes(job.state)) return;
    const t = setTimeout(async () => {
      const r = await api('getJob', { jobId: job.jobId });
      if (!r.ok) return;
      setJob(r.data);
      if (r.data.state === 'done') done.current();
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [job]);

  const start = useCallback(async () => {
    setStarting(true);
    const r = await api('startSync', { dataset: 'site' });
    setStarting(false);
    if (r.ok) setJob(r.data);
  }, []);

  return { job, starting, start };
}

const n = (x: number) => x.toLocaleString('en-US');

/** The real stage of a sync in words, e.g. "Reading issues, 1,240 of 3,108". */
export function jobStage(job: Job | undefined): string {
  if (!job) return 'Reading your Jira';
  if (job.state === 'queued') return 'Waiting for Jira to start the reading';
  if (job.state === 'waiting_rate_limit') return `Jira is limiting requests, continuing at ${job.resumeAt ? timeText(job.resumeAt) : 'shortly'}`;
  return job.total ? `Reading issues, ${n(job.processed)} of ${n(job.total)}` : `Reading issues, ${n(job.processed)} so far`;
}

/** Above the kept map: what is happening to it right now, if anything. */
export function JobNotice({ map, job }: { map: MapView; job: JobHandle }) {
  const s = useShell();
  if (map.dataset !== 'site') return null;
  const last = s.overview.datasets.site.lastSyncAt ?? map.computedAt;
  const from = `The map below is from ${dateText(last)}, ${timeText(last)}`;
  const j = job.job;
  let notice: { tone: 'info' | 'problem'; title: string; text: string; action?: boolean } | null = null;
  if (j && (j.state === 'running' || j.state === 'queued')) notice = { tone: 'info', title: jobStage(j), text: `${from} and updates when the reading is done.` };
  else if (j && j.state === 'waiting_rate_limit')
    notice = { tone: 'info', title: jobStage(j), text: `Nothing is lost: the reading goes on from issue ${n(j.processed)}${j.total ? ` of ${n(j.total)}` : ''}. ${from}.` };
  else if (j && j.state === 'failed')
    notice = { tone: 'problem', title: 'The last reading of your Jira stopped', text: `${j.error?.message ?? 'Jira did not answer.'} ${from}.`, action: true };
  else if (map.stale) notice = { tone: 'info', title: `This map is from ${dateText(last)}, ${timeText(last)}`, text: 'Undertow re-reads your Jira when a map is older than six hours.', action: true };
  if (!notice) return null;
  return (
    <div className="ut-map__job">
      <Notice
        tone={notice.tone}
        icon={notice.tone === 'problem' ? <IconAlert /> : <IconInfo />}
        title={notice.title}
        action={
          notice.action ? (
            <Button variant="secondary" pending={job.starting ? 'Starting the reading' : false} onClick={job.start}>
              {notice.tone === 'problem' ? 'Read my Jira again' : 'Update now'}
            </Button>
          ) : undefined
        }
      >
        {notice.text}
      </Notice>
    </div>
  );
}
