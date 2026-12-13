// Global page (jira:globalPage `undertow`). Scaffold frame: kit tokens on screen and a live round trip to the resolver.
// The map, area, cases and settings screens replace this file's App.
import { useEffect, useState } from 'react';
import { Logo, Notice } from '@kit';
import type { ApiResponse, Overview } from '@contract';
import { boot } from '../../shared/boot';
import { call } from '../../shared/api';

function App() {
  const [res, setRes] = useState<ApiResponse<Overview> | null>(null);
  useEffect(() => {
    call('getOverview').then(setRes);
  }, []);
  return (
    <main style={{ padding: 'var(--space-6, 24px)', display: 'grid', gap: 'var(--space-4, 16px)', maxWidth: 720 }}>
      <Logo height={28} />
      <Notice title="Undertow scaffold" tone="info">
        {res === null ? 'Asking the backend…' : res.ok ? 'Backend answered.' : `Backend answered: ${res.error.code}. ${res.error.message}`}
      </Notice>
    </main>
  );
}

boot(<App />);
