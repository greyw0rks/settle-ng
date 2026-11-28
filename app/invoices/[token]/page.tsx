import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatAmount } from '../../../lib/amount';
import { invoiceSelect, latestPayment, pendingWalletIntent, pendingTransaction, pool, type InvoiceRow } from '../../../lib/db';
import { reconcileWalletCall } from '../../../lib/wallet-settlement';
import { PaymentPage } from '../../payment-page';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export const metadata = { title: 'Invoice status', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function InvoiceStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{48}$/.test(token) || !process.env.DATABASE_URL) notFound();
  const db = pool();
  const { rows: [invoice] } = await db.query<InvoiceRow>(`${invoiceSelect} WHERE tracking_token = $1`, [token]);
  if (!invoice) notFound();
  let payment = await latestPayment(db, invoice.id);
  let pendingStep;
  if (payment?.execution === 'wallet' && await pendingWalletIntent(db, payment.id)) {
    await reconcileWalletCall(invoice.id).catch(() => undefined);
    payment = await latestPayment(db, invoice.id);
    pendingStep = payment && (await pendingWalletIntent(db, payment.id))?.step;
  } else if (payment?.execution === 'worker') {
    pendingStep = (await pendingTransaction(db, payment.id))?.step;
  }
  const status = payment?.status === 'paid' ? 'Paid on Celo'
    : payment?.status === 'review' || payment?.status === 'paused' ? 'Awaiting agency action'
      : pendingStep === 'payout' ? 'Confirming payout'
        : pendingStep === 'swap' ? 'Confirming conversion'
          : payment?.swap_hash ? 'Payout pending'
            : payment && payment.expires_at > new Date() ? 'Approved for payment' : 'Awaiting agency approval';
  return <PaymentPage title="Invoice status">
    <div className="settings-details">
      <dl className="details">
        <div><dt>Invoice</dt><dd>{invoice.reference}</dd></div>
        <div><dt>Description</dt><dd>{invoice.description}</dd></div>
        <div><dt>Amount</dt><dd>{formatAmount(invoice.amount)} cNGN</dd></div>
        {invoice.due_date && <div><dt>Due date</dt><dd>{invoice.due_date}</dd></div>}
        <div className="address-detail"><dt>Receiving wallet</dt><dd>{invoice.recipient}</dd></div>
        <div><dt>Status</dt><dd>{status}</dd></div>
      </dl>
      {payment?.status === 'paid' && payment.receipt_token
        ? <Link className="button primary" href={`/receipts/${payment.receipt_token}`} prefetch={false}>View payment receipt</Link>
        : <a className="button outline" href={`/invoices/${token}`}>Refresh status</a>}
    </div>
  </PaymentPage>;
}
