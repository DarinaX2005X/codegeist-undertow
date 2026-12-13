// Queries over the Forge SQL schema (migrations.ts). Every statement is keyed by `dataset`, bound with parameters,
// and written in the SQL both MySQL and the test database speak (REPLACE INTO as the upsert).
import type { DatasetId, DebtNote, IssueFact, MapResult, ReworkCase, WeeklyPoint, WorkSlice } from '../engine/types';
import { asBool, chunk, fromDb, fromJson, placeholders, toDb, tuples, type SqlPort } from './sql';

export interface IntervalRow {
  issueId: string;
  assigneeId?: string;
  from: string;
  /** null = still in progress. */
  to: string | null;
}

export interface WeeklyRow extends WeeklyPoint {
  areaId: string;
}

export interface SeedMapRow {
  sampleId: string;
  kind: string;
  jiraId: string;
  jiraKey?: string;
}

const FACT_COLUMNS =
  'dataset, issue_id, issue_key, project_key, summary, kind, type_name, status_category, areas, epic_key, parent_id, components, labels, created_at, done_at, reopened_at, points, hours_source, linked_keys, seeded, url, sync_version';
const SLICE_COLUMNS = 'dataset, slice_id, issue_id, started, seconds, source, author_id, author_name';
/** One snapshot part stays well under the 1 MiB request limit even when every character takes 4 bytes. */
export const SNAPSHOT_PART_CHARS = 200_000;

interface FactRowDb {
  issue_id: string;
  issue_key: string;
  project_key: string;
  summary: string;
  kind: string;
  type_name: string;
  status_category: string;
  areas: unknown;
  epic_key: string | null;
  parent_id: string | null;
  components: unknown;
  labels: unknown;
  created_at: unknown;
  done_at: unknown;
  reopened_at: unknown;
  points: number | null;
  hours_source: string;
  linked_keys: unknown;
  seeded: unknown;
  url: string;
}

interface SliceRowDb {
  slice_id: string;
  issue_id: string;
  started: unknown;
  seconds: number;
  source: string;
  author_id: string | null;
  author_name: string | null;
}

function factFromRow(dataset: DatasetId, r: FactRowDb, slices: WorkSlice[]): IssueFact {
  return {
    dataset,
    id: r.issue_id,
    key: r.issue_key,
    projectKey: r.project_key,
    summary: r.summary,
    url: r.url,
    kind: r.kind as IssueFact['kind'],
    typeName: r.type_name,
    statusCategory: r.status_category as IssueFact['statusCategory'],
    areas: fromJson<string[]>(r.areas, []),
    ...(r.epic_key ? { epicKey: r.epic_key } : {}),
    ...(r.parent_id ? { parentId: r.parent_id } : {}),
    components: fromJson<string[]>(r.components, []),
    labels: fromJson<string[]>(r.labels, []),
    createdAt: fromDb(r.created_at),
    ...(r.done_at ? { doneAt: fromDb(r.done_at) } : {}),
    reopenedAt: fromJson<string[]>(r.reopened_at, []),
    ...(r.points !== null && r.points !== undefined ? { points: Number(r.points) } : {}),
    hoursSource: r.hours_source as IssueFact['hoursSource'],
    slices,
    linkedKeys: fromJson<string[]>(r.linked_keys, []),
    ...(asBool(r.seeded) ? { seeded: true } : {}),
  };
}

function sliceFromRow(r: SliceRowDb): WorkSlice {
  return {
    id: r.slice_id,
    started: fromDb(r.started),
    seconds: Number(r.seconds),
    source: r.source === 'status' ? 'status' : 'worklog',
    ...(r.author_id ? { authorId: r.author_id } : {}),
    ...(r.author_name ? { authorName: r.author_name } : {}),
  };
}

export class Repo {
  constructor(private readonly db: SqlPort) {}

  // ---------- facts ----------

