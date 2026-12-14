// Development-only operations behind the selfcheck key: start a real sync of a chosen scope, read its job, and
// summarise a stored map (area names, hours, hours source, counts; never issue content). Used by the tech lead's
// probes and by `node scripts/judge.mjs --sync`.
import type { DatasetId, PeriodKey } from './engine/types';
import { forgeSyncDeps, startSync } from './jobs/sync';
import { getJob, loadDatasetState } from './storage/jobstate';
import { loadSettings } from './storage/settings';
import { settingsFor, settingsHash } from './storage/config';

const isDataset = (v: string | undefined): v is DatasetId => v === 'site' || v === 'sample';

export async function runOp(op: string, q: Record<string, string | undefined>): Promise<unknown> {
  const deps = forgeSyncDeps();
  const dataset = isDataset(q.dataset) ? q.dataset : 'site';
  if (op === 'sync') {
    const projectKeys = (q.projects ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!projectKeys.length || !q.account) throw new Error('sync needs projects=KEY[,KEY] and account=<accountId>');
    const res = await startSync(deps, {
      dataset,
      accountId: q.account,
      projectKeys,
      lookbackDays: Number(q.lookback ?? 365) || 365,
      mode: q.mode === 'incremental' ? 'incremental' : 'full',
    });
    return res;
  }
  if (op === 'job') {
    if (!q.id) throw new Error('job needs id');
    return { job: await getJob(deps.kv, q.id), dataset: await loadDatasetState(deps.kv, dataset) };
  }
  if (op === 'map') {
    const settings = settingsFor(dataset, await loadSettings(deps.kv));
    const state = await loadDatasetState(deps.kv, dataset);
    const map = await deps.repo.getSnapshot(dataset, (q.period ?? 'last-90d') as PeriodKey, settingsHash(settings));
    if (!map) return { found: false, state };
    return {
      found: true,
      state: { lastSyncAt: state.lastSyncAt, projectKeys: state.projectKeys, notes: state.notes, syncVersion: state.syncVersion },
      period: map.period,
      totals: map.totals,
      notes: map.notes,
      areas: map.areas.slice(0, Number(q.top ?? 8)).map((a) => ({
        name: a.area.name,
        source: a.area.source,
        leak: a.leak.hours,
        hoursSource: a.leak.hoursSource,
        unplanned: a.unplanned.total.hours,
        featureTax: { status: a.featureTax.status, n: a.featureTax.n, multiplier: a.featureTax.multiplier, low: a.featureTax.low, high: a.featureTax.high },
        allHours: a.allHours,
        issueCount: a.issueCount,
      })),
      areaCount: map.areas.length,
    };
  }
  throw new Error(`unknown op ${op}`);
}
