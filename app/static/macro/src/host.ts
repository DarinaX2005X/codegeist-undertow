// Where the macro stands: which case it was placed with, how to open Undertow or an epic. Inside Confluence these are
// the Forge bridge; on localhost they are inert so the macro can be opened and shot.
import './bridgeShim';
import { router, view } from '@forge/bridge';
import { caseIdFromContext } from '../../../src/issue';
import { inHost } from './client';

export interface Host {
  caseId?: string;
  /** `https://<site>/jira/apps/<appId>/<envId>`, absent when the context does not say */
  appBase?: string;
  siteUrl?: string;
}

export async function readHost(): Promise<Host> {
  if (import.meta.env.DEV && !inHost) return { caseId: (await import('./dev')).caseIdOf(), appBase: 'https://example.atlassian.net/jira/apps/dev/dev', siteUrl: 'https://example.atlassian.net' };
  const ctx = await view.getContext();
  const m = /extension\/([^/]+)\/([^/]+)\//.exec(ctx.localId ?? '');
  const site = (ctx.siteUrl ?? '').replace(/\/wiki\/?$/, '').replace(/\/$/, '');
  const caseId = caseIdFromContext(ctx.extension);
  return { ...(caseId ? { caseId } : {}), siteUrl: site, ...(m && site ? { appBase: `${site}/jira/apps/${m[1]}/${m[2]}` } : {}) };
}

/** Opens a Jira or Undertow address in a new tab (a Confluence page stays where it is). */
export function open(url: string): void {
  if (inHost) void router.open(url);
}
