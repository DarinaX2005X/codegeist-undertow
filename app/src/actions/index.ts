// Actions shared by the Rovo agent and rovo:mcp (contract.ts > ActionApi). One exported handler per action key;
// the manifest points function `act-<key>` at `index.<key>` (function keys max 23 chars). Identity comes only from payload.context.accountId.
import type { ActionData, ActionInput, ActionKey, ActionResult } from '../api/contract';

export interface ActionContext {
  accountId?: string;
  cloudId?: string;
  moduleKey?: string;
  jira?: { issueKey?: string; projectKey?: string };
}

export type ActionPayload<K extends ActionKey> = Partial<ActionInput<K>> & { context?: ActionContext };
export type ActionHandler<K extends ActionKey> = (payload: ActionPayload<K>) => Promise<ActionResult<ActionData<K>>>;

const stub =
  <K extends ActionKey>(key: K): ActionHandler<K> =>
  async () => ({
    ok: false,
    dataset: 'sample',
    summary: `Undertow's ${key} is not built yet.`,
    openInUndertow: '',
    error: { code: 'NOT_CONFIGURED', message: `${key} is not built yet.` },
  });

export const actionHandlers: { [K in ActionKey]: ActionHandler<K> } = {
  get_area_cost: stub('get_area_cost'),
  list_hot_spots: stub('list_hot_spots'),
  explain_area: stub('explain_area'),
  find_similar_bugs: stub('find_similar_bugs'),
  log_debt_note: stub('log_debt_note'),
  build_case: stub('build_case'),
  create_rework_epic: stub('create_rework_epic'),
  check_payoff: stub('check_payoff'),
};

const wrap =
  <K extends ActionKey>(key: K) =>
  async (payload: ActionPayload<K>) => {
    try {
      return await actionHandlers[key](payload);
    } catch (e) {
      console.error(`action ${key} failed`, e);
      return { ok: false, dataset: 'sample', summary: 'Undertow could not answer this time.', openInUndertow: '', error: { code: 'INTERNAL', message: 'Internal error' } };
    }
  };

export const get_area_cost = wrap('get_area_cost');
export const list_hot_spots = wrap('list_hot_spots');
export const explain_area = wrap('explain_area');
export const find_similar_bugs = wrap('find_similar_bugs');
export const log_debt_note = wrap('log_debt_note');
export const build_case = wrap('build_case');
export const create_rework_epic = wrap('create_rework_epic');
export const check_payoff = wrap('check_payoff');
