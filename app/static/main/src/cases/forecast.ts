import type { CasePlan } from '@engine-types';
import { fmtH, r1 } from '../api/adapter';

export function recoveryFrom(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 50;
}

export interface Scenario {
  plan: CasePlan;
  recovery: number;
}

// Work from the rounded weekly savings shown in the proposal, so a reader can reproduce the math.
export function quarterBudget({ plan, recovery }: Scenario) {
  const budget = r1(plan.savingsPerWeek.mid * 13 * recovery / 100);
  const gap = r1(budget - plan.costHours);
  const balance = gap > 0 ? `${fmtH(gap)} h ahead` : gap < 0 ? `${fmtH(-gap)} h short` : 'Break-even';
  const threshold = Math.ceil(plan.costHours * 10 / 13) / 10;
  return { budget, gap, balance, threshold };
}

/** First whole percentage whose unrounded savings cover the quoted hours. */
export function minimumRecovery(plan: Pick<CasePlan, 'savingsPerWeek' | 'costHours'>) {
  const potential = plan.savingsPerWeek.mid * 13;
  if (!(potential > 0)) return null;
  const required = Math.max(1, Math.ceil(plan.costHours * 100 / potential - 1e-9));
  return required <= 100 ? required : null;
}
