'use client';

import {
  ArrowRight, ArrowRightLeft, ChevronRight, CircleCheck, Clock, CreditCard, ExternalLink,
  FileText, Layers, LogOut, Plus, Shield, SlidersHorizontal, Wallet, X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Address, Hex } from 'viem';
import { approvalData } from '../../lib/approval';
import { formatAmount, parseAmount } from '../../lib/amount';
import { invoiceFields, InvoiceFields } from '../invoice-fields';
import { LoadingIndicator, LoadingSummary } from '../loading-indicator';

type Invoice = {
  id: string; reference: string; description: string; recipient: Address; amount: string;
  due_date: string | null; created_at: string;
};
type Payment = {
  status: 'queued' | 'quoted' | 'swapped' | 'paused' | 'paid' | 'review';
  cap: string; approvedAt: string; expiresAt: string; issue: string | null;
  pendingStep: string | null; pendingHash: Hex | null; swapHash: Hex | null; payoutHash: Hex | null;
  paidAt: string | null; spent: string | null; quoteCost: string | null; quoteExpiresAt: string | null;
  receiptToken: string | null;
};
type Detail = { invoice: Invoice; payment: Payment | null };
type Listing = { invoices: Invoice[]; payer: Address; approver: Address; workspaceId: Hex; intakeUrl: string };
type View = 'Payments' | 'Invoices' | 'Agent settings';
type Panel = 'access' | 'invoice' | 'intake' | 'preview' | 'quote' | 'budget' | 'receipt';
type Operation = 'access' | 'invoices' | 'create' | 'price' | 'approval' | 'retry' | 'logout' | 'copy';
type Provider = { request: (request: { method: string; params?: unknown[] }) => Promise<unknown> };

