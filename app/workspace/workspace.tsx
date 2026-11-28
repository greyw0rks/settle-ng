'use client';

import {
  ArrowRight, ArrowRightLeft, ChevronRight, CircleCheck, Clock, CreditCard, ExternalLink,
  FileText, Layers, LogOut, Plus, Shield, SlidersHorizontal, Wallet, X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toHex, type Address, type Hex } from 'viem';
import { approvalData } from '../../lib/approval';
import { formatAmount, parseAmount } from '../../lib/amount';
import { textileProofData } from '../../lib/textile-proof';
import { connectWallet, signWalletData, walletErrorCode } from '../browser-wallet';
import { invoiceFields, InvoiceFields } from '../invoice-fields';
import { LoadingIndicator, LoadingSummary } from '../loading-indicator';

type Invoice = {
  id: string; reference: string; description: string; recipient: Address; amount: string;
  due_date: string | null; created_at: string; version: number;
};
type Execution = 'wallet' | 'worker';
type WalletStep = 'reset' | 'approve' | 'swap' | 'payout';
type WalletPlan = { step: WalletStep; quoteId: string | null; fee: string };
type WalletRequest = {
  reservation: string; sendBefore: number | null;
  request: { from: Address; to: Address; data: Hex; value: Hex; nonce: Hex; chainId: Hex };
};
type Payment = {
  status: 'queued' | 'quoted' | 'swapped' | 'paused' | 'paid' | 'review';
  execution: Execution; walletPending: boolean;
  cap: string; approvedAt: string; expiresAt: string; issue: string | null;
  pendingStep: string | null; pendingHash: Hex | null; swapHash: Hex | null; payoutHash: Hex | null;
  paidAt: string | null; spent: string | null; quoteCost: string | null; quoteExpiresAt: string | null;
  receiptToken: string | null;
};
type Detail = { invoice: Invoice; payment: Payment | null };
type Listing = { invoices: Invoice[]; payer: Address; approver: Address; workspaceId: Hex; intakeUrl: string; execution: Execution };
type View = 'Payments' | 'Invoices' | 'Agent settings';
type Panel = 'access' | 'invoice' | 'edit' | 'intake' | 'preview' | 'quote' | 'budget' | 'settle' | 'reconcile' | 'receipt';
type Operation = 'access' | 'invoices' | 'create' | 'price' | 'firm' | 'approval' | 'plan' | 'sign' | 'reconcile' | 'retry' | 'logout' | 'copy';

const nav = [
  { label: 'Payments', icon: CreditCard }, { label: 'Invoices', icon: FileText },
  { label: 'Agent settings', icon: SlidersHorizontal },
] as const;
const titles = {
  access: 'Unlock SettleNG', invoice: 'New invoice', intake: 'Share invoice link', preview: 'Textile price',
  quote: 'Textile quote', budget: 'Approve payment', receipt: 'Payment receipt', edit: 'Edit invoice',
  settle: 'Review transaction', reconcile: 'Check Celo transaction',
};
const loadingMessages: Record<Operation, string> = {
  access: 'Unlocking workspace…',
  invoices: 'Refreshing invoices…',
  create: 'Saving invoice…',
  price: 'Checking Textile price…',
  firm: 'Requesting an exact-output quote…',
  approval: 'Waiting for approval…',
  plan: 'Simulating the next Celo transaction…',
  sign: 'Waiting for your wallet…',
  reconcile: 'Checking Celo confirmations…',
  retry: 'Retrying payment…',
  logout: 'Locking workspace…',
  copy: 'Copying link…',
};
const stepLabels: Record<WalletStep, string> = {
  reset: 'Reset Textile allowance', approve: 'Approve Textile allowance', swap: 'Convert to cNGN', payout: 'Send contractor payout',
};

