'use client';

import { ArrowRight } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { LoadingIndicator } from '../loading-indicator';

export function AccessRequestForm() {
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [received, setReceived] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    setSending(true);
    try {
      const response = await fetch('/api/access-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) setError(result.error || 'We couldn’t submit your request. Try again shortly.');
      else setReceived(true);
    } catch {
      setError('We couldn’t submit your request. Try again shortly.');
    } finally {
      setSending(false);
    }
  }

  return <form className="site-access-form" onSubmit={submit} aria-busy={sending}>
    <div className="site-access-fields">
      <label>Agency name<input name="agency" autoComplete="organization" maxLength={120} required readOnly={sending} /></label>
      <label>Your name<input name="contact" autoComplete="name" maxLength={100} required readOnly={sending} /></label>
      <label>Work email<input name="email" type="email" autoComplete="email" maxLength={254} required readOnly={sending} /></label>
      <label>Public Celo payer address (optional)<input name="payer" autoComplete="off" autoCapitalize="none" maxLength={42}
        spellCheck={false} placeholder="0x…" readOnly={sending} /></label>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {received && !sending && !error && <p className="site-access-confirmation" role="status">
      Request received. We’ll follow up at your work email. You can send corrected details using the same email.
    </p>}
    {sending && <LoadingIndicator>Sending your request…</LoadingIndicator>}
    <button type="submit" className="site-button site-button-primary" disabled={sending}>
      {received ? 'Send updated details' : 'Send request'}<ArrowRight aria-hidden="true" size={18} />
    </button>
  </form>;
}
