// A simulated Jira site for the seeder tests: it takes the writes the seeder makes (project, components, bulk create,
// properties, worklogs, transitions, links, trash) and answers the reads the real sync makes, in Jira's JSON shape.
// Faults can be injected: a crash at the Nth write, a 429 at the Nth write, a bulk create that drops properties.
import { JiraRateLimited, type JiraClient, type JiraResult } from '../src/jira/client';

interface SimIssue {
  id: string;
  key: string;
  project: string;
  typeId: string;
  fields: Record<string, unknown>;
  props: Record<string, unknown>;
  worklogs: { id: string; started: string; timeSpentSeconds: number }[];
  cat: 'new' | 'indeterminate' | 'done';
  statusChanges: number;
  links: { other: string; outward: boolean }[];
}

const TYPES = [
  { id: '1', name: 'Epic', hierarchyLevel: 1, subtask: false },
  { id: '2', name: 'Story', hierarchyLevel: 0, subtask: false },
  { id: '3', name: 'Task', hierarchyLevel: 0, subtask: false },
  { id: '4', name: 'Bug', hierarchyLevel: 0, subtask: false },
  { id: '5', name: 'Subtask', hierarchyLevel: -1, subtask: true },
];
const STATUS = { new: { id: '1', name: 'To Do' }, indeterminate: { id: '3', name: 'In Progress' }, done: { id: '10001', name: 'Done' } };
const TRANSITION = { new: '11', indeterminate: '21', done: '31' } as const;
const CAT_OF_TRANSITION = { '11': 'new', '21': 'indeterminate', '31': 'done' } as const;

export interface SimOptions {
  timeZone?: string;
  /** Keys that already exist (and so cannot be taken). */
  takenKeys?: string[];
  /** The bulk create ignores `properties`. */
  dropBulkProperties?: boolean;
  /** Hide these fields from every create screen. */
  hiddenFields?: string[];
}

export class SimJira implements JiraClient {
  readonly projects = new Map<string, { id: string; deleted: boolean }>();
  readonly components: string[] = [];
  readonly issues: SimIssue[] = [];
  readonly writes: { method: string; path: string }[] = [];
  /** Writes that happened per issue id, to check pacing and idempotency. */
  readonly worklogPosts = new Map<string, number>();
  /** Throw a plain error on the nth write (1-based), once. */
  crashAtWrite?: number;
  /** Throw a 429 on the nth write (1-based), once. */
  limitAtWrite?: { n: number; seconds: number };
  private writeCount = 0;
  private nextId = 10000;
  private seq = new Map<string, number>();

  constructor(private readonly o: SimOptions = {}) {
    for (const k of o.takenKeys ?? []) this.projects.set(k, { id: `p-${k}`, deleted: false });
  }

  private res<T>(data: unknown, status = 200): JiraResult<T> {
    return { status, ok: status < 300, data: data as T };
  }

  private fault(): void {
    this.writeCount++;
    if (this.crashAtWrite === this.writeCount) {
      this.crashAtWrite = undefined;
      throw new Error('connection reset');
    }
    if (this.limitAtWrite?.n === this.writeCount) {
      const s = this.limitAtWrite.seconds;
      this.limitAtWrite = undefined;
      throw new JiraRateLimited(s, 429);
    }
  }

  private byId(id: string): SimIssue | undefined {
    return this.issues.find((i) => i.id === id || i.key === id);
  }

  private issueJson(i: SimIssue, wantProps: boolean): Record<string, unknown> {
    const type = TYPES.find((t) => t.id === i.typeId);
    const parentKey = (i.fields.parent as { key?: string } | undefined)?.key;
    const parent = parentKey ? this.byId(parentKey) : undefined;
    const parentType = parent ? TYPES.find((t) => t.id === parent.typeId) : undefined;
    return {
      id: i.id,
      key: i.key,
      fields: {
        summary: i.fields.summary,
        issuetype: type,
        status: { ...STATUS[i.cat], statusCategory: { key: i.cat } },
        project: { key: i.project },
        components: ((i.fields.components as { name: string }[] | undefined) ?? []).map((c) => ({ name: c.name })),
        labels: i.fields.labels ?? [],
        ...(parent ? { parent: { id: parent.id, key: parent.key, fields: { issuetype: parentType, summary: parent.fields.summary } } } : {}),
        created: '2026-12-14T09:00:00.000+0000',
        resolutiondate: i.cat === 'done' ? '2026-12-14T09:01:00.000+0000' : null,
        assignee: null,
        worklog: {
          total: i.worklogs.length,
          maxResults: 20,
          worklogs: i.worklogs.slice(0, 20).map((w) => ({ ...w, author: { accountId: 'acc-judge', displayName: 'The Judge' } })),
        },
        issuelinks: i.links.map((l) => {
          const o = this.byId(l.other);
          const ref = { id: o?.id, key: o?.key };
          return { type: { name: 'Relates' }, ...(l.outward ? { outwardIssue: ref } : { inwardIssue: ref }) };
        }),
      },
      ...(wantProps ? { properties: Object.fromEntries(Object.entries(i.props)) } : {}),
    };
  }