  /** Inserts or replaces facts and their worklog slices; estimate slices are rewritten separately at the end of a sync. */
  async upsertFacts(dataset: DatasetId, facts: readonly IssueFact[], syncVersion: number): Promise<void> {
    for (const part of chunk(facts, 20)) {
      const params: unknown[] = [];
      for (const f of part) {
        params.push(
          dataset, f.id, f.key, f.projectKey, f.summary, f.kind, f.typeName, f.statusCategory, JSON.stringify(f.areas), f.epicKey ?? null, f.parentId ?? null,
          JSON.stringify(f.components), JSON.stringify(f.labels), toDb(f.createdAt), f.doneAt ? toDb(f.doneAt) : null, JSON.stringify(f.reopenedAt),
          f.points ?? null, f.hoursSource, JSON.stringify(f.linkedKeys), f.seeded ? 1 : 0, f.url, syncVersion,
        );
      }
      await this.db.exec(`REPLACE INTO issue_fact (${FACT_COLUMNS}) VALUES ${tuples(part.length, 22)}`, params);
    }
    const ids = facts.map((f) => f.id);
    for (const part of chunk(ids, 100)) {
      await this.db.exec(`DELETE FROM work_slice WHERE dataset = ? AND source = 'worklog' AND issue_id IN (${placeholders(part.length)})`, [dataset, ...part]);
    }
    const rows = facts.flatMap((f) => f.slices.filter((s) => s.source === 'worklog').map((s) => ({ f, s })));
    for (const part of chunk(rows, 100)) {
      const params: unknown[] = [];
      for (const { f, s } of part) params.push(dataset, s.id, f.id, toDb(s.started), s.seconds, s.source, s.authorId ?? null, s.authorName ?? null);
      await this.db.exec(`REPLACE INTO work_slice (${SLICE_COLUMNS}) VALUES ${tuples(part.length, 8)}`, params);
    }
  }

  async replaceIntervals(dataset: DatasetId, byIssue: ReadonlyMap<string, readonly Omit<IntervalRow, 'issueId'>[]>): Promise<void> {
    const ids = [...byIssue.keys()];
    for (const part of chunk(ids, 100)) {
      await this.db.exec(`DELETE FROM status_interval WHERE dataset = ? AND issue_id IN (${placeholders(part.length)})`, [dataset, ...part]);
    }
    const rows: { issueId: string; seq: number; iv: Omit<IntervalRow, 'issueId'> }[] = [];
    for (const [issueId, list] of byIssue) list.forEach((iv, seq) => rows.push({ issueId, seq, iv }));
    for (const part of chunk(rows, 100)) {
      const params: unknown[] = [];
      for (const r of part) params.push(dataset, r.issueId, r.seq, r.iv.assigneeId ?? null, toDb(r.iv.from), r.iv.to ? toDb(r.iv.to) : null);
      await this.db.exec(`REPLACE INTO status_interval (dataset, issue_id, seq, assignee_id, from_at, to_at) VALUES ${tuples(part.length, 6)}`, params);
    }
  }

  async loadIntervals(dataset: DatasetId): Promise<IntervalRow[]> {
    const out: IntervalRow[] = [];
    let afterId = '';
    let afterSeq = -1;
    for (let guard = 0; guard < 1000; guard++) {
      const rows = await this.db.select<{ issue_id: string; seq: number; assignee_id: string | null; from_at: unknown; to_at: unknown }>(
        'SELECT issue_id, seq, assignee_id, from_at, to_at FROM status_interval WHERE dataset = ? AND (issue_id > ? OR (issue_id = ? AND seq > ?)) ORDER BY issue_id, seq LIMIT 2000',
        [dataset, afterId, afterId, afterSeq],
      );
      for (const r of rows) out.push({ issueId: r.issue_id, ...(r.assignee_id ? { assigneeId: r.assignee_id } : {}), from: fromDb(r.from_at), to: r.to_at ? fromDb(r.to_at) : null });
      const last = rows[rows.length - 1];
      if (rows.length < 2000 || !last) break;
      afterId = last.issue_id;
      afterSeq = Number(last.seq);
    }
    return out;
  }

