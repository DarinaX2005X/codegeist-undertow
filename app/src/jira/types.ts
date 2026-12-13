// The slice of Jira Cloud REST v3 JSON that Undertow reads. Only fields the adapter touches; everything optional
// because Jira omits what a project or a plan does not have.

export interface JiraStatusCategory {
  key?: string; // 'new' | 'indeterminate' | 'done' | 'undefined'
  name?: string;
}

export interface JiraStatus {
  id?: string;
  name?: string;
  statusCategory?: JiraStatusCategory;
}

export interface JiraIssueType {
  id?: string;
  name?: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

export interface JiraUser {
  accountId?: string;
  displayName?: string;
}

export interface JiraWorklog {
  id: string;
  started: string; // "2026-03-02T10:15:00.000+0000"
  timeSpentSeconds?: number;
  author?: JiraUser;
}

export interface JiraIssueLink {
  type?: { name?: string };
  inwardIssue?: { key?: string };
  outwardIssue?: { key?: string };
}

export interface JiraIssueFields {
  summary?: string;
  issuetype?: JiraIssueType;
  status?: JiraStatus;
  project?: { key?: string };
  components?: { name?: string }[];
  labels?: string[];
  parent?: { id?: string; key?: string; fields?: { issuetype?: JiraIssueType; summary?: string } };
  created?: string;
  resolutiondate?: string | null;
  assignee?: JiraUser | null;
  timespent?: number | null;
  worklog?: { total?: number; maxResults?: number; worklogs?: JiraWorklog[] };
  issuelinks?: JiraIssueLink[];
  [custom: `customfield_${string}`]: unknown;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: JiraIssueFields;
  /** Issue properties asked for in the search request, by key. */
  properties?: Record<string, unknown>;
}

export interface SearchPage {
  issues: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface ChangelogItem {
  field?: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

export interface ChangelogEntry {
  id?: string;
  created: string;
  items: ChangelogItem[];
}

export interface ChangelogResult {
  issueId: string;
  changeHistories: ChangelogEntry[];
}

/** What the `undertow.seed` issue property of a TIDE issue holds (PLAN > The sample in the judge's own Jira). */
export interface SeedProperty {
  sampleId?: string;
  createdAt?: string;
  doneAt?: string | null;
  reopenedAt?: string[];
  /**
   * Optional: when a seeded issue has no worklogs, the stretches it was "in progress" (Jira cannot backdate its own
   * transitions), so the estimate rule reads the same history the bundled sample has. `to: null` = still in progress.
   */
  intervals?: { from: string; to: string | null; assigneeId?: string }[];
}

export const SEED_PROPERTY = 'undertow.seed';
