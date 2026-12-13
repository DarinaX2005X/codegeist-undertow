// Mounts a Custom UI frontend: kit tokens and components CSS, Jira theme (sets html[data-color-mode]), the `ut-root` class.
import '@kit/tokens.css';
import '@kit/components.css';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';

export function boot(app: ReactNode) {
  // Outside Jira (vite dev) the bridge is absent; the kit's light theme is the default then.
  view.theme.enable().catch(() => undefined);
  const el = document.getElementById('root');
  if (!el) throw new Error('missing #root');
  el.classList.add('ut-root');
  createRoot(el).render(<StrictMode>{app}</StrictMode>);
}
