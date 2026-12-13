// Confluence macro `undertow-case`: live case status inside the case page. Scaffold frame; the case block replaces App.
import { Logo, Notice } from '@kit';
import { boot } from '../../shared/boot';

function App() {
  return (
    <div style={{ display: 'grid', gap: 12, padding: 12 }}>
      <Logo height={20} />
      <Notice title="Undertow case" tone="info">The live status of this rework case appears here.</Notice>
    </div>
  );
}

boot(<App />);
