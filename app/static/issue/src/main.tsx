// Issue context (jira:issueContext `undertow-issue`). Scaffold frame; the warning, area figures and similar bugs replace App.
import { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import { Mark } from '@kit';
import type { ApiResponse, IssueContextView } from '@contract';
import { boot } from '../../shared/boot';
import { call } from '../../shared/api';

function App() {
  const [res, setRes] = useState<ApiResponse<IssueContextView> | null>(null);
  useEffect(() => {
    view
      .getContext()
      .then((ctx) => {
        const issueKey = (ctx.extension as { issue?: { key?: string } }).issue?.key ?? '';
        return call('getIssueContext', { issueKey });
      })
      .then(setRes)
      .catch(() => setRes({ ok: false, error: { code: 'INTERNAL', message: 'No Jira context', retryable: false } }));
  }, []);
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8 }}>
      <Mark size={20} />
      <span>{res === null ? 'Undertow…' : res.ok ? 'Undertow is ready.' : `Undertow: ${res.error.code}`}</span>
    </div>
  );
}

boot(<App />);
