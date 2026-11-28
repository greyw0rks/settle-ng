'use client';

import { useState, type FormEvent } from 'react';
import { invoiceFields, InvoiceFields } from '../../invoice-fields';
import { LoadingIndicator } from '../../loading-indicator';

export function InvoiceSubmission({ token }: { token: string }) {
  const [trackingPath, setTrackingPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/workspace/intake', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-settleng-intake': token },
        body: JSON.stringify(invoiceFields(event.currentTarget)),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'SettleNG could not save your invoice.');
      setTrackingPath(result.trackingPath);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'SettleNG could not save your invoice.');
    } finally {
      setBusy(false);
    }
  }

  if (trackingPath) return <div className="settings-details">
    <p className="workspace-message" role="status">Invoice received. Save the private link to check its payment status and view your receipt.</p>
    <a className="button primary" href={trackingPath}>Track invoice</a>
  </div>;

  return <div className="settings-details">
    <form onSubmit={submit} aria-busy={busy}>
      <InvoiceFields readOnly={busy} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>Submit invoice</button>
    </form>
    {busy && <LoadingIndicator>Submitting invoice…</LoadingIndicator>}
  </div>;
}
