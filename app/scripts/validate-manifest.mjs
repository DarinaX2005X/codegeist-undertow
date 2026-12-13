// Validates app/manifest.yml with the Forge CLI's own @forge/manifest validator; works without `forge login`.
// The bundled schema (@forge/manifest 13.10.0) does not know `app.rovo` yet, while `forge lint` and deploy accept it
// (checked on CLI 16.1.0), so the app.rovo block is checked here by hand and removed from the copy the schema sees.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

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

const source = path.join(appDir, 'manifest.yml');
const doc = yaml.load(fs.readFileSync(source, 'utf8'));
const problems = [];

const rovo = doc?.app?.rovo;
const needsRovo = Boolean(doc?.modules?.['rovo:mcp'] || doc?.modules?.['rovo:skill']);
if (needsRovo && !rovo) problems.push('app.rovo is required with rovo:mcp (enforced from 5 Jan 2027)');
if (rovo) {
  if (typeof rovo.tag !== 'string' || !rovo.tag || rovo.tag.length > 8) problems.push('app.rovo.tag: 1-8 characters');
  if (typeof rovo.description !== 'string' || !rovo.description || rovo.description.length > 100) problems.push('app.rovo.description: 1-100 characters');
  if (!Array.isArray(rovo.keywords) || !rovo.keywords.length || rovo.keywords.join('').length > 50) problems.push('app.rovo.keywords: a list, combined length at most 50');
  delete doc.app.rovo;
}

// The validator resolves src/ and resources next to the manifest, so the stripped copy sits in app/ for a moment.
const target = path.join(appDir, '.manifest-validate.yml');
fs.writeFileSync(target, yaml.dump(doc, { lineWidth: -1 }));
let r;
try {
  r = await forgeManifest.validate(false, target);
} finally {
  fs.rmSync(target, { force: true });
}
problems.push(...(r.errors || []).map((e) => e.message));
if (!problems.length) console.log(`manifest valid${rovo ? ' (app.rovo checked separately)' : ''}`);
else console.error(`manifest invalid:\n- ${problems.join('\n- ')}`);
process.exit(problems.length ? 1 : 0);
