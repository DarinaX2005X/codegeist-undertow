// Confluence for the case page: the same one-door interface as Jira (`JiraClient.request`), bound to a person
// (`asUser(accountId)`, so authorship and space permissions are theirs) with the app itself as the fallback only when
// Forge refuses to impersonate. Everything above this file speaks in `PageResult` and `ConfluenceProblem`.
import { asApp, asUser, assumeTrustedRoute } from '@forge/api';
import { parseRetryAfter, JiraRateLimited, type JiraClient, type JiraResult } from '../jira/client';
import { allText, type AdfDoc } from './adf';

/** Why the page could not be made, in words a person can act on. `retryable` means trying again later may work. */
export class ConfluenceProblem extends Error {
  constructor(
    public readonly code: 'not_connected' | 'forbidden' | 'no_space' | 'conflict' | 'rejected' | 'unavailable',
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ConfluenceProblem';
  }
}

type RequestFn = (
  route: ReturnType<typeof assumeTrustedRoute>,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
) => Promise<{ status: number; ok: boolean; headers: { get: (name: string) => string | null }; text: () => Promise<string> }>;

function bind(requestConfluence: RequestFn): JiraClient {
  return {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
      const init = {
        method,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      };
      const res = await requestConfluence(assumeTrustedRoute(path), init);
      if (res.status === 429 || res.status === 503) throw new JiraRateLimited(parseRetryAfter(res.headers.get('retry-after')), res.status);
      const raw = await res.text();
      let data: unknown = undefined;
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = raw;
        }
      }
      return { status: res.status, ok: res.ok, data: data as T };
    },
  };
}

/**
 * Confluence as the person who asked. If Forge will not impersonate for Confluence scopes (a thrown error, or 401 on
 * the very first call), the same call is made as the app, which the page then says in its footer; a 403 is never
 * retried as the app, because that would hand out access the person does not have.
 */
export function confluenceAsAccount(accountId: string): JiraClient {
  const user = bind((asUser(accountId) as unknown as { requestConfluence: RequestFn }).requestConfluence);
  const app = bind((asApp() as unknown as { requestConfluence: RequestFn }).requestConfluence);
  let viaApp = false;
  return {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
      if (viaApp) return app.request<T>(method, path, body);
      try {
        const r = await user.request<T>(method, path, body);
        if (r.status !== 401) return r;
      } catch (e) {
        if (e instanceof JiraRateLimited) throw e;
        console.warn('Confluence as the user failed, using the app', e instanceof Error ? e.message : e);
      }
      viaApp = true;
      return app.request<T>(method, path, body);
    },
  };
}

interface V2Error {
  errors?: { status?: number; code?: string; title?: string; detail?: string }[];
  message?: string;
}

function errorText(data: unknown): string {
  if (typeof data === 'string') return data.slice(0, 300);
  if (!data || typeof data !== 'object') return '';
  const d = data as V2Error;
  const parts = (d.errors ?? []).map((e) => [e.title, e.detail].filter(Boolean).join(': '));
  if (d.message) parts.push(d.message);
  return parts.join('; ').slice(0, 300);
}

/** Turns an unsuccessful Confluence answer into a problem a person can read. */
export function problemFrom(status: number, data: unknown, what: string): ConfluenceProblem {
  const detail = errorText(data);
  if (status === 404 || status === 410) {
    return new ConfluenceProblem('not_connected', 'Confluence is not connected to Undertow on this site. Install Undertow on Confluence too, or choose a space on a site where it is installed, then retry the page.', status);
  }
  if (status === 401 || status === 403) {
    return new ConfluenceProblem('forbidden', `You or Undertow cannot create pages in that Confluence space (${what}: HTTP ${status}). Choose a space where you can add pages, or ask its admin, then retry the page.`, status);
  }
  if (status === 400 && /title/i.test(detail) && /already|exists|same/i.test(detail)) {
    return new ConfluenceProblem('conflict', 'A page with this title already exists in the space.', status);
  }
  if (status === 400 || status === 413) {
    return new ConfluenceProblem('rejected', `Confluence did not accept the page (${what}: HTTP ${status}${detail ? `, ${detail}` : ''}). Retry the page; if it fails again, the case is still complete in Jira.`, status);
  }
  return new ConfluenceProblem('unavailable', `Confluence answered ${what} with HTTP ${status}. Retry the page in a few minutes.`, status);
}

export interface PageResult {
  id: string;
  url: string;
  title: string;
}

interface PageApi {
  id?: string | number;
  title?: string;
  _links?: { webui?: string; base?: string };
  body?: { atlas_doc_format?: { value?: string }; storage?: { value?: string } };
}

const pageResult = (d: PageApi, fallbackTitle: string, wikiBase?: string): PageResult => {
  const base = (d._links?.base ?? wikiBase ?? '').replace(/\/+$/, '');
  const webui = d._links?.webui ?? '';
  return { id: String(d.id ?? ''), title: d.title ?? fallbackTitle, url: base && webui ? `${base}${webui}` : base };
};

/** Pages of the space with exactly this title, with their body so our own can be told from someone else's. */
async function pagesTitled(c: JiraClient, spaceId: string, title: string): Promise<PageApi[]> {
  const r = await c.request<{ results?: PageApi[] }>('GET', `/wiki/api/v2/pages?space-id=${encodeURIComponent(spaceId)}&title=${encodeURIComponent(title)}&body-format=atlas_doc_format&limit=25`);
  if (!r.ok) throw problemFrom(r.status, r.data, 'looking for an earlier page');
  return r.data?.results ?? [];
}

/**
 * Creates the page, or finds the one an earlier, interrupted run already made for this case (it carries the case id in
 * its body). A title taken by someone else's page gets a date, then the case id, so a retry never stacks duplicates.
 */
export async function createCasePage(
  c: JiraClient,
  args: { spaceId: string; title: string; adf: AdfDoc; caseId: string; builtOn: string },
): Promise<PageResult & { adopted: boolean }> {
  if (!args.spaceId) throw new ConfluenceProblem('no_space', 'No Confluence space was chosen for the page. Choose a space in Undertow settings, then retry the page.');
  const titles = [args.title, `${args.title} (${args.builtOn})`, `${args.title} (${args.caseId.slice(-8)})`];
  for (const title of titles) {
    const r = await c.request<PageApi & V2Error>('POST', '/wiki/api/v2/pages', {
      spaceId: args.spaceId,
      status: 'current',
      title,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(args.adf) },
    });
    if (r.ok) return { ...pageResult(r.data, title), adopted: false };
    const problem = problemFrom(r.status, r.data, 'creating the page');
    if (problem.code !== 'conflict') throw problem;
    const mine = (await pagesTitled(c, args.spaceId, title)).find((pg) => (pg.body?.atlas_doc_format?.value ?? '').includes(args.caseId));
    if (mine) return { ...pageResult(mine, title), adopted: true };
  }
  throw new ConfluenceProblem('conflict', 'Pages with the title of this case already exist in the space. Rename or move them, then retry the page.');
}

/** The macro came through if the stored page still holds our extension; used to say so in the logs, never to fail. */
export async function macroSurvived(c: JiraClient, pageId: string, moduleKey: string): Promise<boolean> {
  const r = await c.request<PageApi>('GET', `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=atlas_doc_format`);
  if (!r.ok) return false;
  const body = r.data?.body?.atlas_doc_format?.value ?? '';
  if (!body) return false;
  try {
    return allText(JSON.parse(body) as AdfDoc).includes(`/static/${moduleKey}`);
  } catch {
    return false;
  }
}
