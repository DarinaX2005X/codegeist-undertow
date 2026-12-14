// Forge binding of the seeder: the `seed` queue consumer and the two seams the resolver calls (`seedPort`).
// The state machine itself is in seed-run.ts, which tests drive with a simulated Jira.
import { randomUUID } from 'node:crypto';
import { Queue, type AsyncEvent } from '@forge/events';
import { jiraAsAccount, jiraAsViewer } from '../jira/client';
import { sampleSource } from '../sample';
import { seedPort } from '../resolvers/ports';
import { forgeKv } from '../storage/kvs';
import { applyMigrations } from '../storage/migrations';
import { Repo } from '../storage/repo';
import { forgeSql } from '../storage/sql';
import { removeSeed, runSeedEvent, SEED_QUEUE_KEY, seedStateOf, startSeed, type SeedDeps, type SeedEventBody } from './seed-run';
import { forgeSyncDeps, startSync } from './sync';

const queue = new Queue({ key: SEED_QUEUE_KEY });

export function forgeSeedDeps(): SeedDeps {
  const sync = forgeSyncDeps();
  return {
    kv: forgeKv(),
    repo: new Repo(forgeSql()),
    file: sampleSource(),
    jira: jiraAsAccount,
    push: async (body, delaySeconds) => {
      await queue.push({ body, ...(delaySeconds ? { delayInSeconds: Math.min(900, Math.max(1, Math.round(delaySeconds))) } : {}) });
    },
    startSync: (opts) => startSync(sync, opts),
    now: () => new Date().toISOString(),
    newId: () => randomUUID(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    migrate: applyMigrations,
  };
}

/** Queue consumer `seed-consumer`. */
export async function seed(event: AsyncEvent): Promise<void> {
  await runSeedEvent(forgeSeedDeps(), event.body as unknown as SeedEventBody);
}

// the resolver's seams (it runs as the viewer, so project creation and removal are the viewer's own act)
seedPort.start = (accountId) => startSeed(forgeSeedDeps(), jiraAsViewer(), accountId);
seedPort.remove = async () => removeSeed(forgeSeedDeps(), jiraAsViewer());

export { seedStateOf };
