// Forge SQL schema (PLAN > Where data lives). Every table has `dataset` in its key; no AUTO_INCREMENT; ids are strings.
// Append new migrations at the end; never edit an applied one. Applied from consumers and the selfcheck.
import { migrationRunner } from '@forge/sql';

export const MIGRATIONS: readonly [name: string, statement: string][] = [
  [
    'v001_issue_fact',
    `CREATE TABLE IF NOT EXISTS issue_fact (
      dataset VARCHAR(16) NOT NULL,
      issue_id VARCHAR(32) NOT NULL,
      issue_key VARCHAR(64) NOT NULL,
      project_key VARCHAR(64) NOT NULL,
      summary VARCHAR(512) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      type_name VARCHAR(128) NOT NULL,
      status_category VARCHAR(16) NOT NULL,
      areas JSON NOT NULL,
      epic_key VARCHAR(64) NULL,
      parent_id VARCHAR(32) NULL,
      components JSON NOT NULL,
      labels JSON NOT NULL,
      created_at DATETIME NOT NULL,
      done_at DATETIME NULL,
      reopened_at JSON NOT NULL,
      points DOUBLE NULL,
      hours_source VARCHAR(16) NOT NULL,
      linked_keys JSON NOT NULL,
      seeded BOOLEAN NOT NULL DEFAULT FALSE,
      url VARCHAR(512) NOT NULL,
      sync_version INT NOT NULL,
      PRIMARY KEY (dataset, issue_id),
      KEY idx_fact_key (dataset, issue_key)
    )`,
  ],
  [
    'v002_work_slice',
    `CREATE TABLE IF NOT EXISTS work_slice (
      dataset VARCHAR(16) NOT NULL,
      slice_id VARCHAR(64) NOT NULL,
      issue_id VARCHAR(32) NOT NULL,
      started DATETIME NOT NULL,
      seconds INT NOT NULL,
      source VARCHAR(16) NOT NULL,
      author_id VARCHAR(128) NULL,
      author_name VARCHAR(255) NULL,
      PRIMARY KEY (dataset, slice_id),
      KEY idx_slice_issue (dataset, issue_id),
      KEY idx_slice_started (dataset, started)
    )`,
  ],
  [
    'v003_snapshot',
    `CREATE TABLE IF NOT EXISTS snapshot (
      dataset VARCHAR(16) NOT NULL,
      period_key VARCHAR(64) NOT NULL,
      config_hash VARCHAR(64) NOT NULL,
      computed_at DATETIME NOT NULL,
      sync_version INT NOT NULL,
      result_json LONGTEXT NOT NULL,
      PRIMARY KEY (dataset, period_key, config_hash)
    )`,
  ],
  [
    'v004_weekly_area',
    `CREATE TABLE IF NOT EXISTS weekly_area (
      dataset VARCHAR(16) NOT NULL,
      area_id VARCHAR(255) NOT NULL,
      week_start DATE NOT NULL,
      leak_hours DOUBLE NOT NULL,
      unplanned_hours DOUBLE NOT NULL,
      all_hours DOUBLE NOT NULL,
      features_done INT NOT NULL,
      PRIMARY KEY (dataset, area_id, week_start)
    )`,
  ],
  [
    'v005_rework_case',
    `CREATE TABLE IF NOT EXISTS rework_case (
      dataset VARCHAR(16) NOT NULL,
      case_id VARCHAR(64) NOT NULL,
      area_id VARCHAR(255) NOT NULL,
      state VARCHAR(32) NOT NULL,
      created_by VARCHAR(128) NOT NULL,
      created_at DATETIME NOT NULL,
      case_json LONGTEXT NOT NULL,
      epic_key VARCHAR(64) NULL,
      version INT NOT NULL,
      PRIMARY KEY (dataset, case_id),
      KEY idx_case_area (dataset, area_id)
    )`,
  ],
  [
    'v006_debt_note',
    `CREATE TABLE IF NOT EXISTS debt_note (
      dataset VARCHAR(16) NOT NULL,
      note_id VARCHAR(64) NOT NULL,
      area_id VARCHAR(255) NULL,
      issue_key VARCHAR(64) NULL,
      hours DOUBLE NOT NULL,
      note VARCHAR(1000) NOT NULL,
      author_id VARCHAR(128) NOT NULL,
      created_at DATETIME NOT NULL,
      source VARCHAR(16) NOT NULL,
      PRIMARY KEY (dataset, note_id),
      KEY idx_note_area (dataset, area_id)
    )`,
  ],
  [
    'v007_seed_map',
    `CREATE TABLE IF NOT EXISTS seed_map (
      dataset VARCHAR(16) NOT NULL,
      sample_id VARCHAR(64) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      jira_id VARCHAR(64) NOT NULL,
      jira_key VARCHAR(64) NULL,
      PRIMARY KEY (dataset, sample_id, kind)
    )`,
  ],
  [
    // In-progress stretches of issues with no worklogs; the estimate rule runs over all of them at the end of a sync.
    'v008_status_interval',
    `CREATE TABLE IF NOT EXISTS status_interval (
      dataset VARCHAR(16) NOT NULL,
      issue_id VARCHAR(32) NOT NULL,
      seq INT NOT NULL,
      assignee_id VARCHAR(128) NULL,
      from_at DATETIME NOT NULL,
      to_at DATETIME NULL,
      PRIMARY KEY (dataset, issue_id, seq)
    )`,
  ],
  [
    // A Forge SQL request is limited to 1 MiB, a map with receipts can be about that: snapshots are written in parts.
    'v009_snapshot_chunk',
    `CREATE TABLE IF NOT EXISTS snapshot_chunk (
      dataset VARCHAR(16) NOT NULL,
      period_key VARCHAR(64) NOT NULL,
      config_hash VARCHAR(64) NOT NULL,
      part INT NOT NULL,
      body LONGTEXT NOT NULL,
      PRIMARY KEY (dataset, period_key, config_hash, part)
    )`,
  ],
];

let applied: Promise<string[]> | null = null;

/** Idempotent; safe to call at the start of every consumer run. Returns the names applied in this call. */
export function applyMigrations(): Promise<string[]> {
  if (!applied) {
    for (const [name, statement] of MIGRATIONS) migrationRunner.enqueue(name, statement);
    applied = migrationRunner.run().catch((e) => {
      applied = null;
      throw e;
    });
  }
  return applied;
}
