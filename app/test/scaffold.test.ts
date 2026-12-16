// The manifest, the contract and the code must agree: every action and UI route the contract names is registered,
// every manifest handler is exported, and the shared Forge SQL schema keeps `dataset` in every key.
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

vi.mock('@forge/resolver', () => ({
  default: class {
    names: string[] = [];
    define(name: string) {
      this.names.push(name);
      return this;
    }
    getDefinitions() {
      return { names: this.names };
    }
  },
}));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] } }));
vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));

import { ACTION_KEYS, UI_API_NAMES } from '../src/api/contract';
import * as entry from '../src/index';
import { routes } from '../src/resolvers';
import { MIGRATIONS } from '../src/storage/migrations';

type Manifest = {
  modules: Record<string, { key: string; function?: string; handler?: string; tools?: string[]; actions?: string[]; resource?: string }[]>;
  resources: { key: string; path: string }[];
};
const manifest = yaml.load(fs.readFileSync(path.resolve(__dirname, '../manifest.yml'), 'utf8')) as Manifest;
const mod = (name: string) => manifest.modules[name] ?? [];

describe('manifest and contract agree', () => {
  it('declares exactly the contract actions, and the agent and MCP expose all of them', () => {
    expect(mod('action').map((a) => a.key).sort()).toEqual([...ACTION_KEYS].sort());
    expect([...(mod('rovo:mcp')[0]?.tools ?? [])].sort()).toEqual([...ACTION_KEYS].sort());
    expect([...(mod('rovo:agent')[0]?.actions ?? [])].sort()).toEqual([...ACTION_KEYS].sort());
  });

  it('exports every function handler the manifest names', () => {
    for (const fn of mod('function')) {
      const exportName = fn.handler!.replace(/^index\./, '');
      expect(entry, `handler ${fn.handler}`).toHaveProperty(exportName);
    }
  });

  it('points every module function at a declared function', () => {
    const fnKeys = new Set(mod('function').map((f) => f.key));
    for (const [name, list] of Object.entries(manifest.modules)) {
      if (name === 'function') continue;
      for (const m of list) if (m.function) expect(fnKeys.has(m.function), `${name}.${m.key} -> ${m.function}`).toBe(true);
    }
  });

  it('routes every UI API name', () => {
    for (const n of UI_API_NAMES) expect(typeof routes[n]).toBe('function');
    expect(Object.keys(routes).sort()).toEqual([...UI_API_NAMES].sort());
  });

  it('serves every Custom UI resource from a static/<name>/dist folder', () => {
    for (const r of manifest.resources.filter((r) => r.key !== 'agent-prompt')) expect(r.path).toMatch(/^static\/[a-z]+\/dist$/);
  });
});

describe('Forge SQL schema', () => {
  it('keeps dataset first in every primary key and never uses AUTO_INCREMENT', () => {
    for (const [name, sql] of MIGRATIONS) {
      expect(sql, name).toMatch(/PRIMARY KEY \(dataset,/);
      expect(sql, name).not.toMatch(/AUTO_INCREMENT/i);
    }
  });
});

describe('installation diagnostic', () => {
  it('allows only fixed responses and carries app metadata for Rovo', () => {
    const parsed = yaml.load(fs.readFileSync(path.resolve(__dirname, '../manifest.yml'), 'utf8')) as {
      modules: { webtrigger: { response: { type: string; outputs: { key: string }[] } }[] };
      app: { rovo: { tag: string } };
    };
    expect(parsed.app.rovo.tag).toBe('undertow');
    for (const {response} of parsed.modules.webtrigger) {
      expect(response.type).toBe('static');
      expect(response.outputs.map(o => o.key).sort()).toEqual(['denied', 'failed', 'verified']);
    }
  });
  it('never reads maps, starts syncs or serves jobs, even with a valid diagnostic key', async () => {
    vi.stubEnv('UNDERTOW_SELFCHECK_KEY', 'unit-test');
    try {
      expect(await entry.selfcheck({})).toEqual({ outputKey: 'denied' });
      for (const op of ['map', 'job', 'sync']) {
        const result = await entry.selfcheck({
          headers: { 'x-undertow-key': ['unit-test'] },
          queryParameters: { op: [op] },
        });
        expect(result).toEqual({ outputKey: 'denied' });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
