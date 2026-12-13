// The one door to Jira. Everything above it (reads, sync, resolvers) talks to the `JiraClient` interface, so tests
// replace it with recorded JSON and the sync can be driven into a 429 on purpose. Production binds it to
// `asUser(accountId)` (impersonation in jobs) or `asUser()` (the viewer inside a resolver); there is no asApp read.
import { asUser, assumeTrustedRoute } from '@forge/api';

export interface JiraResult<T = unknown> {
  status: number;
  ok: boolean;
  data: T;
}

export interface JiraClient {
  request<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>>;
}

/** Jira (or Forge's proxy) asked us to slow down: 429, or 503 with Retry-After. The caller reschedules the same work. */
export class JiraRateLimited extends Error {
  constructor(
    public readonly retryAfterSeconds: number,
    public readonly status: number,
  ) {
    super(`Jira is limiting requests (HTTP ${status}); retry in ${retryAfterSeconds} s`);
    this.name = 'JiraRateLimited';
  }
}

export class JiraHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly what: string,
    public readonly detail: string,
  ) {
    super(`${what}: HTTP ${status}${detail ? ` ${detail}` : ''}`);
    this.name = 'JiraHttpError';
  }
}

export const DEFAULT_RETRY_SECONDS = 30;
export const MAX_RETRY_SECONDS = 900;

/** Retry-After is delta-seconds or an HTTP date; anything else falls back to a safe default. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number {
  if (!value) return DEFAULT_RETRY_SECONDS;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(MAX_RETRY_SECONDS, Math.max(1, Math.ceil(secs)));
  const at = Date.parse(value);
  if (!Number.isNaN(at)) return Math.min(MAX_RETRY_SECONDS, Math.max(1, Math.ceil((at - nowMs) / 1000)));
  return DEFAULT_RETRY_SECONDS;
}

/** Throws JiraHttpError unless the call succeeded; the one place a "must work" read is written. */
export async function must<T>(call: Promise<JiraResult<T>>, what: string): Promise<T> {
  const r = await call;
  if (!r.ok) {
    const detail = typeof r.data === 'string' ? r.data.slice(0, 200) : errorMessages(r.data);
    throw new JiraHttpError(r.status, what, detail);
  }
  return r.data;
}

function errorMessages(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const d = data as { errorMessages?: unknown; errors?: unknown; message?: unknown };
  const parts: string[] = [];
  if (Array.isArray(d.errorMessages)) parts.push(...d.errorMessages.map(String));
  if (d.errors && typeof d.errors === 'object') parts.push(...Object.values(d.errors as object).map(String));
  if (typeof d.message === 'string') parts.push(d.message);
  return parts.join('; ').slice(0, 300);
}

type RequestFn = (
  route: ReturnType<typeof assumeTrustedRoute>,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
) => Promise<{
  status: number;
  ok: boolean;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
}>;

interface FetchLike {
  requestJira: RequestFn;
  requestConfluence: RequestFn;
}

function bind(who: FetchLike, product: 'jira' | 'confluence' = 'jira'): JiraClient {
  return {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
      const init = {
        method,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      };
      const target = assumeTrustedRoute(path);
      const res = await (product === 'jira' ? who.requestJira(target, init) : who.requestConfluence(target, init));
      if (res.status === 429 || res.status === 503) throw new JiraRateLimited(parseRetryAfter(res.headers.get('retry-after')), res.status);
      const text = await res.text();
      let data: unknown = undefined;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      return { status: res.status, ok: res.ok, data: data as T };
    },
  };
}

/** Reads as a real user in a job: Forge impersonation, needs `allowImpersonation` on the scopes and the user's earlier consent. */
export function jiraAsAccount(accountId: string): JiraClient {
  return bind(asUser(accountId) as unknown as FetchLike);
}

/** Reads as the person who invoked the resolver. */
export function jiraAsViewer(): JiraClient {
  return bind(asUser() as unknown as FetchLike);
}

/** Confluence through the same interface: paths start with /wiki. A 403/404 means Confluence is not connected or not allowed. */
export function confluenceAsViewer(): JiraClient {
  return bind(asUser() as unknown as FetchLike, 'confluence');
}
