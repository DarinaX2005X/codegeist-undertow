// Issue context (jira:issueContext `undertow-issue`): the warning on an issue, in the issue view's right column.
import './bridgeShim';
import '@kit/tokens.css';
import '@kit/components.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { boot } from '../../shared/boot';
import { useHarness } from './client';
import { App } from './Panel';

if (useHarness) {
  // Local dev outside Jira: the bridge is absent, so mount directly. ?theme=dark shows what view.theme.enable() sets in Jira.
  const theme = new URLSearchParams(window.location.search).get('theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.setAttribute('data-color-mode', theme);
  const el = document.getElementById('root')!;
  el.classList.add('ut-root');
  createRoot(el).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
} else {
  boot(<App />);
}
