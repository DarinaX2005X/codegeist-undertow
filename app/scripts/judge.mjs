// The judge check against the installed development app: calls the selfcheck web trigger and prints its static PASS/FAIL result.
// Env (app/.env.local, untracked): UNDERTOW_SELFCHECK_URL, UNDERTOW_SELFCHECK_KEY.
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
  console.error('Set UNDERTOW_SELFCHECK_URL and UNDERTOW_SELFCHECK_KEY (app/.env.local). See README.md.');
  process.exit(2);
}
const res = await fetch(url, {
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
if (!res.ok || body.pass !== true) {
  console.error(`JUDGE CHECK FAILED (HTTP ${res.status}). Check the installation key and Forge logs.`);
  process.exit(1);
}
console.log('JUDGE CHECK PASSED (migrations, UI routes, actions and sample reference cases)');
