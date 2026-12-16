// Confluence macro `undertow-case`: the live verdict of a rework case inside the case page.
import './bridgeShim';
import '@kit/tokens.css';
import '@kit/components.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { boot } from '../../shared/boot';
import { useHarness } from './client';
import { App } from './Macro';

if (useHarness) {
  // Local dev outside Confluence: the bridge is absent, so mount directly. ?theme=dark shows what view.theme.enable() sets.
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
