import { describe, expect, it } from 'vitest';
import { minimumRecovery, quarterBudget, recoveryFrom } from '../static/main/src/cases/forecast';
import type { CasePlan } from '../src/engine/types';

function plan(costHours: number, weekly: number) {
  return {costHours, savingsPerWeek: {mid:weekly, low:weekly, high:weekly}} as CasePlan;
}

describe('quarterly rework planning',()=>{
  it('retains both Payments scenarios and finds the first whole percentage that covers the estimate',()=>{
    const p=plan(62,15.8);
    const run=(recovery:number)=>quarterBudget({plan:p,recovery});
    expect(run(50)).toMatchObject({budget:102.7,gap:40.7,balance:'40.7 h ahead'});
    expect(run(11)).toMatchObject({budget:22.6,gap:-39.4,balance:'39.4 h short'});
    expect(minimumRecovery(p)).toBe(31);
    expect(run(30).gap).toBeLessThan(0);
    expect(run(31).gap).toBe(1.7);
  });
  it('recomputes the floor after an estimate changes',()=>{
    expect(minimumRecovery(plan(86.5,15.8))).toBe(43);
    expect(minimumRecovery(plan(65,10))).toBe(50);
    expect(minimumRecovery(plan(130,10))).toBe(100);
    expect(minimumRecovery(plan(130.1,10))).toBeNull();
    expect(minimumRecovery(plan(1,0))).toBeNull();
    expect(minimumRecovery(plan(.1,10))).toBe(1);
  });
  it('does not rely on display rounding to select a floor',()=>{
    const p=plan(.4,.1);
    expect(minimumRecovery(p)).toBe(31);
    expect(quarterBudget({plan:p,recovery:30}).budget).toBe(.4);
  });
  it('accepts only whole percentages from 1 to 100 in a deep link',()=>{
    for (const s of ['-1','0','101','2.5',null,'','NaN']) expect(recoveryFrom(s)).toBe(50);
    for (const n of [1,11,31,100]) expect(recoveryFrom(String(n))).toBe(n);
  });
});
