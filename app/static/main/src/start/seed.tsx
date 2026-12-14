// The sample put into the judge's own Jira as a real project (TIDE): start it, follow it issue by issue, resume it,
// remove it. Used by the first run and by the case builder, because a case needs real issues to link to.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError, SeedState } from '@contract';
import { api } from '../api/client';
import { useShell } from '../shell/context';

const POLL_MS = 2000;
const n = (x: number) => x.toLocaleString('en-US');

/** What putting the sample into Jira creates, as the seeder's budget sets it (PLAN: under 500 issues, 2,000 worklogs). */
export const SEED_SIZE = { issues: 486, worklogs: 1912, minutes: '2 to 4' };

export type SeedPhase = 'none' | 'running' | 'waiting' | 'done' | 'failed' | 'interrupted';

export interface SeedHandle {
  state: SeedState | null;
  phase: SeedPhase;
  starting: boolean;
  error: ApiError | null;
  start: () => void;
  remove: () => Promise<boolean>;
  removing: boolean;
}

export function seedPhase(st: SeedState | null, bundled: boolean): SeedPhase {
  const j = st?.job;
  if (!j) return bundled ? (st?.projectKey ? 'interrupted' : 'none') : 'done';
  if (j.state === 'queued' || j.state === 'running') return 'running';
  if (j.state === 'waiting_rate_limit') return 'waiting';
  if (j.state === 'failed') return 'failed';
  return bundled ? 'running' : 'done'; // done but not yet synced through the adapter: still on its way
}

export function useSeed(): SeedHandle {
  const s = useShell();
  const bundled = s.overview.datasets.sample.source === 'bundled';
  const [state, setState] = useState<SeedState | null>(null);
  const [starting, setStarting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const refresh = useRef(s.refreshOverview);
  refresh.current = s.refreshOverview;

  useEffect(() => {
    let off = false;
    api('getSeed').then((r) => !off && r.ok && setState(r.data));
    return () => {
      off = true;
    };
  }, []);

  const phase = seedPhase(state, bundled);
  useEffect(() => {
    if (phase !== 'running' && phase !== 'waiting') return;
    const t = setTimeout(async () => {
      const r = await api('getSeed');
      if (!r.ok) return;
      setState(r.data);
      if (r.data.job?.state === 'done') refresh.current();
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [phase, state]);

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    const r = await api('seedSample');
    setStarting(false);
    if (r.ok) setState(r.data);
    else setError(r.error);
  }, []);

  const remove = useCallback(async () => {
    setRemoving(true);
    const r = await api('removeSample');
    setRemoving(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    setState(r.data);
    refresh.current();
    return true;
  }, []);

  return { state, phase, starting, error, start, remove, removing };
}

/** The real stage of the seeding in words. */
export function seedStage(h: SeedHandle): string {
  const j = h.state?.job;
  const key = h.state?.projectKey ?? 'the sample project';
  if (h.phase === 'waiting') return `Jira is limiting requests, continuing shortly from issue ${n(j?.processed ?? 0)}`;
  if (!j) return `Creating ${key}`;
  if (j.state === 'done') return `Reading ${key} back through the same path as your own projects`;
  return j.total ? `Creating ${key}, ${n(j.processed)} of ${n(j.total)} issues` : `Creating ${key}, ${n(j.processed)} issues so far`;
}
