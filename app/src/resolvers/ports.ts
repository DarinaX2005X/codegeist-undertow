// Seams for parts built by other agents. Each has an honest default, so every UI call answers from the first deploy;
// a part replaces its default by assigning to the port when its module loads (the whole backend is one bundle).
import type { DevActivity, SeedState } from '../api/contract';
import type { DatasetId } from '../engine/types';

export interface SeedPort {
  /** Starts creating the sample project in the viewer's Jira (once; a second call while it runs returns the same state). */
  start(accountId: string): Promise<SeedState>;
  /** Moves the sample project to the Jira trash. */
  remove(accountId: string): Promise<SeedState>;
}

export interface DevPort {
  activity(args: { dataset: DatasetId; areaId: string; accountId: string; issueKeys: string[] }): Promise<DevActivity>;
}

const notBuilt = (what: string): Error => new Error(`${what} is not available in this build.`);

export const seedPort: SeedPort = {
  async start() {
    throw notBuilt('Putting the sample into Jira');
  },
  async remove() {
    throw notBuilt('Removing the sample project');
  },
};

export const devPort: DevPort = {
  async activity() {
    return {
      available: false,
      reason: 'Linked pull requests and deployments are not connected yet. Connect GitHub or Bitbucket to Jira to see them here.',
      pullRequests: [],
      deployments: [],
      teams: [],
    };
  },
};
