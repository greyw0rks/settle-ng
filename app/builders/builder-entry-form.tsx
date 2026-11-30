'use client';

import { ArrowRight, CircleCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoadingIndicator } from '../loading-indicator';

type Receipt = { id: string; receivedAt: string };
const fallback = 'We couldn’t save your entry. Try again shortly.';

export function BuilderEntryForm() {
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [closed, setClosed] = useState(false);
  const outcome = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (receipt || closed) outcome.current?.focus();
  }, [receipt, closed]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    setSending(true);
    try {
      const response = await fetch('/api/builder-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await response.json();
      if (result.closed === true) setClosed(true);
      else if (response.ok && typeof result.id === 'string' && typeof result.receivedAt === 'string') setReceipt(result);
      else setError(typeof result.error === 'string' ? result.error : fallback);
    } catch {
      setError(fallback);
    } finally {
      setSending(false);
    }
  }

  if (closed) return <p ref={outcome} tabIndex={-1} role="status">Entries are closed. We’ve selected the first qualifying submission.</p>;
  if (receipt) return <div className="builder-receipt">
    <CircleCheck aria-hidden="true" size={24} />
    <div>
      <p ref={outcome} tabIndex={-1} role="status"><strong>Entry #{receipt.id} received.</strong></p>
      <p><time dateTime={receipt.receivedAt}>{new Intl.DateTimeFormat('en', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
      }).format(new Date(receipt.receivedAt))} UTC</time></p>
    </div>
  </div>;

  return <form className="builder-form" onSubmit={submit} aria-busy={sending}>
    <label>Your X handle
      <input name="handle" placeholder="@yourname" pattern="@?[A-Za-z0-9_]{1,15}" maxLength={16}
        autoComplete="username" autoCapitalize="none" spellCheck={false} required readOnly={sending} />
    </label>
    <label>Public prototype URL
      <input name="url" type="url" placeholder="https://…" maxLength={2048}
        autoComplete="url" autoCapitalize="none" spellCheck={false} required readOnly={sending} />
    </label>
    <label htmlFor="builder-notes">How you used the skills</label>
    <p className="builder-field-hint" id="builder-notes-hint">Give one example per skill, or link to a build note that covers all five.</p>
    <textarea id="builder-notes" name="notes" rows={5} maxLength={2000} required readOnly={sending} aria-describedby="builder-notes-hint" />
    {error && <p className="form-error" role="alert">{error}</p>}
    {sending && <LoadingIndicator>Saving your entry…</LoadingIndicator>}
    <button className="site-button site-button-primary" type="submit" disabled={sending}>
      Submit prototype<ArrowRight aria-hidden="true" size={18} />
    </button>
  </form>;
}
