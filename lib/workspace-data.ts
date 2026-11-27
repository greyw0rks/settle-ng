import { verifyTypedData, type Hex } from 'viem';
import { z } from 'zod';
import { address, approvalData, approvalParams, atomic } from './approval';
import { workspaceConfig } from './config';
import { invoiceSelect, latestPayment, pendingTransaction, pool, transaction, type InvoiceRow } from './db';
import { storedQuote } from './textile';

export const newInvoice = z.object({
  reference: z.string().trim().min(1).max(40),
  description: z.string().trim().min(1).max(120),
  recipient: address,
  amount: atomic,
  dueDate: z.union([z.iso.date(), z.literal('')]).optional(),
});

export class WorkspaceError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export async function invoiceById(id: string) {
  const invoice = (await pool().query<InvoiceRow>(`${invoiceSelect} WHERE id = $1`, [id])).rows[0];
  if (!invoice) throw new WorkspaceError('Invoice not found.', 404);
  return invoice;
}

export async function createInvoice(input: z.infer<typeof newInvoice>) {
  const { payer } = workspaceConfig();
  if (input.recipient === payer) throw new WorkspaceError('Use the contractor’s wallet as the invoice recipient.', 400);
  const result = await pool().query<{ id: string }>(
    'INSERT INTO invoices (reference, description, recipient, amount, due_date) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (recipient, reference) DO NOTHING RETURNING id',
    [input.reference, input.description, input.recipient, input.amount, input.dueDate || null],
  );
  if (!result.rows[0]) throw new WorkspaceError('An invoice with this reference already exists for that contractor.');
  return result.rows[0];
}

export async function readInvoice(id: string) {
  const invoice = await invoiceById(id);
  const payment = await latestPayment(pool(), id);
  if (!payment) return { invoice, payment: null };
  const pending = await pendingTransaction(pool(), payment.id);
  const quote = storedQuote.safeParse(payment.quote);
  return { invoice, payment: {
    id: payment.id, status: payment.status, cap: payment.cap, approvedAt: payment.approved_at,
    expiresAt: payment.expires_at, issue: payment.issue, pendingStep: pending?.step ?? null,
    pendingHash: pending?.hash ?? null, swapHash: payment.swap_hash, payoutHash: payment.payout_hash,
    paidAt: payment.paid_at, spent: payment.spent, quoteId: payment.quote_id, receiptToken: payment.receipt_token,
    quoteCost: quote.success ? quote.data.quote.takerPays : null, quoteExpiresAt: payment.quote_expires_at,
  } };
}

export async function approveInvoice(id: string, input: z.infer<typeof approvalParams>) {
  const { workspaceId, approver, payer } = workspaceConfig();
  const signature = input.signature.toLowerCase() as Hex;
  return transaction(async (db) => {
    const invoice = (await db.query<InvoiceRow>(`${invoiceSelect} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!invoice) throw new WorkspaceError('Invoice not found.', 404);
    if (!await verifyTypedData({
      ...approvalData(workspaceId, invoice, payer, input.cap, input.expiresAt),
      address: approver, signature,
    })) throw new WorkspaceError('The configured agency wallet must sign this approval.', 403);
    const existing = await latestPayment(db, id);
    if (existing?.signature === signature) return;
    const now = Math.floor(Date.now() / 1000);
    if (input.expiresAt <= now || input.expiresAt > now + 86_400) {
      throw new WorkspaceError('Choose an approval expiry within the next 24 hours.', 400);
    }
    if (existing?.status === 'paid' || existing?.swap_hash || existing?.status === 'review') {
      throw new WorkspaceError('This invoice already has a settlement in progress or a receipt.');
    }
    if (existing && (existing.status !== 'paused' || await pendingTransaction(db, existing.id))) {
      throw new WorkspaceError('Wait for the current payment attempt to finish. You can change the cap once it pauses.');
    }
    const approval = await db.query<{ id: string }>(
      `INSERT INTO approvals (invoice_id, payer, recipient, amount, cap, expires_at, signature) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (signature) DO NOTHING RETURNING id`,
      [id, payer, invoice.recipient, invoice.amount, input.cap, new Date(input.expiresAt * 1000), signature],
    );
    if (!approval.rows[0]) throw new WorkspaceError('This approval was replaced. Sign a new approval to continue.');
    await db.query('INSERT INTO payment_attempts (approval_id) VALUES ($1)', [approval.rows[0].id]);
  });
}

export async function retryInvoice(id: string) {
  return transaction(async (db) => {
    await db.query('SELECT id FROM invoices WHERE id = $1 FOR UPDATE', [id]);
    const payment = await latestPayment(db, id);
    if (!payment || payment.status !== 'paused' || await pendingTransaction(db, payment.id)) {
      throw new WorkspaceError('This invoice is not ready to retry.');
    }
    if (!payment.swap_hash && payment.expires_at.getTime() <= Date.now()) {
      throw new WorkspaceError('The USD₮ approval has expired. Sign a new approval.');
    }
    await db.query("UPDATE payment_attempts SET status = $2, issue = NULL, requested_at = clock_timestamp() WHERE id = $1",
      [payment.id, payment.swap_hash ? 'swapped' : 'queued']);
  });
}
