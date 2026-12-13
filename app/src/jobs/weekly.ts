// The weekly trigger: an incremental sync of the analysed projects (a full one every four weeks, see startSync) as the
// person who set the scope, and fresh verdicts for the cases of the sample project in Jira, whose facts do not change
// but whose weeks keep passing.
import type { DatasetId } from '../engine/types';
import { withAreas } from '../engine';
import { settingsFor } from '../storage/config';
import { loadSettings } from '../storage/settings';
import { forgeSyncDeps, startSync, type SyncDeps } from './sync';
import { refreshCases } from './sync-cases';

export interface WeeklyResult {
  site: 'started' | 'running' | 'not_configured';
  refreshed: Partial<Record<DatasetId, number>>;
}

export async function runWeekly(deps: SyncDeps): Promise<WeeklyResult> {
  await deps.migrate();
  const settings = await loadSettings(deps.kv);
  const result: WeeklyResult = { site: 'not_configured', refreshed: {} };

  if (settings.ownerAccountId && settings.projectKeys.length) {
    const r = await startSync(deps, { dataset: 'site', accountId: settings.ownerAccountId, projectKeys: settings.projectKeys, lookbackDays: settings.lookbackDays, mode: 'auto' });
    result.site = r.started ? 'started' : 'running';
  }

  // the sample project in Jira: nothing to read, but the weeks since each case's rework keep counting
  if ((await deps.repo.countFacts('sample')) > 0) {
    const facts = await deps.repo.loadFacts('sample');
    const s = settingsFor('sample', settings);
    result.refreshed.sample = await refreshCases(deps.repo, 'sample', withAreas(facts, s), s, deps.now());
  }
  return result;
}

export async function weekly(): Promise<void> {
  const r = await runWeekly(forgeSyncDeps());
  console.log('weekly trigger', JSON.stringify(r));
}
