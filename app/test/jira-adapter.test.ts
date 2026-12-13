import { describe, expect, it } from 'vitest';
import { analyseHistory, catalogFrom } from '../src/jira/history';
import { classifyKind, DEFAULT_KIND_MAP } from '../src/jira/kinds';
import { issueToFact } from '../src/jira/normalize';
import { parseRetryAfter } from '../src/jira/client';
import { readIssuePage, zoneOffsetMinutes } from '../src/jira/read';
import { fakeJira } from './jira-testkit';
import { bugHeavy, bugReopened, epic, incident, seeded, site, storyLogged, storyNoLogs, subtask } from './jira-fixtures';

const ctx = {
  dataset: 'site' as const,
  siteUrl: 'https://acme.atlassian.net/',
  kindMap: DEFAULT_KIND_MAP,
  taskIsFeatureProjects: new Set<string>(),
  storyPointsField: 'customfield_10016',
};
const catalog = catalogFrom([
  { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
  { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
  { id: '10001', name: 'Done', statusCategory: { key: 'done' } },
]);

describe('kind mapping', () => {
  const k = (typeName: string, labels: string[] = [], taskIsFeature = false) => classifyKind({ typeName, labels, taskIsFeature }, DEFAULT_KIND_MAP);
  it('maps types and labels', () => {
    expect(k('Story')).toBe('feature');
    expect(k('Bug')).toBe('bug');
    expect(k('Incident')).toBe('incident');
    expect(k('Task', ['postmortem'])).toBe('incident');
    expect(k('Bug', ['incident'])).toBe('incident');
    expect(k('Tech Debt')).toBe('debt');
    expect(k('Task', ['refactor'])).toBe('debt');
    expect(k('Bug', ['refactor'])).toBe('bug');
    expect(k('Task')).toBe('other');
    expect(k('Task', [], true)).toBe('feature');
    expect(k('Epic')).toBe('other');
  });
});

describe('Jira to IssueFact', () => {
  it('worklog issue: logged slices, points, epic, url', () => {
    const { fact, needsHistory } = issueToFact(storyLogged, storyLogged.fields.worklog?.worklogs ?? [], ctx);
    expect(fact).toMatchObject({ key: 'TIDE-1', kind: 'feature', hoursSource: 'logged', points: 5, epicKey: 'TIDE-100', components: ['Payments'], statusCategory: 'done', url: 'https://acme.atlassian.net/browse/TIDE-1' });
    expect(fact.slices.map((s) => s.seconds)).toEqual([14400, 10800, 7200]);
    expect(fact.slices[0]).toMatchObject({ id: 'wl:w1', started: '2026-01-20T09:00:00.000Z', source: 'worklog', authorId: 'acc-1' });
    expect(fact.doneAt).toBe('2026-02-03T15:00:00.000Z');
    expect(needsHistory).toBe(false);
  });

  it('no-worklog issue needs history and is an estimate', () => {
    const { fact, needsHistory } = issueToFact(storyNoLogs, [], ctx);
    expect(fact.hoursSource).toBe('estimate');
    expect(fact.slices).toEqual([]);
    expect(needsHistory).toBe(true);
  });

  it('sub-task keeps its parent id; incident keeps its links and kind', () => {
    expect(issueToFact(subtask, subtask.fields.worklog?.worklogs ?? [], ctx).fact).toMatchObject({ parentId: '10001', kind: 'other' });
    expect(issueToFact(incident, incident.fields.worklog?.worklogs ?? [], ctx).fact).toMatchObject({ kind: 'incident', linkedKeys: ['TIDE-2'], components: [] });
  });

  it('epics are facts of type Epic', () => {
    expect(issueToFact(epic, [], ctx).fact).toMatchObject({ typeName: 'Epic', hoursSource: 'estimate' });
  });

  it('a TIDE issue takes its dates from the undertow.seed property', () => {
    const { fact, needsHistory } = issueToFact(seeded, seeded.fields.worklog?.worklogs ?? [], ctx);
    expect(fact).toMatchObject({ seeded: true, createdAt: '2026-01-08T09:00:00.000Z', doneAt: '2026-01-30T16:00:00.000Z', reopenedAt: ['2026-02-04T09:00:00.000Z'] });
    expect(needsHistory).toBe(false);
  });
});

describe('status history', () => {
  it('finds in-progress stretches, a reopen and the last done', () => {
    const h = analyseHistory(
      site().changelogs?.['10004'].map((c) => ({ ...c, items: c.items })) as never,
      catalog,
      { currentCat: 'indeterminate', currentAssigneeId: 'acc-1', createdAt: '2026-01-12T09:00:00.000Z' },
    );
    expect(h.reopenedAt).toEqual(['2026-02-24T09:00:00.000Z']);
    expect(h.lastDoneAt).toBe('2026-02-10T09:00:00.000Z');
    expect(h.intervals).toEqual([
      { from: '2026-02-01T09:00:00.000Z', to: '2026-02-10T09:00:00.000Z', assigneeId: 'acc-1' },
      { from: '2026-02-24T09:00:00.000Z', to: null, assigneeId: 'acc-1' },
    ]);
  });

  it('cuts a stretch when the assignee changes', () => {
    const h = analyseHistory(
      [
        { created: '2026-03-02T09:00:00.000+0000', items: [{ fieldId: 'status', from: '1', to: '3' }] },
        { created: '2026-03-03T09:00:00.000+0000', items: [{ fieldId: 'assignee', from: 'a', to: 'b' }] },
      ],
      catalog,
      { currentCat: 'indeterminate', currentAssigneeId: 'b', createdAt: '2026-03-01T00:00:00.000Z' },
    );
    expect(h.intervals).toEqual([
      { from: '2026-03-02T09:00:00.000Z', to: '2026-03-03T09:00:00.000Z', assigneeId: 'a' },
      { from: '2026-03-03T09:00:00.000Z', to: null, assigneeId: 'b' },
    ]);
  });
});

describe('reading a page', () => {
  it('fetches overflow worklogs, history only where needed, and reopens by JQL', async () => {
    const jira = fakeJira(site());
    const page = await readIssuePage(jira, [storyLogged, bugHeavy, storyNoLogs, bugReopened], {
      ctx,
      catalog,
      statusNames: ['To Do', 'In Progress', 'Done'],
      startedAfterMs: 0,
    });
    const by = Object.fromEntries(page.items.map((i) => [i.fact.key, i]));
    expect(by['TIDE-2']?.fact.slices).toHaveLength(45); // 20 embedded + overflow replaced by the full list
    expect(by['TIDE-4']?.fact.reopenedAt).toEqual(['2026-02-24T09:00:00.000Z']);
    expect(by['TIDE-3']?.intervals).toEqual([{ from: '2026-03-02T09:00:00.000Z', to: null, assigneeId: 'acc-1' }]);
    expect(by['TIDE-1']?.intervals).toEqual([]);
    const fetched = jira.calls.filter((c) => c.path === '/rest/api/3/changelog/bulkfetch');
    expect(fetched).toHaveLength(1);
    expect((fetched[0]?.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys.sort()).toEqual(['10003', '10004']); // not the two logged, resolved issues
    expect((fetched[0]?.body as { fieldIds: string[] }).fieldIds).toEqual(['status', 'assignee']);
  });
});

describe('helpers', () => {
  it('Retry-After as seconds or date; zone offsets', () => {
    expect(parseRetryAfter('14')).toBe(14);
    expect(parseRetryAfter(null)).toBe(30);
    expect(parseRetryAfter('Fri, 06 Mar 2026 17:31:00 GMT', Date.parse('2026-03-06T17:30:00Z'))).toBe(60);
    expect(zoneOffsetMinutes('Europe/Berlin', new Date('2026-01-15T12:00:00Z'))).toBe(60);
    expect(zoneOffsetMinutes('Asia/Almaty', new Date('2026-01-15T12:00:00Z'))).toBe(300);
    expect(zoneOffsetMinutes(undefined, new Date())).toBe(0);
  });
});
