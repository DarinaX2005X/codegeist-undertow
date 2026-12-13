// Global page (jira:globalPage `undertow`): the shell with its routes. Screens live in map/, area/ and the folders
// that plug into shell/routes.tsx (cases/, settings/, start/).
import './api/bridgeShim';
import '@kit/tokens.css';
import '@kit/components.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { boot } from '../../shared/boot';
import { useHarness } from './api/client';
import { App } from './shell/Shell';

if (useHarness) {
  // Local dev outside Jira: the Forge bridge is absent (view.theme.enable() throws), so mount directly.
  // ?theme=dark shows the dark theme Jira would set through view.theme.enable().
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
