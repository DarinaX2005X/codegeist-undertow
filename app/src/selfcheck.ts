// Web trigger `selfcheck`: the judge check against the installed app (PLAN > Selfcheck). Answers 404 unless the
// forge variable UNDERTOW_SELFCHECK_KEY is set (development only) and matches the x-undertow-key header.
import { SELFCHECK_HEADER, UI_API_NAMES, ACTION_KEYS, type SelfcheckResult, type SelfcheckStep } from './api/contract';
import { applyMigrations, MIGRATIONS } from './storage/migrations';
import { routes } from './resolvers';
import { actionHandlers } from './actions';
import { diffGolden, sampleGolden } from './engine/__fixtures__/golden';
import golden from './engine/__fixtures__/sample-golden.json';
import { runOp } from './selfcheckOps';

interface WebTriggerRequest {
  headers?: Record<string, string[] | undefined>;
  queryParameters?: Record<string, string[] | undefined>;
}

const reply = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body, null, 2),
});

async function step(name: string, run: () => Promise<string>): Promise<SelfcheckStep> {
  try {
    return { name, pass: true, detail: await run() };
  } catch (e) {
    return { name, pass: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export async function selfcheck(request: WebTriggerRequest) {
  const expected = process.env.UNDERTOW_SELFCHECK_KEY;
  const given = request.headers?.[SELFCHECK_HEADER]?.[0];
  if (!expected || given !== expected) return reply(404, { error: 'not found' });

  const q = Object.fromEntries(Object.entries(request.queryParameters ?? {}).map(([k, v]) => [k, v?.[0]]));
  if (q.op) {
    try {
      return reply(200, await runOp(q.op, q));
    } catch (e) {
      return reply(400, { error: e instanceof Error ? e.message : String(e) });
    }
  }

  const steps: SelfcheckStep[] = [];
  steps.push(
    await step('migrations applied', async () => {
      const now = await applyMigrations();
      return `${MIGRATIONS.length} known, ${now.length} applied in this call`;
    }),
  );
  steps.push(
    await step('ui routes registered', async () => {
      const missing = UI_API_NAMES.filter((n) => typeof routes[n] !== 'function');
      if (missing.length) throw new Error(`missing: ${missing.join(', ')}`);
      return `${UI_API_NAMES.length} routes`;
    }),
  );
  steps.push(
    await step('actions registered', async () => {
      const missing = ACTION_KEYS.filter((k) => typeof actionHandlers[k] !== 'function');
      if (missing.length) throw new Error(`missing: ${missing.join(', ')}`);
      return `${ACTION_KEYS.length} actions`;
    }),
  );
  steps.push(
    await step('bundled sample map equals golden answers', async () => {
      const diffs = diffGolden(golden, sampleGolden());
      if (diffs.length) throw new Error(`${diffs.length} differences: ${diffs.slice(0, 5).join('; ')}`);
      return 'all periods, receipts and cases match';
    }),
  );

  const result: SelfcheckResult = { pass: steps.every((s) => s.pass), steps };
  return reply(result.pass ? 200 : 500, result);
}
