// Placeholder for the engine's golden test on the bundled sample. The engine builder replaces it with the real
// comparison against src/engine/__fixtures__/sample-golden.json (and the UNDERTOW_BREAK canary).
import { describe, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const golden = path.resolve(__dirname, '../src/engine/__fixtures__/sample-golden.json');

describe('sample map equals golden answers', () => {
  it.todo(fs.existsSync(golden) ? 'compare computeMap(sample) with sample-golden.json' : 'golden file not written yet');
});