  async request<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
    const b = (body ?? {}) as Record<string, unknown>;
    const out = (data: unknown, status = 200): JiraResult<T> => this.res<T>(data, status);
    const [p, query = ''] = path.split('?');
    if (method !== 'GET' && !p?.endsWith('/search/jql') && !p?.endsWith('/approximate-count') && !p?.endsWith('/changelog/bulkfetch')) {
      this.writes.push({ method, path });
      this.fault();
    }
    let m: RegExpExecArray | null;

    if (p === '/rest/api/3/myself') return out({ accountId: 'acc-judge', timeZone: this.o.timeZone ?? 'UTC' });
    if (p === '/rest/api/3/serverInfo') return out({ baseUrl: 'https://judge.atlassian.net' });
    if (p === '/rest/api/3/configuration') return out({ timeTrackingEnabled: true });
    if (p === '/rest/api/3/status') return out(Object.values(STATUS).map((s, n) => ({ ...s, statusCategory: { key: (['new', 'indeterminate', 'done'] as const)[n] } })));
    if (p === '/rest/api/3/field') return out([]);

    if (p === '/rest/api/3/project' && method === 'POST') {
      const key = String(b.key);
      if (this.projects.has(key)) return out({ errors: { projectKey: `Project '${key}' uses this project key.` } }, 400);
      this.projects.set(key, { id: `p-${key}`, deleted: false });
      return out({ id: `p-${key}`, key }, 201);
    }
    if ((m = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(p ?? '')) && method === 'GET') {
      const pr = this.projects.get(decodeURIComponent(m[1] ?? ''));
      if (!pr || pr.deleted) return out({ errorMessages: ['No project could be found.'] }, 404);
      return out({ id: pr.id, issueTypes: TYPES });
    }
    if ((m = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(p ?? '')) && method === 'DELETE') {
      const pr = this.projects.get(decodeURIComponent(m[1] ?? ''));
      if (!pr) return out({}, 404);
      pr.deleted = true;
      return out({}, 204);
    }
    if (/\/project\/[^/]+\/components$/.test(p ?? '')) return out(this.components.map((name) => ({ name })));
    if (p === '/rest/api/3/component' && method === 'POST') {
      this.components.push(String(b.name));
      return out({ name: b.name }, 201);
    }
    if (/\/issue\/createmeta\/[^/]+\/issuetypes\/\d+$/.test(p ?? '')) {
      const all = ['summary', 'issuetype', 'project', 'description', 'labels', 'components', 'parent'].filter((f) => !(this.o.hiddenFields ?? []).includes(f));
      return out({ fields: all.map((fieldId) => ({ fieldId })) });
    }

