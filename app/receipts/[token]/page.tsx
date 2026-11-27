import { notFound } from 'next/navigation';
import { formatAmount } from '../../../lib/amount';
import { explorer } from '../../../lib/chain';
import { pool } from '../../../lib/db';
import { PaymentPage } from '../../payment-page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Celo payment receipt', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{48}$/.test(token) || !process.env.DATABASE_URL) notFound();
  const { rows: [receipt] } = await pool().query<{
    reference: string; recipient: string; amount: string; spent: string; paid_at: Date; swap_hash: string; payout_hash: string;
  }>(`SELECT i.reference, a.recipient, a.amount, p.spent, p.paid_at, p.swap_hash, p.payout_hash
      FROM payment_attempts p JOIN approvals a ON a.id = p.approval_id JOIN invoices i ON i.id = a.invoice_id
      WHERE p.receipt_token = $1 AND p.status = 'paid'`, [token]);
  if (!receipt) notFound();
  const confirmed = new Intl.DateTimeFormat('en-NG', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos',
  }).format(receipt.paid_at);
  return <PaymentPage title="Payment receipt">
    <div className="settings-details">
      <dl className="details">
        <div><dt>Invoice</dt><dd>{receipt.reference}</dd></div>
        <div><dt>Contractor received</dt><dd>{formatAmount(receipt.amount)} cNGN</dd></div>
        <div><dt>Agency spent</dt><dd>{formatAmount(receipt.spent, 2)} USD₮</dd></div>
        <div><dt>Confirmed</dt><dd>{confirmed} WAT</dd></div>
        <div className="address-detail"><dt>Contractor’s Celo wallet</dt><dd>{receipt.recipient}</dd></div>
      </dl>
      <div className="dialog-actions">
        <a className="explorer-link" href={`${explorer}/tx/${receipt.swap_hash}`}>View Textile swap</a>
        <a className="explorer-link" href={`${explorer}/tx/${receipt.payout_hash}`}>View contractor payout</a>
      </div>
    </div>
  </PaymentPage>;
}
