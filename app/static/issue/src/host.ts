// Where the panel stands: which issue, how to open an issue or Undertow, how to open Rovo. Inside Jira these are the
// Forge bridge; on localhost they are inert so the panel can be opened and shot.
import './bridgeShim';
import { rovo, router, view } from '@forge/bridge';
import { openUndertow } from '../../../src/agent/questions';
import { inJira } from './client';

export interface Host {
  issueKey: string;
  /** `/jira/apps/<appId>/<envId>`, absent when the context does not say */
  appBase?: string;
}

export async function readHost(): Promise<Host> {
  if (import.meta.env.DEV && !inJira) return { issueKey: (await import('./dev')).issueKey(), appBase: '/jira/apps/dev/dev' };
  const ctx = await view.getContext();
  const ext = ctx.extension as { issue?: { key?: string } };
  const m = /extension\/([^/]+)\/([^/]+)\//.exec(ctx.localId ?? '');
  return { issueKey: ext.issue?.key ?? '', ...(m ? { appBase: `/jira/apps/${m[1]}/${m[2]}` } : {}) };
}

export function openInUndertow(host: Host, path: string): string | undefined {
  return host.appBase ? `${host.appBase}${path}` : undefined;
}

export function goTo(url: string): void {
  if (inJira) void router.navigate(url);
}

export function openIssue(key: string): void {
  if (inJira) void router.open(`/browse/${key}`);
}

export function askUndertow(prompt: string): void {
  if (inJira) void rovo.open({ type: 'forge', ...openUndertow(prompt) });
}
