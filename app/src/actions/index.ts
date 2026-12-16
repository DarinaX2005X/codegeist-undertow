// Actions shared by the Rovo agent and rovo:mcp (contract.ts > ActionApi). One exported handler per action key;
// the manifest points function `act-<key>` at `index.<key>` (function keys max 23 chars). Identity comes only from
// the Forge invocation context, never an action input. The logic is in handlers.ts, the Forge bindings in ports.ts (loaded on the first call).
import type { ActionKey, ActionResult } from '../api/contract';
import { makeHandlers } from './handlers';
import type { ActionHandler, Handlers } from './types';

export type { ActionContext, ActionHandler, ActionPayload, Handlers } from './types';

let handlers: Promise<Handlers> | undefined;

async function production(): Promise<Handlers> {
  handlers ??= import('./ports')
    .then((m) => makeHandlers(m.forgeDeps()))
    .catch((e) => {
      handlers = undefined; // a failed start is tried again on the next call, not remembered
      throw e;
    });
  return handlers;
}

const lazy =
  <K extends ActionKey>(key: K): ActionHandler<K> =>
  async (payload) => (await production())[key](payload as never) as never;

export const actionHandlers: Handlers = {
  get_area_cost: lazy('get_area_cost'),
  list_hot_spots: lazy('list_hot_spots'),
  explain_area: lazy('explain_area'),
  find_similar_bugs: lazy('find_similar_bugs'),
  log_debt_note: lazy('log_debt_note'),
  build_case: lazy('build_case'),
  create_rework_epic: lazy('create_rework_epic'),
  check_payoff: lazy('check_payoff'),
};

const internal = (key: ActionKey): ActionResult<never> => ({
  ok: false,
  dataset: 'sample',
  summary: 'Undertow could not answer this time. Nothing was changed. Try again in a moment.',
  openInUndertow: '',
  error: { code: 'INTERNAL', message: `${key} failed on Undertow's side.` },
});

const wrap =
  <K extends ActionKey>(key: K) =>
  async (payload: Parameters<ActionHandler<K>>[0], context?: { accountId?: string }) => {
    try {
      return await actionHandlers[key]({ ...payload, context: { ...payload?.context, accountId: context?.accountId } } as Parameters<ActionHandler<K>>[0]);
    } catch (e) {
      console.error(`action ${key} failed`, e instanceof Error ? e.name : 'unknown');
      return internal(key);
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