  /** Replaces all estimate slices of the dataset; `issueIds` are the issues that have no worklogs. */
  async replaceEstimateSlices(dataset: DatasetId, byIssue: Readonly<Record<string, readonly WorkSlice[]>>): Promise<void> {
    await this.db.exec(`DELETE FROM work_slice WHERE dataset = ? AND source = 'status'`, [dataset]);
    const rows = Object.entries(byIssue).flatMap(([issueId, list]) => list.map((s) => ({ issueId, s })));
    for (const part of chunk(rows, 100)) {
      const params: unknown[] = [];
      for (const { issueId, s } of part) params.push(dataset, s.id, issueId, toDb(s.started), s.seconds, 'status', s.authorId ?? null, null);
      await this.db.exec(`REPLACE INTO work_slice (${SLICE_COLUMNS}) VALUES ${tuples(part.length, 8)}`, params);
    }
  }

  /** Issues of the dataset with no worklog slice (the estimate-mode issues), as ids. */
  async estimateIssueIds(dataset: DatasetId): Promise<string[]> {
    const rows = await this.db.select<{ issue_id: string }>('SELECT issue_id FROM issue_fact WHERE dataset = ? AND hours_source = ?', [dataset, 'estimate']);
    return rows.map((r) => r.issue_id);
  }

  async deleteFactsBefore(dataset: DatasetId, syncVersion: number): Promise<number> {
    const old = await this.db.select<{ issue_id: string }>('SELECT issue_id FROM issue_fact WHERE dataset = ? AND sync_version < ?', [dataset, syncVersion]);
    for (const part of chunk(old.map((r) => r.issue_id), 100)) {
      const ph = placeholders(part.length);
      await this.db.exec(`DELETE FROM work_slice WHERE dataset = ? AND issue_id IN (${ph})`, [dataset, ...part]);
      await this.db.exec(`DELETE FROM status_interval WHERE dataset = ? AND issue_id IN (${ph})`, [dataset, ...part]);
      await this.db.exec(`DELETE FROM issue_fact WHERE dataset = ? AND issue_id IN (${ph})`, [dataset, ...part]);
    }
    return old.length;
  }

  async updateAreas(dataset: DatasetId, rows: readonly { issueId: string; areas: string[] }[]): Promise<void> {
    for (const r of rows) await this.db.exec('UPDATE issue_fact SET areas = ? WHERE dataset = ? AND issue_id = ?', [JSON.stringify(r.areas), dataset, r.issueId]);
  }

  async countFacts(dataset: DatasetId): Promise<number> {
    const rows = await this.db.select<{ n: number }>('SELECT COUNT(*) AS n FROM issue_fact WHERE dataset = ?', [dataset]);
    return Number(rows[0]?.n ?? 0);
  }

  /** Epic keys that issues point to but the dataset does not hold as issues (epics outside the projects or the lookback). */
  async missingEpicKeys(dataset: DatasetId): Promise<string[]> {
    const rows = await this.db.select<{ epic_key: string }>(
      'SELECT DISTINCT epic_key FROM issue_fact WHERE dataset = ? AND epic_key IS NOT NULL AND epic_key NOT IN (SELECT issue_key FROM issue_fact WHERE dataset = ?) ORDER BY epic_key LIMIT 100',
      [dataset, dataset],
    );
    return rows.map((r) => r.epic_key);
  }

  /** All facts of a dataset with their slices, read in pages so no response nears the 4 MiB limit. */
  async loadFacts(dataset: DatasetId): Promise<IssueFact[]> {
    const out: IssueFact[] = [];
    let after = '';
    for (let guard = 0; guard < 200; guard++) {
      const rows = await this.db.select<FactRowDb>(
        `SELECT ${FACT_COLUMNS.replace('dataset, ', '')} FROM issue_fact WHERE dataset = ? AND issue_id > ? ORDER BY issue_id LIMIT 200`,
        [dataset, after],
      );
      if (!rows.length) break;
      const slices = await this.slicesOf(dataset, rows.map((r) => r.issue_id));
      for (const r of rows) out.push(factFromRow(dataset, r, slices.get(r.issue_id) ?? []));
      after = rows[rows.length - 1]?.issue_id ?? after;
      if (rows.length < 200) break;
    }
    return out;
  }

