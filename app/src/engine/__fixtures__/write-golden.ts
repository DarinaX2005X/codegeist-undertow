// `npm run sample:golden`: the only way sample-golden.json changes. Run it after a deliberate change to the engine or
// the sample, read the diff, and commit both together.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sampleGolden } from './golden';

if (process.env.UNDERTOW_BREAK) {
  console.error('UNDERTOW_BREAK is set: refusing to write golden answers from a deliberately broken engine.');
  process.exit(1);
}
const target = fileURLToPath(new URL('./sample-golden.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(sampleGolden(), null, 2)}\n`);
console.log(`wrote ${target}`);