class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api<T>(action: string, body?: object): Promise<T> {
  const response = await fetch(`/api/workspace/${action}`, {
    cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new RequestError(data.error ?? 'SettleNG could not complete the request.', response.status);
  return data as T;
}

function dateTime(value: string, seconds = false) {
  return new Intl.DateTimeFormat('en-NG', {
    dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short', timeZone: 'Africa/Lagos',
  }).format(new Date(value)) + ' WAT';
}

function Step({ number, icon, color = 'gray', title, className = '', children }: {
  number: string; icon: ReactNode; color?: string; title: string; className?: string; children: ReactNode;
}) {
  return <section className={`step ${className}`} aria-labelledby={`step-${number}`}>
    <div className="step-top"><span className="step-number" aria-hidden="true">{number}</span>
      <span className={`step-icon ${color}`} aria-hidden="true">{icon}</span></div>
    <h2 id={`step-${number}`}>{title}</h2>{children}
  </section>;
}

function Status({ children, waiting = false }: { children: ReactNode; waiting?: boolean }) {
  return <span className={`status ${waiting ? 'waiting' : 'complete'}`}>
    {waiting ? <Clock aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}{children}
  </span>;
}

function Connector({ variant }: { variant: 'first' | 'second' | 'third' }) {
  return <span className={`flow-connector ${variant}`} aria-hidden="true">
    <span className="flow-dot start" /><span className="flow-bend upper" />
    <span className="flow-bend lower" /><span className="flow-dot end" />
  </span>;
}

function ExplorerLink({ hash, children }: { hash: Hex; children: ReactNode }) {
  return <a className="explorer-link" href={`https://celoscan.io/tx/${hash}`} target="_blank" rel="noreferrer">
    {children}<ExternalLink size={14} aria-hidden="true" />
  </a>;
}

export function Workspace() {
  const [listing, setListing] = useState<Listing>();
  const [detail, setDetail] = useState<Detail>();
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<View>('Payments');
  const [panel, setPanel] = useState<Panel>();
  const [preview, setPreview] = useState<string>();
  const [walletPlan, setWalletPlan] = useState<WalletPlan>();
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [initial, setInitial] = useState(true);
  const [operation, setOperation] = useState<Operation>();
  const [intakeCopied, setIntakeCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const operating = useRef(false);
  const selection = useRef('');
  const busy = Boolean(operation);
  const loadingMessage = operation && loadingMessages[operation];

  const load = useCallback(async () => {
    const next = await api<Listing>('invoices');
    setListing(next);
    setSelected((id) => next.invoices.some((item) => item.id === id) ? id : next.invoices[0]?.id ?? '');
  }, []);

  useEffect(() => {
    load().catch((cause: unknown) => {
      if (!(cause instanceof RequestError) || cause.status !== 401) setOffline(true);
    }).finally(() => setInitial(false));
  }, [load]);

  const unlocked = Boolean(listing);
  useEffect(() => {
    if (!selected || !unlocked) return;
    let active = true;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        let current = await api<Detail>(`invoice?id=${encodeURIComponent(selected)}`);
        if (current.payment?.walletPending && !operating.current && document.visibilityState === 'visible') {
          const updated = await api<Detail>('wallet-reconcile', { id: selected }).catch((cause: unknown) => {
            if (cause instanceof RequestError && cause.status === 401) throw cause;
          });
          if (updated) current = updated;
        }
        if (active) { setDetail(current); setOffline(false); }
      } catch (cause) {
        if (!active) return;
        if (cause instanceof RequestError && cause.status === 401) {
          setListing(undefined);
          setDetail(undefined);
          setError('Your workspace session expired. Unlock it to continue.');
          setPanel('access');
        } else setOffline(true);
      } finally {
        checking = false;
      }
    }
    void check();
    const interval = window.setInterval(check, 4_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [selected, unlocked]);

  useEffect(() => { selection.current = selected; }, [selected]);
  useEffect(() => {
    const element = dialog.current;
    if (panel && element && !element.open) element.showModal();
    if (!panel && element?.open) element.close();
  }, [panel]);

  const detailReady = detail?.invoice.id === selected;
  const invoice = detailReady ? detail.invoice : listing?.invoices.find((item) => item.id === selected);
  const payment = detailReady ? detail.payment : null;
  const paid = payment?.status === 'paid';
  const amount = invoice ? `${formatAmount(invoice.amount)} cNGN` : '';
  const firmCost = payment?.status === 'quoted' && payment.quoteExpiresAt && Date.parse(payment.quoteExpiresAt) > Date.now() + 8_000
    ? payment.quoteCost : null;
  const conversionCost = payment?.swapHash ? payment.spent : firmCost;
  const browserPayment = payment?.execution === 'wallet';
  const approvalExpired = Boolean(payment && Date.parse(payment.expiresAt) <= Date.now() && !payment.swapHash && !payment.pendingStep);
  const canRevise = detailReady && (!payment || !payment.swapHash && !payment.pendingStep && payment.status !== 'review');
  const editable = canRevise && (!payment || payment.status === 'paused' || browserPayment && approvalExpired);
  const canQuote = browserPayment && !payment.pendingStep && !approvalExpired &&
    (payment.status === 'queued' || payment.status === 'quoted') && !payment.swapHash;

  async function refreshInvoice(id: string) {
    const current = await api<Detail>(`invoice?id=${id}`);
    if (selection.current === id) setDetail(current);
  }

  function open(next: Panel) {
    setError('');
    if (next === 'intake') setIntakeCopied(false);
    setPanel(next);
  }

  function navigate(next: View) {
    setView(next);
    setError('');
    if (!listing && next !== 'Payments') open('access');
    if (listing && next === 'Invoices') void perform('invoices', load);
  }

  async function perform(next: Operation, action: () => Promise<void>) {
    if (operating.current) return;
    operating.current = true;
    setOperation(next);
    setError('');
    try {
      await action();
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 401 && listing) {
        setListing(undefined);
        setDetail(undefined);
        setPanel('access');
      }
      setError(cause instanceof Error ? cause.message : 'The request failed.');
    } finally {
      operating.current = false;
      setOperation(undefined);
    }
  }

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = new FormData(event.currentTarget).get('key');
    void perform('access', async () => {
      await api('login', { key });
      await load();
      setOffline(false);
      setPanel(undefined);
    });
  }

  function logout() {
    void perform('logout', async () => {
      await api('logout', {});
      setListing(undefined);
      setDetail(undefined);
      setSelected('');
      setPanel(undefined);
      setView('Payments');
    });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void perform('create', async () => {
      const row = await api<{ id: string }>('create', invoiceFields(form));
      await load();
      setSelected(row.id);
      setView('Payments');
      setPanel(undefined);
    });
  }

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice) return;
    const fields = new FormData(event.currentTarget);
    const amount = parseAmount(String(fields.get('amount')));
    if (!amount) { setError('Enter a positive cNGN amount with up to six decimal places.'); return; }
    void perform('create', async () => {
      await api('revise', { id: invoice.id, version: invoice.version, recipient: fields.get('recipient'), amount });
      await Promise.all([load(), refreshInvoice(invoice.id)]);
      setPanel(undefined);
    });
  }

  function getPrice() {
    if (!invoice || busy) return;
    setPreview(undefined);
    open('preview');
    void perform('price', async () => {
      const result = await api<{ cost: string }>('preview', { id: invoice.id });
      setPreview(result.cost);
    });
  }

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice || !listing) return;
    const form = new FormData(event.currentTarget);
    const cap = parseAmount(String(form.get('cap')));
    if (!cap) { setError('Enter a positive USD₮ limit with up to six decimal places.'); return; }
    const hours = Number(form.get('hours'));
    void perform('approval', async () => {
      const wallet = await connectWallet(listing.approver);
      const expiresAt = Math.floor(Date.now() / 1000) + hours * 3600;
      const data = approvalData(listing.workspaceId, invoice, listing.payer, cap, expiresAt);
      const signature = await signWalletData(wallet, listing.approver, data);
      await api('approve', { id: invoice.id, cap, expiresAt, signature });
      await refreshInvoice(invoice.id);
      setPanel(undefined);
    });
  }

  function getFirmQuote() {
    if (!invoice || !listing || busy) return;
    open('quote');
    void perform('firm', async () => {
      const wallet = await connectWallet(listing.payer);
      const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
      const issuedAt = Date.now();
      const signature = await signWalletData(wallet, listing.payer, textileProofData(listing.payer, nonce, issuedAt));
      try {
        await api('wallet-quote', { id: invoice.id, nonce, issuedAt, signature });
      } finally {
        await refreshInvoice(invoice.id);
      }
    });
  }

  function reviewTransaction() {
    if (!invoice || busy) return;
    setWalletPlan(undefined);
    open('settle');
    void perform('plan', async () => {
      try {
        const { plan } = await api<{ plan: WalletPlan }>('wallet-plan', { id: invoice.id });
        setWalletPlan(plan);
      } catch (error) {
        await refreshInvoice(invoice.id);
        throw error;
      }
    });
  }

  function sendTransaction() {
    if (!invoice || !listing || !walletPlan) return;
    void perform('sign', async () => {
      const id = invoice.id;
      setWalletPlan(undefined);
      try {
        const wallet = await connectWallet(listing.payer);
        const { reservation, request, sendBefore } = await api<WalletRequest>('wallet-reserve', {
          id, step: walletPlan.step, quoteId: walletPlan.quoteId,
        });
        if (sendBefore && sendBefore <= Date.now()) {
          await api('wallet-reject', { id, reservation });
          throw new Error('The quote expired before the wallet opened. Request a fresh one.');
        }
        if (await wallet.request({ method: 'eth_chainId' }) !== request.chainId) {
          await api('wallet-reject', { id, reservation });
          throw new Error('Switch the payer wallet back to Celo mainnet.');
        }
        let hash;
        try {
          hash = await wallet.request({ method: 'eth_sendTransaction', params: [request] });
        } catch (error) {
          if (walletErrorCode(error) === 4001) {
            await api('wallet-reject', { id, reservation });
            throw new Error('The wallet declined the transaction.');
          }
          throw new Error('The wallet did not confirm the broadcast. Check its activity while SettleNG reconciles the reserved nonce.');
        }
        if (typeof hash === 'string' && /^0x[\da-f]{64}$/i.test(hash)) await api('wallet-hash', { id, reservation, hash });
        setPanel(undefined);
      } finally {
        await refreshInvoice(id);
      }
    });
  }

  function reconcile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice) return;
    const hash = String(new FormData(event.currentTarget).get('hash')).trim();
    void perform('reconcile', async () => {
      const updated = await api<Detail>('wallet-reconcile', { id: invoice.id, ...(hash && { hash }) });
      setDetail(updated);
      if (updated.payment?.walletPending) throw new Error('Celo has yet to confirm the expected transaction.');
      setPanel(undefined);
    });
  }

  function retry() {
    if (!invoice) return;
    void perform('retry', async () => {
      await api('retry', { id: invoice.id });
      await refreshInvoice(invoice.id);
    });
  }

  const mainTitle = view === 'Payments' ? 'Payment workspace' : view;
  return <main className="shell">
    <header className="topbar">
      <Link className="brand" href="/" aria-label="SettleNG home">
        <ArrowRightLeft strokeWidth={2.8} aria-hidden="true" /><span>SettleNG</span>
      </Link>
      <nav aria-label="Workspace">{nav.map(({ label, icon: Icon }) =>
        <button key={label} className={view === label ? 'current' : undefined} aria-current={view === label ? 'page' : undefined}
          onClick={() => navigate(label)} disabled={initial}><Icon aria-hidden="true" />{label}</button>)}</nav>
      <div className="network"><span aria-hidden="true" />Celo mainnet</div>
    </header>
    <div className="surface">
      <div className="body-grid">
        <div className="main-pane">
          <div className="page-heading"><h1>{mainTitle}</h1>
            {!initial && (listing ? view !== 'Agent settings' && <button className="button primary new-invoice" onClick={() => open('invoice')} disabled={busy}><Plus aria-hidden="true" />New invoice</button> :
              <button className="button primary new-invoice" onClick={() => open('access')}><Wallet aria-hidden="true" />Unlock workspace</button>)}
          </div>
          {initial && <LoadingIndicator>Loading workspace…</LoadingIndicator>}
          {!initial && loadingMessage && !panel && <LoadingIndicator>{loadingMessage}</LoadingIndicator>}
          {listing && !panel && <ErrorMessage message={error} />}
          {listing && offline && <p role="status" className="workspace-message">Payment updates are temporarily unavailable. Reconnecting…</p>}
          {initial && <WorkspacePlaceholder />}
          {!initial && view !== 'Payments' && !listing && <p className="workspace-message">
            {view === 'Invoices' ? 'Unlock the workspace to manage and receive invoices.' : 'Unlock the workspace to view payer settings.'}
          </p>}
          {!initial && view === 'Payments' && <>
            <div className="invoice-strip" aria-label="Selected invoice">
              <FileText aria-hidden="true" />
              {invoice ? <>
                <strong>{invoice.reference}</strong><span className="invoice-name" title={invoice.description}>{invoice.description}</span>
                <strong className="invoice-amount">{amount}</strong>
                {canRevise && <button className="quiet-action" onClick={() => open('edit')} disabled={busy}>Edit</button>}
              </> : <span className="invoice-placeholder">No invoice selected</span>}
            </div>
            {payment?.issue && <p className="payment-issue" role="status">{payment.issue}</p>}
            {approvalExpired && payment?.status !== 'paused' && <p className="payment-issue" role="status">The approval expired. Sign a new cap to continue.</p>}
            {canQuote && !firmCost && payment.quoteExpiresAt && <p className="payment-issue" role="status">The Textile quote expired. Request a fresh quote.</p>}
            {invoice && !detailReady && !offline && <LoadingIndicator>Loading invoice details…</LoadingIndicator>}
            <div className="flow">
              <Step number="01" color="mint" icon={<FileText />} title={invoice ? 'Invoice received' : 'Receive invoice'} className="received">
                <p title={invoice?.description}>{invoice?.description ?? 'Record the contractor’s cNGN invoice and Celo wallet.'}</p>
                {invoice && <strong className="received-amount">{amount}</strong>}
                <div className="step-action">{invoice?.due_date ? <span className="due-date">Due {invoice.due_date}</span> :
                  <Status waiting={!invoice}>{invoice ? 'Recorded' : 'Awaiting invoice'}</Status>}</div>
              </Step>
              <Step number="02" color="yellow" icon={<Layers />} title={payment && !approvalExpired ? 'Spend approved' : 'Approve spend'}>
                <p>{payment ? `${formatAmount(payment.cap, 2)} USD₮ maximum` : 'Set the USD₮ cap and sign with your agency wallet'}</p>
                <div className="step-action">
                  {editable ? <button className="button primary" onClick={() => open('budget')} disabled={busy}>{payment && !approvalExpired ? 'Update cap' : 'Approve spend'}</button>
                    : <Status waiting={!payment}>{payment ? 'Signed' : invoice ? (offline ? 'Approval unavailable' : 'Loading approval') : 'Awaiting approval'}</Status>}
                </div>
              </Step>
              <Step number="03" color="lavender" icon={<ArrowRightLeft />} title="Convert with Textile"
                className={`conversion ${firmCost || !invoice ? 'highlighted' : ''}`}>
                <p className="conversion-rate">{conversionCost ? <>
                  <span>{formatAmount(conversionCost, 2)} USD₮</span><ArrowRight size={21} aria-label="to" /><span>{amount}</span>
                </> : invoice && !payment ? 'Check the current price before approval' : 'Exact-output quote from Textile FX'}</p>
                <div className="step-action">
                  {payment?.swapHash ? <ExplorerLink hash={payment.swapHash}>View confirmed swap</ExplorerLink> :
                    firmCost && payment?.status === 'quoted' ? <button className="button primary" onClick={() => open('quote')} disabled={busy}>View quote</button> :
                      canQuote ? <button className="button primary" onClick={getFirmQuote} disabled={busy}>Get firm quote</button> :
                        invoice && !payment ? <button className="button primary" onClick={getPrice} disabled={busy}>Check price</button> :
                          <Status waiting>Awaiting quote</Status>}
                </div>
              </Step>
              <Step number="04" icon={<Wallet />} title="Pay and verify" className={`payout ${paid ? 'settled' : 'pending'}`}>
                <p>{invoice ? `${amount} to contractor` : 'Send the invoiced cNGN and verify the transfer.'}</p>
                <div className="step-action">
                  {paid ? <><Status>Paid</Status><button className="button primary" onClick={() => open('receipt')}>View receipt</button></> :
                    payment?.status === 'paused' && !payment.pendingStep ? <>
                      <Status waiting>Paused</Status>
                      {(payment.swapHash || new Date(payment.expiresAt) > new Date()) &&
                        <button className="quiet-action" onClick={retry} disabled={busy}>Retry</button>}
                    </> : browserPayment && payment.status === 'swapped' && !payment.pendingStep
                      ? <button className="button primary" onClick={reviewTransaction} disabled={busy}>Review payout</button>
                      : <Status waiting>{invoice && !detailReady ? (offline ? 'Payment status unavailable' : 'Checking payment') : invoice ? payoutLabel(payment) : 'Awaiting swap'}</Status>}
                  {payment?.pendingHash && <ExplorerLink hash={payment.pendingHash}>View transaction</ExplorerLink>}
                  {payment?.walletPending && <button className="quiet-action" onClick={() => open('reconcile')} disabled={busy}>Check transaction</button>}
                </div>
              </Step>
              <Connector variant="first" /><Connector variant="second" /><Connector variant="third" />
            </div>
          </>}

          {listing && view === 'Invoices' && <>
            <div className="invoice-actions">
              <button className="button outline" onClick={() => open('intake')}>Share invoice link</button>
              <button className="quiet-action" onClick={() => void perform('invoices', load)} disabled={busy}>Refresh invoices</button>
            </div>
            <ul className="invoice-list" aria-label="Invoices" aria-busy={operation === 'invoices'}>
              {listing.invoices.map((item) => <li key={item.id}><button onClick={() => { setSelected(item.id); setView('Payments'); }}>
                <span className="row-icon mint"><FileText aria-hidden="true" /></span>
                <span className="list-description"><strong>{item.description}</strong><span>{item.reference}</span></span>
                <strong className="row-amount">{formatAmount(item.amount)} cNGN</strong><ChevronRight aria-hidden="true" />
              </button></li>)}
              {listing.invoices.length === 0 && <li className="workspace-message">No invoices yet.</li>}
            </ul>
          </>}
          {listing && view === 'Agent settings' && <section className="settings-details">
            <h2>Agency wallet</h2>
            <dl className="details">
              <div className="address-detail"><dt>Celo settlement wallet</dt><dd>{listing.payer}</dd></div>
              <div className="address-detail"><dt>Approves invoice budgets</dt><dd>{listing.approver}</dd></div>
              <div><dt>Signing</dt><dd>{listing.execution === 'wallet' ? 'Payer’s browser wallet' : 'Payer-side worker'}</dd></div>
            </dl>
            <button className="button outline" onClick={logout} disabled={busy}><LogOut aria-hidden="true" />Lock workspace</button>
          </section>}
        </div>

        <aside className="sidebar" aria-label="Payment activity and permissions">
          <section aria-labelledby="activity-title"><h2 id="activity-title">Activity</h2>
            {initial ? <div className="loading-panel activity-placeholder"><LoadingSummary /></div> : <ol className="activity-list">
              {invoice && <Activity color="mint" icon={<FileText />} label="Invoice received" at={invoice.created_at} />}
              {payment && <Activity color="yellow" icon={<Layers />} label="Budget approved" at={payment.approvedAt} />}
              {firmCost && <Activity color="lavender" icon={<ArrowRightLeft />} label="Textile quote ready" />}
              {payment?.swapHash && <Activity color="lavender" icon={<ArrowRightLeft />} label="Textile swap confirmed" />}
              {payment?.paidAt && <Activity color="mint" icon={<CircleCheck />} label="Contractor paid" at={payment.paidAt} />}
            </ol>}
            {!initial && !invoice && <p className="workspace-message">Invoice activity will appear here.</p>}
          </section>
          <section className="permissions" aria-labelledby="permissions-title">
            <h2 id="permissions-title">Agent permissions</h2>
            <p><span className="shield"><Shield aria-hidden="true" /></span>{payment ? `${formatAmount(payment.cap, 2)} USD₮ spend cap` : 'Requires a signed cap'}</p>
            <button className="button outline" onClick={() => navigate('Agent settings')} disabled={initial}>View payer settings</button>
          </section>
        </aside>
      </div>
      <footer className="footer">USD₮ to cNGN · Celo mainnet</footer>
    </div>

    <dialog ref={dialog} className="dialog" aria-labelledby="dialog-title" onClose={() => setPanel(undefined)}>
      {panel && <div className="dialog-content" key={panel}>
        <div className="dialog-heading"><h2 id="dialog-title">{titles[panel]}</h2>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={() => setPanel(undefined)}><X aria-hidden="true" /></button></div>
        {loadingMessage && <LoadingIndicator>{loadingMessage}</LoadingIndicator>}
        {panel === 'access' && <form onSubmit={login} aria-busy={busy}>
          <label>Workspace access key<input required type="password" name="key" maxLength={512} autoComplete="current-password" readOnly={busy} autoFocus /></label>
          {offline && <p className="dialog-note">Ask the workspace operator to check the setup.</p>}
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Unlock workspace</button>
        </form>}
        {panel === 'invoice' && <form onSubmit={create} aria-busy={busy}>
          <InvoiceFields readOnly={busy} />
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Create invoice</button>
        </form>}
        {panel === 'edit' && invoice && <form onSubmit={edit} aria-busy={busy}>
          <label>Contractor’s Celo wallet<input name="recipient" maxLength={42} autoComplete="off" spellCheck={false}
            required defaultValue={invoice.recipient} readOnly={busy} /></label>
          <label>Invoice amount in cNGN<input name="amount" inputMode="decimal" maxLength={19}
            required defaultValue={formatAmount(invoice.amount, 0, false)} readOnly={busy} /></label>
          {payment && <p className="dialog-note">Changing these details requires a new spend approval.</p>}
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Save changes</button>
        </form>}
        {panel === 'intake' && listing && <form onSubmit={(event) => {
          event.preventDefault();
          void perform('copy', async () => {
            await navigator.clipboard.writeText(listing.intakeUrl);
            setIntakeCopied(true);
          });
        }}>
          <p className="dialog-note">Send this link to the contractor. Their invoice will appear in your workspace for approval.</p>
          <label>Contractor submission link<input readOnly value={listing.intakeUrl} onFocus={(event) => event.target.select()} /></label>
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Copy link</button>
          {intakeCopied && <p role="status">Link copied.</p>}
        </form>}
        {panel === 'budget' && invoice && listing && <form onSubmit={approve} aria-busy={busy}>
          <dl className="details">
            <div><dt>Invoice</dt><dd>{invoice.reference}</dd></div>
            <div><dt>Contractor receives</dt><dd>{amount}</dd></div>
            <div className="address-detail"><dt>Contractor’s wallet</dt><dd>{invoice.recipient}</dd></div>
            <div className="address-detail"><dt>Agency approval wallet</dt><dd>{listing.approver}</dd></div>
          </dl>
          <label>Maximum spend in USD₮<input name="cap" inputMode="decimal" required placeholder="40.00" maxLength={19}
            defaultValue={payment ? formatAmount(payment.cap, 2, false) : ''} /></label>
          <label>Approval expires after<select name="hours" defaultValue="1"><option value="1">1 hour</option><option value="4">4 hours</option><option value="24">24 hours</option></select></label>
          <p className="dialog-note">{listing.execution === 'wallet'
            ? 'After approval, use the payer wallet to request a firm quote and sign each Celo transaction. Gas is paid separately in CELO.'
            : 'Signing queues this invoice for the payer-side worker. Gas is paid separately in CELO.'}</p>
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>{listing.execution === 'wallet' ? 'Sign spend approval' : 'Sign and queue payment'}</button>
        </form>}
        {panel === 'preview' && <>
          <p className="dialog-note">Textile’s indicative price. The firm quote is checked against your signed cap before conversion.</p>
          <dl className="details"><div><dt>Contractor receives</dt><dd>{amount}</dd></div>
            {preview && <div><dt>Indicative cost</dt><dd>{formatAmount(preview, 2)} USD₮</dd></div>}</dl>
          {operation === 'price' && <LoadingSummary />}
          <ErrorMessage message={error} />
          {preview && editable && <button className="button primary" onClick={() => open('budget')}>Review approval</button>}
          {error && <button className="button outline" onClick={getPrice}>Refresh price</button>}
        </>}
        {panel === 'quote' && <>
          {firmCost && payment?.quoteExpiresAt ? <>
            <dl className="details">
              <div><dt>Contractor receives</dt><dd>{amount}</dd></div>
              <div><dt>Quoted cost</dt><dd>{formatAmount(firmCost, 2)} USD₮</dd></div>
              <div><dt>Approved limit</dt><dd>{formatAmount(payment.cap, 2)} USD₮</dd></div>
              <div><dt>Expires</dt><dd><time dateTime={payment.quoteExpiresAt}>{dateTime(payment.quoteExpiresAt, true)}</time></dd></div>
            </dl>
            {browserPayment && !payment.pendingStep && <button className="button primary" onClick={reviewTransaction} disabled={busy}>Review next transaction</button>}
          </> : !busy && !error && <p role="status" className="dialog-note">This quote is no longer active.</p>}
          {canQuote && !firmCost && !busy && <button className="button outline" onClick={getFirmQuote}>Request fresh quote</button>}
          <ErrorMessage message={error} />
        </>}
        {panel === 'settle' && <>
          {walletPlan && <dl className="details">
            <div><dt>Transaction</dt><dd>{stepLabels[walletPlan.step]}</dd></div>
            <div><dt>{walletPlan.step === 'payout' ? 'Contractor receives' : 'Invoice amount'}</dt><dd>{amount}</dd></div>
            {firmCost && <div><dt>Textile quote</dt><dd>{formatAmount(firmCost, 2)} USD₮</dd></div>}
            <div><dt>Estimated network fee</dt><dd>{walletPlan.fee} CELO</dd></div>
            {walletPlan.step !== 'payout' && payment?.quoteExpiresAt && <div><dt>Quote expires</dt>
              <dd><time dateTime={payment.quoteExpiresAt}>{dateTime(payment.quoteExpiresAt, true)}</time></dd></div>}
            {walletPlan.step === 'payout' && invoice && <div className="address-detail"><dt>Contractor’s wallet</dt><dd>{invoice.recipient}</dd></div>}
          </dl>}
          <ErrorMessage message={error} />
          {walletPlan && (walletPlan.step === 'payout' || firmCost)
            ? <button className="button primary" onClick={sendTransaction} disabled={busy}>Sign in wallet</button>
            : !busy && (canQuote && !firmCost
              ? <button className="button outline" onClick={getFirmQuote}>Request fresh quote</button>
              : !payment?.pendingStep && (payment?.status === 'quoted' || payment?.status === 'swapped') &&
                <button className="button outline" onClick={reviewTransaction}>Review again</button>)}
        </>}
        {panel === 'reconcile' && <form onSubmit={reconcile} aria-busy={busy}>
          <p className="dialog-note">Check the payer wallet for the transaction. SettleNG verifies the transaction against the reserved Celo nonce.</p>
          <label>Transaction hash (optional)<input name="hash" maxLength={66} placeholder="0x…" readOnly={busy} /></label>
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Check on Celo</button>
        </form>}
        {panel === 'receipt' && invoice && payment?.paidAt && payment.spent && payment.swapHash && payment.payoutHash && <>
          <p className="dialog-note receipt-status"><CircleCheck aria-hidden="true" />Confirmed on Celo mainnet</p>
          <dl className="details">
            <div><dt>Invoice</dt><dd>{invoice.reference}</dd></div>
            <div><dt>Contractor received</dt><dd>{amount}</dd></div>
            <div><dt>Agency spent</dt><dd>{formatAmount(payment.spent, 2)} USD₮</dd></div>
            <div><dt>Confirmed</dt><dd>{dateTime(payment.paidAt)}</dd></div>
            <div className="address-detail"><dt>Contractor’s wallet</dt><dd>{invoice.recipient}</dd></div>
          </dl>
          <div className="dialog-actions"><ExplorerLink hash={payment.swapHash}>Textile swap</ExplorerLink><ExplorerLink hash={payment.payoutHash}>Contractor payout</ExplorerLink></div>
          {payment.receiptToken && <Link className="explorer-link" href={`/receipts/${payment.receiptToken}`} prefetch={false}>
            Open shareable receipt<ChevronRight size={14} aria-hidden="true" /></Link>}
        </>}
      </div>}
    </dialog>
  </main>;
}

