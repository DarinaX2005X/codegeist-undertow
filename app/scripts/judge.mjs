// The judge check against the installed development app: calls the selfcheck web trigger and prints PASS/FAIL per step.
// Env (app/.env.local, untracked): UNDERTOW_SELFCHECK_URL, UNDERTOW_SELFCHECK_KEY. `--live` also builds and removes a real case.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(appDir, '.env.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const url = process.env.UNDERTOW_SELFCHECK_URL;
const key = process.env.UNDERTOW_SELFCHECK_KEY;
if (!url || !key) {
  console.error('Set UNDERTOW_SELFCHECK_URL and UNDERTOW_SELFCHECK_KEY (app/.env.local). See PLAN > Commands.');
  process.exit(2);
}
const live = process.argv.includes('--live') ? '1' : '0';
const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}live=${live}`, {
  method: 'POST',
  headers: { 'x-undertow-key': key },
  signal: AbortSignal.timeout(320_000),
});
const text = await res.text();
let body;
try {
  body = JSON.parse(text);
} catch {
  console.error(`selfcheck answered ${res.status}: ${text.slice(0, 500)}`);
  process.exit(1);
}
for (const s of body.steps ?? []) console.log(`${s.pass ? 'PASS' : 'FAIL'}  ${s.name}  ${s.detail}`);
console.log(body.pass ? '\nJUDGE CHECK PASSED' : '\nJUDGE CHECK FAILED');
process.exit(body.pass ? 0 : 1);
