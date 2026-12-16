import { useState } from 'react';
import { rovo } from '@forge/bridge';
import { Button, Notice } from '@kit';
import { openUndertow, whyQuestion } from '../../../../src/agent/questions';
import { api, inJira } from '../api/client';
import { useCall } from '../api/useCall';
import { PATHS, useShell } from '../shell/context';

export function RovoQuestion({ name }: { name: string }) {
  const s = useShell();
  const [failed, setFailed] = useState(false);
  if (!inJira) return null;
  const question = whyQuestion(name, s.period, s.periods.find(p => p.id === s.period)?.label);
  return <>
    <Button variant="secondary" onClick={async () => {
      try { await rovo.open({ type: 'forge', ...openUndertow(question) }); }
      catch { setFailed(true); }
    }}>Ask Undertow in Rovo</Button>
    {failed && <p className="ut-small" role="alert">Could not open Rovo. If it’s enabled, ask the Undertow agent “{question}”</p>}
  </>;
}

export function Draft({token, areaId, onSaved}: {token: string; areaId: string; onSaved: () => void}) {
  const s = useShell();
  const note = useCall('getNoteDraft', {token});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const close = () => s.navigate(PATHS.area(areaId), {replace: true});
  if (note.status === 'loading') return <p className="ut-body" role="status">Opening your draft…</p>;
  if (note.status === 'error' || note.data.areaId !== areaId || note.data.dataset !== s.dataset)
    return <Notice title="This draft is unavailable" tone="problem" action={<Button variant="quiet" onClick={close}>Dismiss</Button>}>
      {note.error?.message ?? 'Open the original link from your assistant.'}
    </Notice>;
  const draft = note.data;
  async function save(){
    if (busy || done) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('saveDebtNote',{token});
      if (!result.ok) setError(result.error.message);
      else { setDone(true); onSaved(); }
    } catch {setError('The save could not be confirmed. Retry to check.');}
    finally {setBusy(false);}
  }
  return <section className="ut-sheet ut-note-draft" aria-label="Review note">
    <h2 className="ut-heading">{done ? 'Note saved' : 'Save this note in Undertow?'}</h2>
    <p className="ut-body">{draft.hours} h {draft.issueKey && 'on ' + draft.issueKey}</p>
    <p className="ut-body">{draft.note}</p>
    {error && <p role="alert">{error}</p>}
    {!done && <Button variant="primary" onClick={save} pending={busy ? 'Saving note' : undefined}>Save note</Button>}
    <Button variant="quiet" onClick={close}>{done ? 'Done' : 'Dismiss'}</Button>
  </section>;
}
