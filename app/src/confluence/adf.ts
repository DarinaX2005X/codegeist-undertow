// Atlassian Document Format builders, shared by the epic and story descriptions (Jira) and the case page (Confluence).
// Plain functions that return JSON nodes; nothing here knows about the case. An empty text node is invalid ADF, so
// every builder drops empty strings instead of emitting them.

export interface AdfMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: AdfMark[];
  text?: string;
}

export interface AdfDoc {
  version: 1;
  type: 'doc';
  content: AdfNode[];
}

export type Inline = AdfNode | string;

const asNode = (i: Inline): AdfNode | undefined => (typeof i === 'string' ? (i ? { type: 'text', text: i } : undefined) : i);

export const text = (t: string, ...marks: AdfMark[]): AdfNode => ({ type: 'text', text: t, ...(marks.length ? { marks } : {}) });
export const strong = (t: string): AdfNode => text(t, { type: 'strong' });
export const em = (t: string): AdfNode => text(t, { type: 'em' });
export const link = (t: string, href: string): AdfNode => text(t, { type: 'link', attrs: { href } });

export function inlines(items: readonly Inline[]): AdfNode[] {
  return items.map(asNode).filter((n): n is AdfNode => n !== undefined);
}

export const p = (...items: Inline[]): AdfNode => {
  const content = inlines(items);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
};

export const h = (level: 1 | 2 | 3, t: string): AdfNode => ({ type: 'heading', attrs: { level }, content: [text(t)] });

export const bullets = (items: readonly (readonly Inline[])[]): AdfNode => ({
  type: 'bulletList',
  content: items.map((it) => ({ type: 'listItem', content: [p(...it)] })),
});

export type PanelType = 'info' | 'note' | 'success' | 'warning' | 'error';
export const panel = (panelType: PanelType, ...blocks: AdfNode[]): AdfNode => ({ type: 'panel', attrs: { panelType }, content: blocks });

export const expand = (title: string, ...blocks: AdfNode[]): AdfNode => ({ type: 'expand', attrs: { title }, content: blocks });

/** A cell holds block nodes; a bare string or inline list becomes one paragraph. */
export type Cell = string | AdfNode | readonly Inline[];

const cellBlocks = (c: Cell): AdfNode[] => {
  if (typeof c === 'string') return [p(c)];
  if (Array.isArray(c)) return [p(...(c as readonly Inline[]))];
  const n = c as AdfNode;
  const block = new Set(['paragraph', 'bulletList', 'orderedList', 'panel']);
  return block.has(n.type) ? [n] : [p(n)];
};

export function table(header: readonly string[], rows: readonly (readonly Cell[])[]): AdfNode {
  return {
    type: 'table',
    attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: [
      { type: 'tableRow', content: header.map((c) => ({ type: 'tableHeader', attrs: {}, content: [p(strong(c))] })) },
      ...rows.map((r) => ({ type: 'tableRow', content: r.map((c) => ({ type: 'tableCell', attrs: {}, content: cellBlocks(c) })) })),
    ],
  };
}

export const doc = (...blocks: AdfNode[]): AdfDoc => ({ version: 1, type: 'doc', content: blocks });

/** The Jira issues macro of Confluence, listing the issues a JQL query finds. */
export function jiraIssuesMacro(jql: string, columns = 'key,summary,status,assignee', localId = 'undertow-issues'): AdfNode {
  return {
    type: 'extension',
    attrs: {
      extensionType: 'com.atlassian.confluence.macro.core',
      extensionKey: 'jira',
      parameters: {
        macroParams: { jqlQuery: { value: jql }, columns: { value: columns }, maximumIssues: { value: '20' } },
        macroMetadata: { schemaVersion: { value: '1' }, title: 'Jira Issues' },
      },
      layout: 'default',
      localId,
    },
  };
}

/** A Custom UI macro of this app: `<appId>/<envId>/static/<moduleKey>`, its configuration in `guestParams`. */
export function forgeMacro(opts: { appId: string; envId: string; moduleKey: string; title: string; config: Record<string, string>; localId: string }): AdfNode {
  const key = `${opts.appId}/${opts.envId}/static/${opts.moduleKey}`;
  return {
    type: 'extension',
    attrs: {
      extensionType: 'com.atlassian.ecosystem',
      extensionKey: key,
      parameters: {
        layout: 'default',
        guestParams: opts.config,
        localId: opts.localId,
        extensionId: `ari:cloud:ecosystem::extension/${key}`,
        extensionTitle: opts.title,
      },
      layout: 'default',
      localId: opts.localId,
    },
  };
}

/** Every `link` mark href and every string in the document, for tests and for finding our own page again. */
export function allText(node: AdfNode | AdfDoc): string {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (typeof n === 'string') return;
    if (Array.isArray(n)) return void n.forEach(walk);
    if (n && typeof n === 'object') {
      for (const v of Object.values(n)) {
        if (typeof v === 'string') out.push(v);
        else walk(v);
      }
    }
  };
  walk(node);
  return out.join('\n');
}