const nav = [
  { label: 'Payments', icon: CreditCard }, { label: 'Invoices', icon: FileText },
  { label: 'Agent settings', icon: SlidersHorizontal },
] as const;
const titles = {
  access: 'Unlock SettleNG', invoice: 'New invoice', intake: 'Share invoice link', preview: 'Textile price',
  quote: 'Textile quote', budget: 'Approve payment', receipt: 'Payment receipt',
};
const loadingMessages: Record<Operation, string> = {
  access: 'Unlocking workspace…',
  invoices: 'Refreshing invoices…',
  create: 'Saving invoice…',
  price: 'Checking Textile price…',
  approval: 'Waiting for approval…',
  retry: 'Retrying payment…',
  logout: 'Locking workspace…',
  copy: 'Copying link…',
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

function dateTime(value: string) {
  return new Intl.DateTimeFormat('en-NG', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos',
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
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [initial, setInitial] = useState(true);
  const [operation, setOperation] = useState<Operation>();
  const [intakeCopied, setIntakeCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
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
    async function check() {
      try {
        const current = await api<Detail>(`invoice?id=${encodeURIComponent(selected)}`);
        if (active) { setDetail(current); setOffline(false); }
      } catch (cause) {
        if (!active) return;
        if (cause instanceof RequestError && cause.status === 401) {
          setListing(undefined);
          setDetail(undefined);
          setError('Your workspace session expired. Unlock it to continue.');
          setPanel('access');
        } else setOffline(true);
      }
    }
    void check();
    const interval = window.setInterval(check, 4_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [selected, unlocked]);

  useEffect(() => {
    const element = dialog.current;
    if (panel && element && !element.open) element.showModal();
    if (!panel && element?.open) element.close();
  }, [panel]);

  const invoice = listing?.invoices.find((item) => item.id === selected);
  const payment = detail?.invoice.id === selected ? detail.payment : null;
  const paid = payment?.status === 'paid';
  const amount = invoice ? `${formatAmount(invoice.amount)} cNGN` : '';
  const firmCost = payment?.status === 'quoted' && payment.quoteExpiresAt && Date.parse(payment.quoteExpiresAt) > Date.now()
    ? payment.quoteCost : null;
  const conversionCost = payment?.swapHash ? payment.spent : firmCost;
  const detailReady = detail?.invoice.id === selected;
  const editable = detailReady && (!payment || payment.status === 'paused' && !payment.swapHash && !payment.pendingHash);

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
    if (busy) return;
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
      const wallet = (window as Window & { ethereum?: Provider }).ethereum;
      if (!wallet) throw new Error('Open this page in a browser with an Ethereum wallet extension.');
      const addresses = await wallet.request({ method: 'eth_requestAccounts' }) as string[];
      const signer = addresses[0];
      if (signer?.toLowerCase() !== listing.approver) throw new Error('Select the agency approval wallet shown below.');
      if (await wallet.request({ method: 'eth_chainId' }) !== '0xa4ec') {
        try {
          await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xa4ec' }] });
        } catch {
          throw new Error('Switch your approval wallet to Celo mainnet and try again.');
        }
      }
      const expiresAt = Math.floor(Date.now() / 1000) + hours * 3600;
      const data = approvalData(listing.workspaceId, invoice, listing.payer, cap, expiresAt);
      const typed = JSON.stringify({
        ...data, types: { ...data.types, EIP712Domain: [
          { name: 'name', type: 'string' }, { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' }, { name: 'salt', type: 'bytes32' },
        ] },
      }, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value);
      const signature = await wallet.request({ method: 'eth_signTypedData_v4', params: [signer, typed] });
      await api('approve', { id: invoice.id, cap, expiresAt, signature });
      setDetail(await api<Detail>(`invoice?id=${invoice.id}`));
      setPanel(undefined);
    });
  }

  function retry() {
    if (!invoice) return;
    void perform('retry', async () => {
      await api('retry', { id: invoice.id });
      setDetail(await api<Detail>(`invoice?id=${invoice.id}`));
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
              </> : <span className="invoice-placeholder">No invoice selected</span>}
            </div>
            {payment?.issue && <p className="payment-issue" role="status">{payment.issue}</p>}
            {invoice && !detailReady && !offline && <LoadingIndicator>Loading invoice details…</LoadingIndicator>}
            <div className="flow">
              <Step number="01" color="mint" icon={<FileText />} title={invoice ? 'Invoice received' : 'Receive invoice'} className="received">
                <p title={invoice?.description}>{invoice?.description ?? 'Record the contractor’s cNGN invoice and Celo wallet.'}</p>
                {invoice && <strong className="received-amount">{amount}</strong>}
                <div className="step-action">{invoice?.due_date ? <span className="due-date">Due {invoice.due_date}</span> :
                  <Status waiting={!invoice}>{invoice ? 'Recorded' : 'Awaiting invoice'}</Status>}</div>
              </Step>
              <Step number="02" color="yellow" icon={<Layers />} title={payment ? 'Spend approved' : 'Approve spend'}>
                <p>{payment ? `${formatAmount(payment.cap, 2)} USD₮ maximum` : 'Set the USD₮ cap and sign with your agency wallet'}</p>
                <div className="step-action">
                  {editable ? <button className="button primary" onClick={() => open('budget')}>{payment ? 'Update cap' : 'Approve spend'}</button>
                    : <Status waiting={!payment}>{payment ? 'Signed' : invoice ? (offline ? 'Approval unavailable' : 'Loading approval') : 'Awaiting approval'}</Status>}
                </div>
              </Step>
              <Step number="03" color="lavender" icon={<ArrowRightLeft />} title="Convert with Textile"
                className={`conversion ${firmCost || !invoice ? 'highlighted' : ''}`}>
                <p className="conversion-rate">{conversionCost ? <>
                  <span>{formatAmount(conversionCost, 2)} USD₮</span><ArrowRight size={21} aria-label="to" /><span>{amount}</span>
                </> : invoice && !payment ? 'Check the current price before approval' : 'Exact-output quote from Textile FX'}</p>
                <div className="step-action">{payment?.swapHash ? <ExplorerLink hash={payment.swapHash}>View confirmed swap</ExplorerLink> :
                  firmCost ? <button className="button primary" onClick={() => open('quote')}>View quote</button> :
                    invoice ? <button className="button primary" onClick={getPrice} disabled={busy}>Check price</button> :
                      <Status waiting>Awaiting quote</Status>}</div>
              </Step>
              <Step number="04" icon={<Wallet />} title="Pay and verify" className={`payout ${paid ? 'settled' : 'pending'}`}>
                <p>{invoice ? `${amount} to contractor` : 'Send the invoiced cNGN and verify the transfer.'}</p>
                <div className="step-action">
                  {paid ? <button className="button primary" onClick={() => open('receipt')}>View receipt</button> :
                    payment?.status === 'paused' && !payment.pendingHash ? <>
                      <Status waiting>Paused</Status>
                      {(payment.swapHash || new Date(payment.expiresAt) > new Date()) &&
                        <button className="quiet-action" onClick={retry} disabled={busy}>Retry</button>}
                    </> : <Status waiting>{invoice && !detailReady ? (offline ? 'Payment status unavailable' : 'Checking payment') : invoice ? payoutLabel(payment) : 'Awaiting swap'}</Status>}
                  {payment?.pendingHash && <ExplorerLink hash={payment.pendingHash}>View transaction</ExplorerLink>}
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
              <div><dt>Signing</dt><dd>Payer-side worker</dd></div>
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
          <p className="dialog-note">Signing queues this invoice for settlement. The worker requests a firm quote within your cap. Gas is paid separately in CELO.</p>
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>Sign and queue payment</button>
        </form>}
        {panel === 'preview' && <>
          <p className="dialog-note">Textile’s indicative price. The worker obtains a firm quote before sending the swap.</p>
          <dl className="details"><div><dt>Contractor receives</dt><dd>{amount}</dd></div>
            {preview && <div><dt>Indicative cost</dt><dd>{formatAmount(preview, 2)} USD₮</dd></div>}</dl>
          {operation === 'price' && <LoadingSummary />}
          <ErrorMessage message={error} />
          {preview && editable && <button className="button primary" onClick={() => open('budget')}>Review approval</button>}
          {error && <button className="button outline" onClick={getPrice}>Refresh price</button>}
        </>}
        {panel === 'quote' && <>
          {firmCost && payment?.quoteExpiresAt ? <dl className="details">
            <div><dt>Contractor receives</dt><dd>{amount}</dd></div>
            <div><dt>Quoted cost</dt><dd>{formatAmount(firmCost, 2)} USD₮</dd></div>
            <div><dt>Approved limit</dt><dd>{formatAmount(payment.cap, 2)} USD₮</dd></div>
            <div><dt>Expires</dt><dd><time dateTime={payment.quoteExpiresAt}>{dateTime(payment.quoteExpiresAt)}</time></dd></div>
          </dl> : <p role="status" className="dialog-note">This quote is no longer active. Check the invoice for the latest status.</p>}
        </>}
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