    if (p === '/rest/api/3/issue/bulk' && method === 'POST') {
      const updates = (b.issueUpdates as { fields: Record<string, unknown>; properties?: { key: string; value: unknown }[] }[]) ?? [];
      const issues: { id: string; key: string }[] = [];
      for (const u of updates) {
        const project = (u.fields.project as { key: string }).key;
        const n = (this.seq.get(project) ?? 0) + 1;
        this.seq.set(project, n);
        const id = String(this.nextId++);
        const fields = { ...u.fields };
        for (const hidden of this.o.hiddenFields ?? []) delete fields[hidden];
        const issue: SimIssue = {
          id,
          key: `${project}-${n}`,
          project,
          typeId: String((u.fields.issuetype as { id: string }).id),
          fields,
          props: this.o.dropBulkProperties ? {} : Object.fromEntries((u.properties ?? []).map((pr) => [pr.key, pr.value])),
          worklogs: [],
          cat: 'new',
          statusChanges: 0,
          links: [],
        };
        this.issues.push(issue);
        issues.push({ id, key: issue.key });
      }
      return out({ issues, errors: [] }, 201);
    }
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/properties\/(.+)$/.exec(p ?? ''))) {
      const i = this.byId(decodeURIComponent(m[1] ?? ''));
      if (!i) return out({}, 404);
      const key = decodeURIComponent(m[2] ?? '');
      if (method === 'PUT') {
        if (Buffer.byteLength(JSON.stringify(b), 'utf8') > 32768) return out({ errorMessages: ['property too large'] }, 400);
        i.props[key] = b;
        return out({}, 200);
      }
      return i.props[key] === undefined ? out({}, 404) : out({ key, value: i.props[key] });
    }
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/.exec(p ?? ''))) {
      const i = this.byId(decodeURIComponent(m[1] ?? ''));
      if (!i) return out({}, 404);
      if (method === 'POST') {
        i.worklogs.push({ id: `w${i.worklogs.length + 1}`, started: String(b.started), timeSpentSeconds: Number(b.timeSpentSeconds) });
        this.worklogPosts.set(i.id, (this.worklogPosts.get(i.id) ?? 0) + 1);
        return out({ id: 'w' }, 201);
      }
      const start = Number(/startAt=(\d+)/.exec(query)?.[1] ?? 0);
      return out({ worklogs: i.worklogs.slice(start), total: i.worklogs.length });
    }
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(p ?? ''))) {
      const i = this.byId(decodeURIComponent(m[1] ?? ''));
      if (!i) return out({}, 404);
      if (method === 'GET') {
        return out({ transitions: (['new', 'indeterminate', 'done'] as const).filter((c) => c !== i.cat).map((c) => ({ id: TRANSITION[c], to: { statusCategory: { key: c } } })) });
      }
      const id = String((b.transition as { id: string }).id) as keyof typeof CAT_OF_TRANSITION;
      const to = CAT_OF_TRANSITION[id];
      if (!to || to === i.cat) return out({ errorMessages: ['invalid transition'] }, 400);
      i.cat = to;
      i.statusChanges++;
      return out({}, 204);
    }
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/changelog$/.exec(p ?? ''))) {
      const i = this.byId(decodeURIComponent(m[1] ?? ''));
      if (!i) return out({}, 404);
      return out({ values: Array.from({ length: i.statusChanges }, () => ({ items: [{ field: 'status', fieldId: 'status' }] })), total: i.statusChanges, isLast: true });
    }
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(p ?? ''))) {
      const i = this.byId(decodeURIComponent(m[1] ?? ''));
      if (!i) return out({}, 404);
      if (method === 'PUT') {
        Object.assign(i.fields, (b.fields as Record<string, unknown>) ?? {});
        return out({}, 204);
      }
      return out(this.issueJson(i, false));
    }
    if (p === '/rest/api/3/issueLink' && method === 'POST') {
      const a = this.byId((b.outwardIssue as { key: string }).key);
      const c = this.byId((b.inwardIssue as { key: string }).key);
      if (!a || !c) return out({}, 404);
      a.links.push({ other: c.id, outward: true });
      c.links.push({ other: a.id, outward: false });
      return out({}, 201);
    }

    if (p === '/rest/api/3/search/approximate-count') return out({ count: this.issues.length });
    if (p === '/rest/api/3/search/jql') {
      const jql = String(b.jql ?? '');
      if (/CHANGED FROM/.test(jql) || /^key in/.test(jql)) return out({ issues: [] });
      const project = /project (?:in \(|= )"([^"]+)"/.exec(jql)?.[1];
      const pool = this.issues.filter((i) => i.project === project);
      const size = Number(b.maxResults ?? 50);
      const start = Number(b.nextPageToken ?? 0);
      const wantProps = Array.isArray(b.properties) && b.properties.length > 0;
      return out({ issues: pool.slice(start, start + size).map((i) => this.issueJson(i, wantProps)), ...(start + size < pool.length ? { nextPageToken: String(start + size) } : {}) });
    }
    if (p === '/rest/api/3/changelog/bulkfetch') return out({ issueChangeLogs: [] });
    return out({ errorMessages: [`unexpected ${method} ${path}`] }, 404);
  }
}
