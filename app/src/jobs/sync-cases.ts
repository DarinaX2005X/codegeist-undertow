// After a sync: bring every case of the dataset up to date from the facts: hours logged on its epic and stories,
// the date the rework was done (the epic's resolution, unless the user marked it), and the verdict.
import { verdictFor, type CaseRow } from '../engine/verdict';
import type { DatasetId, IssueFact, ReworkCase, Settings } from '../engine/types';
import type { Repo } from '../storage/repo';

export function caseIssueHours(facts: readonly IssueFact[], epicKey: string): number {
  const stories = facts.filter((f) => f.key === epicKey || f.epicKey === epicKey);
  const ids = new Set(stories.map((f) => f.id));
  const members = [...stories, ...facts.filter((f) => f.parentId && ids.has(f.parentId) && !ids.has(f.id))];
  let seconds = 0;
  for (const f of members) for (const s of f.slices) seconds += s.seconds;
  return Math.round(seconds / 360) / 10;
}

/** Returns how many case rows changed. A concurrent edit of a case (version conflict) is skipped; the next sync retries. */
export async function refreshCases(repo: Repo, dataset: DatasetId, facts: readonly IssueFact[], settings: Settings, now: string): Promise<number> {
  let changed = 0;
  for (const c of await repo.listCases(dataset)) {
    if (!c.epicKey) continue;
    const epic = facts.find((f) => f.key === c.epicKey);
    const reworkDoneAt = c.reworkDoneAt ?? (epic?.statusCategory === 'done' ? epic.doneAt : undefined);
    const actualCostHours = caseIssueHours(facts, c.epicKey);
    const row: CaseRow = { ...c, ...(reworkDoneAt ? { reworkDoneAt } : {}), actualCostHours };
    const verdict = verdictFor(row, facts, settings, now);
    const next: ReworkCase = { ...c, ...(reworkDoneAt ? { reworkDoneAt } : {}), actualCostHours, verdict };
    if (JSON.stringify(next) === JSON.stringify(c)) continue;
    if (await repo.updateCase(next, c.version)) changed++;
  }
  return changed;
}
