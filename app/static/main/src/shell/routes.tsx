/*
  Routes of the global page.

  How a screen plugs in (case builder, cases, check after, settings, first run):
  create `src/<folder>/routes.tsx` in cases/, settings/ or start/ that exports
      export const routes: RouteDef[] = [{ path: '/cases/:caseId', render: ({ params }) => <CaseScreen id={params.caseId!} /> }];
  The shell picks it up by itself (import.meta.glob below); nobody edits this file.
  - `path` uses `:name` segments; the paths the map and area already link to are in PATHS (shell/context.ts):
    /area/:areaId/case (Build the case, with backdrop), /cases, /cases/:caseId, /settings, /start.
  - The shell draws the frame (logo, Sample / Your Jira, period, settings) above every route; `bare: true` drops it
    (a first run that needs the whole page).
  - `backdrop: '/area/:areaId'` renders that route underneath with the same params, for a dialog over a screen
    (Build the case opens over its area).
  - Inside a screen, `useShell()` gives dataset, period, navigate/link (they carry ?dataset and ?period),
    the overview, `api` calls go through `../api/client`, and `issueLink(key)` says how to show an issue key.
*/
import type { ReactNode } from 'react';
import { AreaScreen } from '../area/AreaScreen';
import { MapScreen } from '../map/MapScreen';

export interface ScreenProps {
  params: Record<string, string | undefined>;
}

export interface RouteDef {
  path: string;
  render: (p: ScreenProps) => ReactNode;
  /** no frame above the screen */
  bare?: boolean;
  /** a route rendered underneath, for dialogs over a screen */
  backdrop?: string;
}

export { PATHS } from './context';

const own: RouteDef[] = [
  { path: '/', render: () => <MapScreen /> },
  { path: '/area/:areaId', render: ({ params }) => <AreaScreen areaId={params.areaId ?? ''} /> },
];

const plugged = import.meta.glob<{ routes?: RouteDef[] }>(['../cases/routes.tsx', '../settings/routes.tsx', '../start/routes.tsx'], { eager: true });

export const ROUTES: RouteDef[] = [...Object.values(plugged).flatMap((m) => m.routes ?? []), ...own];

export function match(pattern: string, pathname: string): ScreenProps['params'] | null {
  const p = pattern.split('/').filter(Boolean);
  const s = pathname.split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const params: ScreenProps['params'] = {};
  for (let i = 0; i < p.length; i++) {
    const seg = p[i]!;
    const val = s[i]!;
    if (seg.startsWith(':')) { try { params[seg.slice(1)] = decodeURIComponent(val); } catch { return null; } }
    else if (seg !== val) return null;
  }
  return params;
}

export function resolve(pathname: string): { route: RouteDef; params: ScreenProps['params'] } | null {
  for (const route of ROUTES) {
    const params = match(route.path, pathname);
    if (params) return { route, params };
  }
  return null;
}

export function fill(pattern: string, params: ScreenProps['params']): string {
  return pattern.replace(/:([A-Za-z]+)/g, (_, k: string) => encodeURIComponent(params[k] ?? ''));
}
