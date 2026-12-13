// Hand-written Jira REST JSON in the shape of search/jql, worklog and changelog bulkfetch answers.
import type { JiraIssue, JiraWorklog } from '../src/jira/types';
import type { FakeSite } from './jira-testkit';

const wl = (id: string, started: string, seconds: number, who = 'acc-1'): JiraWorklog => ({
  id,
  started,
  timeSpentSeconds: seconds,
  author: { accountId: who, displayName: who === 'acc-1' ? 'Mira Okafor' : 'Jonas Weil' },
});

const type = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra });
const status = (name: string, key: 'new' | 'indeterminate' | 'done') => ({ id: key === 'new' ? '1' : key === 'done' ? '10001' : '3', name, statusCategory: { key } });
const base = { project: { key: 'TIDE' }, labels: [] as string[], components: [{ name: 'Payments' }], created: '2026-01-12T09:00:00.000+0000' };

/** A story with three worklogs, story points and an epic. */
export const storyLogged: JiraIssue = {
  id: '10001',
  key: 'TIDE-1',
  fields: {
    ...base,
    summary: 'Add refund webhook retries',
    issuetype: type('Story'),
    status: status('Done', 'done'),
    resolutiondate: '2026-02-03T15:00:00.000+0000',
    parent: { id: '10100', key: 'TIDE-100', fields: { issuetype: type('Epic', { hierarchyLevel: 1 }), summary: 'Payments rework' } },
    customfield_10016: 5,
    worklog: {
      total: 3,
      maxResults: 20,
      worklogs: [wl('w1', '2026-01-20T09:00:00.000+0000', 4 * 3600), wl('w2', '2026-01-21T09:00:00.000+0000', 3 * 3600), wl('w3', '2026-01-22T10:00:00.000+0000', 2 * 3600, 'acc-2')],
    },
  },
};

/** A worklog-heavy bug: the search result carries 20 of 45 worklogs, the rest comes from the worklog endpoint. */
export const bugHeavy: JiraIssue = {
  id: '10002',
  key: 'TIDE-2',
  fields: {
    ...base,
    summary: 'Refund webhook retried twice after 504 from gateway',
    issuetype: type('Bug'),
    status: status('Done', 'done'),
    resolutiondate: '2026-02-20T12:00:00.000+0000',
    worklog: { total: 45, maxResults: 20, worklogs: heavyLogs(20) },
  },
};

export function heavyLogs(n: number): JiraWorklog[] {
  return Array.from({ length: n }, (_, i) => wl(`h${i + 1}`, `2026-02-${String(1 + (i % 20)).padStart(2, '0')}T10:00:00.000+0000`, 1800));
}

/** In progress since Monday 2 March, no worklogs: estimate mode. */
export const storyNoLogs: JiraIssue = {
  id: '10003',
  key: 'TIDE-3',
  fields: { ...base, summary: 'Saved cards on the checkout page', issuetype: type('Story'), status: status('In Progress', 'indeterminate'), assignee: { accountId: 'acc-1' }, worklog: { total: 0, worklogs: [] } },
};

/** A second in-progress issue of the same person from Wednesday: the estimate splits their hours. */
export const storyNoLogs2: JiraIssue = {
  id: '10008',
  key: 'TIDE-8',
  fields: { ...base, summary: 'Payment method icons', issuetype: type('Story'), status: status('In Progress', 'indeterminate'), assignee: { accountId: 'acc-1' }, worklog: { total: 0, worklogs: [] } },
};

/** A bug that was done, reopened and is in progress again. */
export const bugReopened: JiraIssue = {
  id: '10004',
  key: 'TIDE-4',
  fields: {
    ...base,
    summary: 'Duplicate charge on retry',
    issuetype: type('Bug'),
    status: status('In Progress', 'indeterminate'),
    worklog: { total: 2, worklogs: [wl('r1', '2026-02-02T10:00:00.000+0000', 3600), wl('r2', '2026-02-25T10:00:00.000+0000', 7200)] },
  },
};

export const subtask: JiraIssue = {
  id: '10005',
  key: 'TIDE-5',
  fields: {
    ...base,
    summary: 'Write the retry unit tests',
    issuetype: type('Sub-task', { subtask: true }),
    status: status('Done', 'done'),
    resolutiondate: '2026-02-02T10:00:00.000+0000',
    parent: { id: '10001', key: 'TIDE-1', fields: { issuetype: type('Story') } },
    worklog: { total: 1, worklogs: [wl('s1', '2026-01-23T10:00:00.000+0000', 3600)] },
  },
};

/** A JSM incident with no component of its own, linked to a bug. */
export const incident: JiraIssue = {
  id: '10006',
  key: 'TIDE-6',
  fields: {
    ...base,
    components: [],
    summary: 'Checkout down for 12 minutes',
    issuetype: type('Incident'),
    labels: ['postmortem'],
    status: status('Done', 'done'),
    resolutiondate: '2026-02-21T08:00:00.000+0000',
    issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'TIDE-2' } }],
    worklog: { total: 1, worklogs: [wl('i1', '2026-02-21T07:00:00.000+0000', 3600)] },
  },
};

/** A TIDE issue: Jira cannot backdate, so the true dates ride on the undertow.seed property. */
export const seeded: JiraIssue = {
  id: '10007',
  key: 'TIDE-7',
  fields: {
    ...base,
    created: '2026-03-06T10:00:00.000+0000',
    summary: 'Gateway timeout on partial refunds',
    issuetype: type('Bug'),
    status: status('Done', 'done'),
    resolutiondate: '2026-03-06T10:05:00.000+0000',
    worklog: { total: 1, worklogs: [wl('t1', '2026-01-10T10:00:00.000+0000', 7200)] },
  },
  properties: { 'undertow.seed': { sampleId: 'S-7', createdAt: '2026-01-08T09:00:00.000Z', doneAt: '2026-01-30T16:00:00.000Z', reopenedAt: ['2026-02-04T09:00:00.000Z'] } },
};

export const epic: JiraIssue = {
  id: '10100',
  key: 'TIDE-100',
  fields: { ...base, components: [], summary: 'Payments rework', issuetype: type('Epic', { hierarchyLevel: 1 }), status: status('To Do', 'new'), worklog: { total: 0, worklogs: [] } },
};

const change = (created: string, fromId: string, from: string, toId: string, to: string) => ({
  created,
  items: [{ field: 'status', fieldId: 'status', from: fromId, fromString: from, to: toId, toString: to }],
});

export function site(extra: Partial<FakeSite> = {}): FakeSite {
  return {
    issues: [storyLogged, bugHeavy, storyNoLogs, storyNoLogs2, bugReopened, subtask, incident, seeded, epic],
    worklogs: { '10002': heavyLogs(45) },
    reopenedIds: ['10004'],
    changelogs: {
      '10003': [change('2026-03-02T09:00:00.000+0000', '1', 'To Do', '3', 'In Progress')],
      '10008': [change('2026-03-04T09:00:00.000+0000', '1', 'To Do', '3', 'In Progress')],
      '10004': [
        change('2026-02-01T09:00:00.000+0000', '1', 'To Do', '3', 'In Progress'),
        change('2026-02-10T09:00:00.000+0000', '3', 'In Progress', '10001', 'Done'),
        change('2026-02-24T09:00:00.000+0000', '10001', 'Done', '3', 'In Progress'),
      ],
    },
    ...extra,
  };
}