function payoutLabel(payment: Payment | null) {
  if (!payment) return 'Awaiting approval';
  if (payment.status === 'review') return 'Needs review';
  if (payment.pendingStep === 'payout') return 'Confirming payout';
  if (payment.pendingStep === 'swap') return 'Confirming swap';
  if (payment.swapHash) return 'Preparing payout';
  if (payment.pendingStep) return 'Confirming allowance';
  if (payment.execution === 'wallet') return 'Awaiting swap';
  return payment.status === 'quoted' ? 'Preparing swap' : 'Awaiting worker';
}

function WorkspacePlaceholder() {
  return <div aria-hidden="true" className="workspace-placeholder">
    <div className="invoice-strip"><span className="skeleton-line" /></div>
    <div className="flow">
      {[1, 2, 3, 4].map((step) => <div className="step" key={step}><LoadingSummary /></div>)}
    </div>
  </div>;
}

function Activity({ color, icon, label, at }: { color: string; icon: ReactNode; label: string; at?: string }) {
  return <li className={`activity-item ${color}`}><span className="activity-icon" aria-hidden="true">{icon}</span>
    <span><strong>{label}</strong>{at && <time dateTime={at}>{dateTime(at)}</time>}</span>
  </li>;
}

function ErrorMessage({ message }: { message: string }) {
  return message ? <p className="form-error" role="alert">{message}</p> : null;
}
