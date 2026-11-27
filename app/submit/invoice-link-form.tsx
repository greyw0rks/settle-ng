'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { LoadingIndicator } from '../loading-indicator';

export function InvoiceLinkForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [opening, startOpening] = useTransition();

  function openInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = String(form.get('link')).trim();
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      setError('Paste the full invoice link from your agency.');
      return;
    }
    if (url.origin !== window.location.origin || !/^\/submit\/[0-9a-f]{64}\/?$/.test(url.pathname)) {
      setError('Enter an invoice link from this SettleNG website.');
      return;
    }
    setError('');
    startOpening(() => router.push(url.pathname));
  }

  return <div className="site-link-form">
    <form onSubmit={openInvoice} aria-busy={opening}>
      <label htmlFor="invoice-link">Invoice link</label>
      <input id="invoice-link" name="link" type="text" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
        placeholder="https://…/submit/…" maxLength={512} required readOnly={opening}
        aria-invalid={Boolean(error)} aria-describedby={error ? 'link-error' : undefined} />
      {error && <p className="form-error" role="alert" id="link-error">{error}</p>}
      <button type="submit" className="site-button site-button-primary" disabled={opening}>Continue<ArrowRight aria-hidden="true" size={18} /></button>
    </form>
    {opening && <LoadingIndicator>Opening invoice form…</LoadingIndicator>}
  </div>;
}
