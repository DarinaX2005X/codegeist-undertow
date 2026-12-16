// Types shared by the action handlers and the ports they run on.
import type { ActionData, ActionInput, ActionKey, ActionResult } from '../api/contract';
import type { DatasetId, DebtNote, IssueFact, ReworkCase, Settings } from '../engine/types';

export interface ActionContext {
  accountId?: string;
  cloudId?: string;
  moduleKey?: string;
  jira?: { issueKey?: string; projectKey?: string };
}

export type ActionPayload<K extends ActionKey> = Partial<ActionInput<K>> & { context?: ActionContext };
export type ActionHandler<K extends ActionKey> = (payload: ActionPayload<K>) => Promise<ActionResult<ActionData<K>>>;
export type Handlers = { [K in ActionKey]: ActionHandler<K> };

/** The data an answer is computed from: the synced site, or the bundled sample when the site is not analysed yet. */
export interface Bundle {
  dataset: DatasetId;
  facts: IssueFact[];
  settings: Settings;
  /** Site only: when the facts were last synced, and which projects they cover. */
  lastSyncAt?: string;
  readAs?: string;
  projectKeys: string[];
  /** Sample only: the product's name, e.g. Quayside. */
  sampleName?: string;
  sampleAsOf?: string;
}

/** Everything the handlers need from outside the engine. Production binds it to Forge SQL, KVS and Jira; tests bind it to memory. */
export interface ActionDeps {
  now(): string;
  newId(): string;
  loadBundle(): Promise<Bundle>;
  /** Project keys of the bundle the account cannot browse. */
  deniedProjects(accountId: string, bundle: Bundle): Promise<string[]>;
  /** Stored cases (the bundled past cases of the sample are added by the handlers). */
  listCases(dataset: DatasetId): Promise<ReworkCase[]>;
  listNotes(dataset: DatasetId, areaId?: string): Promise<DebtNote[]>;
  stageNote(note: DebtNote): Promise<void>;
  /** `https://<site>/jira/apps/<appId>/<envId>`: the deep links are built on it. */
  appBase(bundle: Bundle): Promise<string>;
}