  private async slicesOf(dataset: DatasetId, issueIds: readonly string[]): Promise<Map<string, WorkSlice[]>> {
    const byIssue = new Map<string, WorkSlice[]>();
    let after = '';
    for (let guard = 0; guard < 500; guard++) {
      const rows = await this.db.select<SliceRowDb>(
        `SELECT slice_id, issue_id, started, seconds, source, author_id, author_name FROM work_slice WHERE dataset = ? AND issue_id IN (${placeholders(issueIds.length)}) AND slice_id > ? ORDER BY slice_id LIMIT 4000`,
        [dataset, ...issueIds, after],
      );
      for (const r of rows) {
        const list = byIssue.get(r.issue_id) ?? [];
        list.push(sliceFromRow(r));
        byIssue.set(r.issue_id, list);
      }
      if (rows.length < 4000) break;
      after = rows[rows.length - 1]?.slice_id ?? after;
    }
    for (const list of byIssue.values()) list.sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : a.id < b.id ? -1 : 1));
    return byIssue;
  }

  async getFactByKey(dataset: DatasetId, key: string): Promise<IssueFact | undefined> {
    const rows = await this.db.select<FactRowDb>(`SELECT ${FACT_COLUMNS.replace('dataset, ', '')} FROM issue_fact WHERE dataset = ? AND issue_key = ? LIMIT 1`, [dataset, key]);
    const r = rows[0];
    if (!r) return undefined;
    const slices = await this.slicesOf(dataset, [r.issue_id]);
    return factFromRow(dataset, r, slices.get(r.issue_id) ?? []);
  }

  /** Throws away everything synced for a dataset (facts, slices, intervals, snapshots, weekly rows); cases and notes stay. */
  async clearDataset(dataset: DatasetId): Promise<void> {
    for (const table of ['issue_fact', 'work_slice', 'status_interval', 'snapshot', 'snapshot_chunk', 'weekly_area']) {
      await this.db.exec(`DELETE FROM ${table} WHERE dataset = ?`, [dataset]);
    }
  }

  // ---------- snapshots ----------

  async putSnapshot(dataset: DatasetId, configHash: string, map: MapResult): Promise<void> {
    // ASCII-only JSON: parts split anywhere, and no multi-byte character is cut in two on its way to the database
    const body = JSON.stringify(map).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const parts = splitString(body, SNAPSHOT_PART_CHARS);
    const key = [dataset, map.period.key, configHash] as const;
    await this.db.exec('DELETE FROM snapshot_chunk WHERE dataset = ? AND period_key = ? AND config_hash = ?', [...key]);
    for (let i = 0; i < parts.length; i++) {
      await this.db.exec('REPLACE INTO snapshot_chunk (dataset, period_key, config_hash, part, body) VALUES (?,?,?,?,?)', [...key, i, parts[i]]);
    }
    // the pointer row goes last: a reader sees a snapshot only when all its parts are there
    await this.db.exec('REPLACE INTO snapshot (dataset, period_key, config_hash, computed_at, sync_version, result_json) VALUES (?,?,?,?,?,?)', [
      ...key,
      toDb(map.computedAt),
      map.syncVersion,
      JSON.stringify({ chunks: parts.length }),
    ]);
  }

  async getSnapshot(dataset: DatasetId, periodKey: string, configHash: string): Promise<MapResult | undefined> {
    const head = await this.db.select<{ result_json: unknown }>('SELECT result_json FROM snapshot WHERE dataset = ? AND period_key = ? AND config_hash = ?', [dataset, periodKey, configHash]);
    const row = head[0];
    if (!row) return undefined;
    const n = fromJson<{ chunks?: number }>(row.result_json, {}).chunks ?? 0;
    if (!n) return undefined;
    const parts = await this.db.select<{ part: number; body: string }>(
      'SELECT part, body FROM snapshot_chunk WHERE dataset = ? AND period_key = ? AND config_hash = ? ORDER BY part',
      [dataset, periodKey, configHash],
    );
    if (parts.length !== n) return undefined;
    return JSON.parse(parts.map((p) => p.body).join('')) as MapResult;
  }

  /** Drops snapshots computed before `syncVersion` (an older sync's maps); newer ones stay. */
  async pruneSnapshots(dataset: DatasetId, syncVersion: number): Promise<void> {
    const old = await this.db.select<{ period_key: string; config_hash: string }>('SELECT period_key, config_hash FROM snapshot WHERE dataset = ? AND sync_version < ?', [dataset, syncVersion]);
    for (const o of old) {
      await this.db.exec('DELETE FROM snapshot_chunk WHERE dataset = ? AND period_key = ? AND config_hash = ?', [dataset, o.period_key, o.config_hash]);
      await this.db.exec('DELETE FROM snapshot WHERE dataset = ? AND period_key = ? AND config_hash = ?', [dataset, o.period_key, o.config_hash]);
    }
  }

  // ---------- weekly series ----------

  async replaceWeekly(dataset: DatasetId, rows: readonly WeeklyRow[]): Promise<void> {
    await this.db.exec('DELETE FROM weekly_area WHERE dataset = ?', [dataset]);
    for (const part of chunk(rows, 100)) {
      const params: unknown[] = [];
      for (const r of part) params.push(dataset, r.areaId, r.weekStart.slice(0, 10), r.leak, r.unplanned, r.all, r.featuresDone);
      await this.db.exec(`REPLACE INTO weekly_area (dataset, area_id, week_start, leak_hours, unplanned_hours, all_hours, features_done) VALUES ${tuples(part.length, 7)}`, params);
    }
  }

  async getWeekly(dataset: DatasetId, areaId: string): Promise<WeeklyPoint[]> {
    const rows = await this.db.select<{ week_start: unknown; leak_hours: number; unplanned_hours: number; all_hours: number; features_done: number }>(
      'SELECT week_start, leak_hours, unplanned_hours, all_hours, features_done FROM weekly_area WHERE dataset = ? AND area_id = ? ORDER BY week_start',
      [dataset, areaId],
    );
    return rows.map((r) => ({ weekStart: fromDb(r.week_start).slice(0, 10), leak: Number(r.leak_hours), unplanned: Number(r.unplanned_hours), all: Number(r.all_hours), featuresDone: Number(r.features_done) }));
  }

  // ---------- cases ----------

  async insertCase(c: ReworkCase): Promise<void> {
    await this.db.exec('INSERT INTO rework_case (dataset, case_id, area_id, state, created_by, created_at, case_json, epic_key, version) VALUES (?,?,?,?,?,?,?,?,?)', [
      c.dataset, c.caseId, c.areaId, c.state, c.createdBy, toDb(c.createdAt), JSON.stringify(c), c.epicKey ?? null, c.version,
    ]);
  }

  /** Writes the case only if its stored version is `expectedVersion`; returns the stored case (version + 1) or undefined on a conflict. */
  async updateCase(c: ReworkCase, expectedVersion: number): Promise<ReworkCase | undefined> {
    const next: ReworkCase = { ...c, version: expectedVersion + 1 };
    const changed = await this.db.exec('UPDATE rework_case SET state = ?, epic_key = ?, case_json = ?, version = ? WHERE dataset = ? AND case_id = ? AND version = ?', [
      next.state, next.epicKey ?? null, JSON.stringify(next), next.version, next.dataset, next.caseId, expectedVersion,
    ]);
    return changed === 1 ? next : undefined;
  }

  async getCase(caseId: string): Promise<ReworkCase | undefined> {
    const rows = await this.db.select<{ case_json: unknown; version: number }>('SELECT case_json, version FROM rework_case WHERE case_id = ? LIMIT 1', [caseId]);
    return rows[0] ? this.caseOf(rows[0]) : undefined;
  }

  async listCases(dataset: DatasetId): Promise<ReworkCase[]> {
    const rows = await this.db.select<{ case_json: unknown; version: number }>('SELECT case_json, version FROM rework_case WHERE dataset = ? ORDER BY created_at DESC, case_id LIMIT 200', [dataset]);
    return rows.map((r) => this.caseOf(r));
  }

  async deleteCase(dataset: DatasetId, caseId: string): Promise<void> {
    await this.db.exec('DELETE FROM rework_case WHERE dataset = ? AND case_id = ?', [dataset, caseId]);
  }

  private caseOf(r: { case_json: unknown; version: number }): ReworkCase {
    const c = fromJson<ReworkCase>(r.case_json, undefined as unknown as ReworkCase);
    return { ...c, version: Number(r.version) };
  }

  // ---------- debt notes ----------

  async addDebtNote(n: DebtNote): Promise<void> {
    await this.db.exec('INSERT INTO debt_note (dataset, note_id, area_id, issue_key, hours, note, author_id, created_at, source) VALUES (?,?,?,?,?,?,?,?,?)', [
      n.dataset, n.noteId, n.areaId ?? null, n.issueKey ?? null, n.hours, n.note, n.authorId, toDb(n.createdAt), n.source,
    ]);
  }

  async listDebtNotes(dataset: DatasetId, areaId?: string): Promise<DebtNote[]> {
    const rows = await this.db.select<{ note_id: string; area_id: string | null; issue_key: string | null; hours: number; note: string; author_id: string; created_at: unknown; source: string }>(
      `SELECT note_id, area_id, issue_key, hours, note, author_id, created_at, source FROM debt_note WHERE dataset = ?${areaId ? ' AND area_id = ?' : ''} ORDER BY created_at DESC, note_id LIMIT 100`,
      areaId ? [dataset, areaId] : [dataset],
    );
    return rows.map((r) => ({
      noteId: r.note_id,
      dataset,
      ...(r.area_id ? { areaId: r.area_id } : {}),
      ...(r.issue_key ? { issueKey: r.issue_key } : {}),
      hours: Number(r.hours),
      note: r.note,
      authorId: r.author_id,
      createdAt: fromDb(r.created_at),
      source: r.source as DebtNote['source'],
    }));
  }

  // ---------- seed map ----------

  async putSeedMap(dataset: DatasetId, rows: readonly SeedMapRow[]): Promise<void> {
    for (const part of chunk(rows, 100)) {
      const params: unknown[] = [];
      for (const r of part) params.push(dataset, r.sampleId, r.kind, r.jiraId, r.jiraKey ?? null);
      await this.db.exec(`REPLACE INTO seed_map (dataset, sample_id, kind, jira_id, jira_key) VALUES ${tuples(part.length, 5)}`, params);
    }
  }

  async getSeedMap(dataset: DatasetId, kind?: string): Promise<SeedMapRow[]> {
    const rows = await this.db.select<{ sample_id: string; kind: string; jira_id: string; jira_key: string | null }>(
      `SELECT sample_id, kind, jira_id, jira_key FROM seed_map WHERE dataset = ?${kind ? ' AND kind = ?' : ''} ORDER BY sample_id`,
      kind ? [dataset, kind] : [dataset],
    );
    return rows.map((r) => ({ sampleId: r.sample_id, kind: r.kind, jiraId: r.jira_id, ...(r.jira_key ? { jiraKey: r.jira_key } : {}) }));
  }

  async clearSeedMap(dataset: DatasetId): Promise<void> {
    await this.db.exec('DELETE FROM seed_map WHERE dataset = ?', [dataset]);
  }
}

function splitString(s: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
}
