// Validates app/manifest.yml with the Forge CLI's own @forge/manifest validator; works without `forge login`.
// --with-rovo-metadata: validates a temporary copy with app.rovo added, to see whether the CLI accepts it yet.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const globalRoot = execFileSync(npmCmd, ['root', '-g'], { shell: process.platform === 'win32' }).toString().trim();
const require = createRequire(import.meta.url);
let forgeManifest;
try {
  forgeManifest = require(path.join(globalRoot, '@forge/cli/node_modules/@forge/manifest'));
} catch {
  console.error('Forge CLI not found globally (npm install -g @forge/cli).');
  process.exit(2);
}

let target = path.join(appDir, 'manifest.yml');
if (process.argv.includes('--with-rovo-metadata')) {
  const text = fs.readFileSync(target, 'utf8').replace(
    /\napp:\n/,
    '\napp:\n  rovo:\n    tag: undertow\n    description: Hours lost to technical debt per area, traced to Jira issues.\n    keywords:\n      - tech debt\n',
  );
  target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'undertow-manifest-')), 'manifest.yml');
  fs.writeFileSync(target, text);
}

const r = await forgeManifest.validate(false, target);
const errors = (r.errors || []).map((e) => e.message);
if (r.success) console.log(`manifest valid (${path.relative(appDir, target) || target})`);
else console.error(`manifest invalid:\n- ${errors.join('\n- ')}`);
process.exit(r.success ? 0 : 1);
