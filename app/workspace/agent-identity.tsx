'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Address } from 'viem';
import type { agentSettings, checkRegistration } from '../../lib/agent-registration';
import { connectWallet, sendWalletTransaction, type WalletRequest } from '../browser-wallet';
import { LoadingIndicator } from '../loading-indicator';

type Settings = Awaited<ReturnType<typeof agentSettings>>;
type Registration = Awaited<ReturnType<typeof checkRegistration>>;
const label: Record<Registration['status'], string> = {
  unregistered: 'Awaiting registration',
  pending: 'Confirming on Celo',
  registered: 'Registered on Celo',
  review: 'Needs review',
  reverted: 'Transaction reverted',
};

export function AgentIdentity({ payer, api }: { payer: Address; api: <T>(action: string, body?: object) => Promise<T> }) {
  const [settings, setSettings] = useState<Settings>();
  const [fee, setFee] = useState<string>();
  const [busy, setBusy] = useState('Checking Celo wallet…');
  const [error, setError] = useState('');
  const operating = useRef(false);

  useEffect(() => {
    let active = true;
    api<Settings>('agent').then((result) => { if (active) setSettings(result); })
      .catch(() => { if (active) setError('Celo wallet details are temporarily unavailable.'); })
      .finally(() => { if (active) setBusy(''); });
    return () => { active = false; };
  }, [api, payer]);

  useEffect(() => {
    if (settings?.status !== 'pending') return;
    let active = true;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking || operating.current || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const updated = await api<Registration>('agent-check', {});
        if (active) setSettings((current) => current && { ...current, ...updated });
      } catch {
        // The transaction can be checked again without sending another one.
      } finally {
        checking = false;
      }
    }, 5_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [api, settings?.status]);

  async function perform(message: string, operation: () => Promise<void>) {
    if (busy || operating.current) return;
    operating.current = true;
    setError('');
    setBusy(message);
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'SettleNG could not check the registration.');
    } finally {
      operating.current = false;
      setBusy('');
    }
  }

  async function refresh() {
    setSettings(await api<Settings>('agent'));
  }

  function sign() {
    void perform('Waiting for your wallet…', async () => {
      const wallet = await connectWallet(payer);
      const staged = await api<WalletRequest>('agent-reserve', {});
      setFee(undefined);
      try {
        const hash = await sendWalletTransaction(wallet, staged, () => api('agent-reject', { reservation: staged.reservation }));
        await api('agent-hash', { reservation: staged.reservation, hash });
      } finally {
        await refresh().catch(() => undefined);
      }
    });
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hash = String(new FormData(event.currentTarget).get('hash')).trim();
    void perform('Checking Celo confirmations…', async () => {
      const updated = await api<Registration>('agent-check', hash ? { hash } : {});
      setSettings((current) => current && { ...current, ...updated });
    });
  }

  return <section className="settings-details">
    <h2>Agent registration</h2>
    {busy && <LoadingIndicator>{busy}</LoadingIndicator>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {settings && <>
      <dl className="details">
        <div><dt>Wallet balance</dt><dd>{settings.usdt} USD₮</dd></div>
        <div><dt>Gas balance</dt><dd>{settings.celo} CELO</dd></div>
        <div><dt>Loops attribution tag</dt><dd><code>{settings.code}</code></dd></div>
        <div><dt>ERC-8004 identity</dt><dd role="status">{label[settings.status]}{settings.agentId !== null && ` · #${settings.agentId}`}</dd></div>
        {fee && <div><dt>Estimated registration fee</dt><dd>{fee} CELO</dd></div>}
      </dl>
      {settings.usdt === '0' && <p className="dialog-note">Registration uses CELO for gas. Add Celo USD₮ when you’re ready to pay an invoice.</p>}
      <div className="dialog-actions">
        <a className="explorer-link" href={settings.metadata} target="_blank" rel="noreferrer">View agent metadata</a>
        {settings.hash && <a className="explorer-link" href={`https://celoscan.io/tx/${settings.hash}`} target="_blank" rel="noreferrer">View registration transaction</a>}
      </div>
      {settings.status === 'review' && <p className="dialog-note">Check the payer wallet for the registration hash and verify it below.</p>}
      {(settings.status === 'unregistered' || settings.status === 'reverted') && (
        fee ? <button className="button primary" onClick={sign} disabled={Boolean(busy)}>Sign registration</button>
          : <button className="button primary" disabled={Boolean(busy)} onClick={() => void perform('Simulating registration…', async () => {
            const review = await api<{ fee: string }>('agent-plan', {});
            setFee(review.fee);
          })}>Review registration</button>
      )}
      {settings.status !== 'registered' && <form className="registration-check" onSubmit={verify}>
        <label>Registration transaction hash{settings.status === 'pending' ? ' (optional)' : ''}
          <input name="hash" placeholder="0x…" maxLength={66} required={settings.status !== 'pending'} readOnly={Boolean(busy)} />
        </label>
        <button className="button outline" disabled={Boolean(busy)}>Check on Celo</button>
      </form>}
    </>}
    <button className="quiet-action" disabled={Boolean(busy)} onClick={() => void perform('Checking Celo wallet…', refresh)}>Refresh balances</button>
  </section>;
}
