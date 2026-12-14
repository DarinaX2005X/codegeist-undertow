import { describe, expect, it, vi } from 'vitest';

const asAppCalled = vi.fn();
vi.mock('@forge/api', () => ({
  asApp: () => {
    asAppCalled();
    return { requestConfluence: async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => '{}' }) };
  },
  asUser: () => ({
    requestConfluence: async () => {
      throw new Error('impersonation is not allowed for this scope');
    },
  }),
  assumeTrustedRoute: (p: string) => p,
}));

import { confluenceAsAccount } from '../src/confluence/client';

describe('Confluence is written as the person, never as the app', () => {
  it('when impersonation fails the call fails; the app is not used in its place', async () => {
    const c = confluenceAsAccount('acc-1');
    await expect(c.request('POST', '/wiki/api/v2/pages', { spaceId: '1' })).rejects.toThrow(/impersonation/);
    expect(asAppCalled).not.toHaveBeenCalled();
  });
});
