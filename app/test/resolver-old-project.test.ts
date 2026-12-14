import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));
vi.mock('@forge/resolver', () => ({ default: class { define() { return this; } getDefinitions() { return {}; } } }));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] }, sql: {} }));

import type { ApiResponse } from '../src/api/contract';
import { settingsFor, settingsHash } from '../src/storage/config';
import { loadSettings } from '../src/storage/settings';
import { makeEnv, type TestEnv } from './jira-testkit';

type Any = ApiResponse<any>;
const call = (env: TestEnv, name: string, payload?: unknown): Promise<Any> => (env.routes as unknown as Record<string, (p: unknown, c: unknown) => Promise<Any>>)[name]!(payload, { accountId: 'acc-1' });
const data = async (env: TestEnv, name: string, payload?: unknown) => {
  const r = await call(env, name, payload);
  if (!r.ok) throw new Error(`${name}: ${r.error.code} ${r.error.message}`);
  return r.data;
};

const issue = (n: number, type: string, month: string, hours: number) => ({
  id: String(50000 + n),
  key: `OLD-${n}`,
  fields: {
    summary: `${type} number ${n} in the ledger`,
    issuetype: { name: type },
    status: { name: 'Done', statusCategory: { key: 'done' } },
    project: { key: 'OLD' },
    components: [{ name: n % 2 ? 'Ledger' : 'Reports' }],
    labels: [],
    created: `2017-0${(n % 8) + 1}-10T09:00:00.000+0000`,
    updated: '2018-10-01T10:00:00.000+0000',
    resolutiondate: `2018-${month}-20T09:00:00.000+0000`,
    worklog: { total: 1, worklogs: [{ id: `ow${n}`, started: `2018-${month}-05T09:00:00.000+0000`, timeSpentSeconds: hours * 3600, author: { accountId: 'acc-2' } }] },
  },
});

describe('a project whose last activity is years back', () => {
  async function setup() {
    const issues = [issue(1, 'Story', '03', 30), issue(2, 'Story', '04', 20), issue(3, 'Bug', '05', 12), issue(4, 'Bug', '06', 9), issue(5, 'Story', '07', 25), issue(6, 'Bug', '08', 6)];
    const env = await makeEnv({ issues });
    const inner = env.jira.request.bind(env.jira);
    env.svc.jira = () => ({
      request: async <T,>(m: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
        if (path.includes('mypermissions')) return { status: 200, ok: true, data: { permissions: { BROWSE_PROJECTS: { havePermission: true }, ADMINISTER: { havePermission: true } } } as unknown as T };
        if (path.startsWith('/rest/api/3/project/search')) return { status: 200, ok: true, data: { values: [{ key: 'OLD', name: 'Ledger' }], isLast: true } as unknown as T };
        return inner<T>(m, path, body);
      },
    });
    return env;
  }

  it('previews first and last activity, and the lookback raised to ten years reaches it', async () => {
    const env = await setup();
    const scope = await data(env, 'previewScope', { projectKeys: ['OLD'], lookbackDays: 365 });
    expect(scope).toMatchObject({ lastActivity: '2018-10-01T10:00:00.000Z', firstActivity: '2017-02-10T09:00:00.000Z', issues: 6 });
    expect((await call(env, 'saveSettings', { patch: { lookbackDays: 3651 }, expectedVersion: 1 })).ok).toBe(false);
    const saved = await data(env, 'saveSettings', { patch: { projectKeys: ['OLD'], lookbackDays: 3650 }, expectedVersion: 1 });
    expect(saved.lookbackDays).toBe(3650);
    await env.pump();
    expect(env.jira.searches.some((s) => /updated >= -3650d/.test(s.jql))).toBe(true);
    expect(await env.repo.countFacts('site')).toBe(6);
  });

  it('reads a custom period anchored at the last activity, and anchors the weekly series there', async () => {
    const env = await setup();
    await data(env, 'saveSettings', { patch: { projectKeys: ['OLD'], lookbackDays: 3650 }, expectedVersion: 1 });
    await env.pump();
    const period = 'custom:2018-01-01_2018-12-31';
    const map = await data(env, 'getMap', { dataset: 'site', period });
    expect(map.period.key).toBe(period);
    expect(map.totals.allHours).toBe(102);
    expect(map.areas.length).toBe(2);
    expect(map.areas.some((a: { leak: { hours: number } }) => a.leak.hours > 0)).toBe(true);
    const empty = await data(env, 'getMap', { dataset: 'site', period: 'last-90d' });
    expect(empty.totals.allHours).toBe(0);
    const weekly = await env.repo.getWeekly('site', map.areas[0].area.id);
    expect(weekly.length).toBeGreaterThan(20);
    expect(weekly[weekly.length - 1]!.weekStart.startsWith('2018')).toBe(true);
    expect(await env.repo.getSnapshot('site', period, settingsHash(settingsFor('site', await loadSettings(env.kv))))).toBeDefined();
  });
});
