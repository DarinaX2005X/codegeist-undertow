// Resolver `ui`: the routing table of the UI API (contract.ts > UiApi). Every name is answered by a handler in
// handlers.ts; the scaffold test asserts every UI_API_NAMES entry is routed.
import Resolver from '@forge/resolver';
import { UI_API_NAMES } from '../api/contract';
import { makeHandlers, respond } from './handlers';
import { forgeServices, type Services } from './services';
import type { UiHandler, UiRoutes } from './types';

export type { UiContext, UiHandler, UiRoutes } from './types';
export { seedPort, devPort } from './ports';

/** Routes bound to the given services; production uses Forge's, tests bring their own. */
export function buildRoutes(getServices: () => Services): UiRoutes {
  let handlers: ReturnType<typeof makeHandlers> | undefined;
  const get = () => (handlers ??= makeHandlers(getServices()));
  const route = <N extends (typeof UI_API_NAMES)[number]>(name: N): UiHandler<N> => respond(name, (p, c) => get()[name](p, c));
  const routes = {} as { [N in (typeof UI_API_NAMES)[number]]: UiHandler<N> };
  for (const name of UI_API_NAMES) (routes as Record<string, unknown>)[name] = route(name);
  return routes;
}

let services: Services | undefined;
export const routes: UiRoutes = buildRoutes(() => (services ??= forgeServices()));

const resolver = new Resolver();
for (const name of UI_API_NAMES) {
  const handler = routes[name] as UiHandler<typeof name>;
  resolver.define(name, async ({ payload, context }) => handler(payload as never, context as never));
}

export const ui = resolver.getDefinitions();
