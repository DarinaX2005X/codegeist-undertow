// @forge/bridge throws at import time when the page is not inside Jira. In Vite dev outside Jira the local harness
// answers the API instead, so give the bridge an inert stand-in before anything imports it. Imported first by main.tsx.
// Never active in a production build or inside Jira (the real bridge is there).
const g = globalThis as { __bridge?: { callBridge?: unknown } };
if (import.meta.env.DEV && typeof window !== 'undefined' && window.self === window.top && !g.__bridge?.callBridge) {
  g.__bridge = {
    callBridge: async (name: string) => {
      throw new Error(`The Forge bridge (${name}) exists only inside Jira; the local harness answers the UI API.`);
    },
  };
}
export {};
