// Routing inside the global page. In Jira: view.createHistory(), so deep links like
// .../apps/<appId>/<envId>/area/payments?period=last-90d open an area and the browser's back button works.
// Outside Jira (Vite dev): the same interface over the address hash (#/area/payments?period=last-90d),
// leaving the real query (?state=…, ?theme=…) for the dev harness.
import { view } from '@forge/bridge';
import { inJira } from '../api/client';

export interface Loc {
  pathname: string;
  search: string;
}

export interface Hist {
  location: Loc;
  push(to: string): void;
  replace(to: string): void;
  listen(cb: (loc: Loc) => void): () => void;
}

function split(to: string): Loc {
  const i = to.indexOf('?');
  return i < 0 ? { pathname: to || '/', search: '' } : { pathname: to.slice(0, i) || '/', search: to.slice(i) };
}

function hashHistory(): Hist {
  const read = () => split(window.location.hash.replace(/^#/, '') || '/');
  const subs = new Set<(l: Loc) => void>();
  window.addEventListener('hashchange', () => subs.forEach((cb) => cb(read())));
  return {
    get location() {
      return read();
    },
    push(to) {
      window.location.hash = to;
    },
    replace(to) {
      const url = `${window.location.pathname}${window.location.search}#${to}`;
      window.history.replaceState(null, '', url);
      subs.forEach((cb) => cb(read()));
    },
    listen(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

interface ForgeHistory {
  location: { pathname: string; search?: string };
  push(path: string): void;
  replace(path: string): void;
  listen(cb: (location: { pathname: string; search?: string }) => void): () => void;
}

export async function createHistory(): Promise<Hist> {
  if (!inJira) return hashHistory();
  const h = (await view.createHistory()) as unknown as ForgeHistory;
  const norm = (l: { pathname: string; search?: string }): Loc => ({ pathname: l.pathname || '/', search: l.search ?? '' });
  return {
    get location() {
      return norm(h.location);
    },
    push: (to) => h.push(to),
    replace: (to) => h.replace(to),
    listen: (cb) => h.listen((l) => cb(norm(l))),
  };
}
