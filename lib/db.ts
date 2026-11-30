import { Pool, type PoolClient } from 'pg';
import type { Address, Hex } from 'viem';

export type Database = Pick<PoolClient, 'query'>;
export type PaymentStatus = 'queued' | 'quoted' | 'swapped' | 'paused' | 'paid' | 'review';
export type InvoiceRow = {
  id: string; reference: string; description: string; recipient: Address; amount: string;
  due_date: string | null; created_at: Date; version: number;
};
export type Execution = 'worker' | 'wallet';
export type PaymentRow = {
  id: string; invoice_id: string; payer: Address; recipient: Address; amount: string; cap: string;
  invoice_version: number | null; execution: Execution;
  signature: Hex; expires_at: Date; approved_at: Date; status: PaymentStatus;
  quote: unknown; quote_id: string | null; quote_expires_at: Date | null;
  swap_hash: Hex | null; spent: string | null; payout_hash: Hex | null; paid_at: Date | null;
  issue: string | null; report_pending: boolean; requested_at: Date;
  receipt_token: string | null;
};
export type Step = 'reset' | 'approve' | 'swap' | 'payout';
export type TransactionRow = {
  hash: Hex; attempt_id: string; step: Step; nonce: string; target: Address; data: Hex;
  raw: Hex | null; send_before: Date | null; broadcast_at: Date | null; result: 'confirmed' | 'reverted' | 'expired' | null;
};
export type WalletStep = Step | 'register';
export type WalletIntent<T extends WalletStep = Step> = {
  id: string; attempt_id: string | null; payer: Address; step: T; nonce: string; start_block: string;
  target: Address; data: Hex; hash: Hex | null; result: 'confirmed' | 'reverted' | 'rejected' | 'review' | null;
  agent_id: string | null;
};

const globalDb = globalThis as typeof globalThis & { settleNgPool?: Pool };
export function pool() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a Postgres connection string.');
  return globalDb.settleNgPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 5_000 });
}

export async function transaction<T>(run: (db: PoolClient) => Promise<T>) {
  const db = await pool().connect();
  try {
    await db.query('BEGIN');
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

export const invoiceSelect = `
  SELECT id, reference, description, recipient, amount, to_char(due_date, 'YYYY-MM-DD') AS due_date, created_at, version
  FROM invoices
`;

export const paymentSelect = `
  SELECT p.*, a.invoice_id, a.invoice_version, a.payer, a.recipient, a.amount, a.cap, a.signature,
    a.expires_at, a.created_at AS approved_at
  FROM payment_attempts p JOIN approvals a ON a.id = p.approval_id
  JOIN invoices i ON i.id = a.invoice_id AND i.version = COALESCE(a.invoice_version, 1)
`;

export function payerLock(payer: Address) {
  return `SettleNG/payer/${payer.toLowerCase()}`;
}

export async function tryPayerLock(db: Database, payer: Address) {
  const { rows: [row] } = await db.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired', [payerLock(payer)],
  );
  return row.acquired;
}

export async function latestPayment(db: Database, invoiceId: string) {
  return (await db.query<PaymentRow>(`${paymentSelect} WHERE a.invoice_id = $1 ORDER BY a.id DESC LIMIT 1`, [invoiceId])).rows[0];
}

export async function pendingTransaction(db: Database, attemptId: string) {
  return (await db.query<TransactionRow>(
    'SELECT * FROM payment_transactions WHERE attempt_id = $1 AND result IS NULL', [attemptId],
  )).rows[0];
}

export async function pendingWalletIntent(db: Database, attemptId: string) {
  return (await db.query<WalletIntent>(
    'SELECT * FROM wallet_intents WHERE attempt_id = $1 AND result IS NULL', [attemptId],
  )).rows[0];
}
