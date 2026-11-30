import { randomBytes } from 'node:crypto';
import {
  encodeFunctionData, erc20Abi, isAddressEqual, keccak256, parseEventLogs,
  TransactionNotFoundError, TransactionReceiptNotFoundError, verifyTypedData,
  type Address, type Hex, type TransactionReceipt,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { approvalData } from './approval';
import { celoClient, hasTag, reactor, tagged, tokens } from './chain';
import { workspaceConfig } from './config';
import { paymentSelect, pendingTransaction, type Database, type PaymentRow, type Step, type TransactionRow } from './db';
import { QuoteUnavailable, reportSwap, requestQuote, storedQuote, validateQuote, type FirmQuote } from './textile';

export type Chain = ReturnType<typeof celoClient>;
export type Worker = {
  client: Chain; account: PrivateKeyAccount; code: string;
  fetcher?: typeof fetch;
};

export class NeedsReview extends Error {}
export const confirmations = 2n;
export const quoteBuffer = 8_000;

export async function setState(db: Database, id: string, status: PaymentRow['status'], issue: string | null = null) {
  await db.query('UPDATE payment_attempts SET status = $2, issue = $3 WHERE id = $1', [id, status, issue]);
}

function transfers(receipt: TransactionReceipt, token: Address) {
  return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs.filter((log) => isAddressEqual(log.address, token)) });
}

function swapSpend(receipt: TransactionReceipt, payment: PaymentRow) {
  const received = transfers(receipt, tokens.cngn).filter(({ args }) => isAddressEqual(args.to, payment.payer))
    .reduce((sum, { args }) => sum + args.value, 0n);
  const spent = transfers(receipt, tokens.usdt).filter(({ args }) => isAddressEqual(args.from, payment.payer))
    .reduce((sum, { args }) => sum + args.value, 0n);
  const quote = storedQuote.parse(payment.quote);
  if (received !== BigInt(payment.amount) || spent !== BigInt(quote.quote.takerPays) || spent > BigInt(payment.cap)) {
    throw new NeedsReview('The confirmed Textile swap did not match the authorized amounts. Review it before proceeding.');
  }
  return spent.toString();
}

function verifyPayout(receipt: TransactionReceipt, payment: PaymentRow) {
  const sent = transfers(receipt, tokens.cngn).filter(({ args }) => isAddressEqual(args.from, payment.payer));
  if (sent.length !== 1 || !isAddressEqual(sent[0].args.to, payment.recipient) || sent[0].args.value !== BigInt(payment.amount)) {
    throw new NeedsReview('The confirmed payout does not contain the exact contractor transfer. Review it before retrying.');
  }
}

export async function recordOutcome(db: Database, job: PaymentRow, step: Step, hash: Hex, outcome: 'confirmed' | 'reverted' | 'expired', receipt?: TransactionReceipt) {
  let spent: string | null = null;
  let issue: string | null = null;
  if (outcome === 'confirmed' && receipt) {
    try {
      if (step === 'swap') spent = swapSpend(receipt, job);
      if (step === 'payout') verifyPayout(receipt, job);
    } catch (error) {
      if (!(error instanceof NeedsReview)) throw error;
      issue = error.message;
    }
  }

  if (issue) {
    await setState(db, job.id, 'review', issue);
  } else if (outcome === 'reverted') {
    await setState(db, job.id, 'paused', `The Celo ${step} transaction reverted. Review it before retrying.`);
  } else if (outcome === 'expired') {
    await db.query("UPDATE payment_attempts SET status = 'queued', quote = NULL, quote_id = NULL, quote_expires_at = NULL WHERE id = $1", [job.id]);
  } else if (step === 'swap') {
    await db.query("UPDATE payment_attempts SET status = 'swapped', swap_hash = $2, spent = $3, issue = NULL WHERE id = $1",
      [job.id, hash, spent]);
  } else if (step === 'payout') {
    await db.query("UPDATE payment_attempts SET status = 'paid', payout_hash = $2, paid_at = clock_timestamp(), receipt_token = $3, issue = NULL WHERE id = $1",
      [job.id, hash, randomBytes(24).toString('hex')]);
  }
}

async function finishTransaction(db: Database, job: PaymentRow, tx: TransactionRow, outcome: 'confirmed' | 'reverted' | 'expired', receipt?: TransactionReceipt) {
  await db.query('BEGIN');
  try {
    await db.query('UPDATE payment_transactions SET result = $2, raw = NULL WHERE hash = $1', [tx.hash, outcome]);
    await recordOutcome(db, job, tx.step, tx.hash, outcome, receipt);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function broadcast(db: Database, job: PaymentRow, tx: TransactionRow, worker: Worker) {
  if (!tx.raw) throw new NeedsReview('The signed Celo transaction is missing.');
  if (tx.send_before && tx.send_before.getTime() <= Date.now()) return;
  await db.query(`UPDATE payment_transactions SET broadcast_at = COALESCE(broadcast_at, clock_timestamp())
    WHERE hash = $1 AND result IS NULL`, [tx.hash]);
  let hash: Hex;
  try {
    hash = await worker.client.sendRawTransaction({ serializedTransaction: tx.raw });
  } catch {
    // The RPC may have accepted the transaction before returning an error.
    return;
  }
  if (hash !== tx.hash) throw new NeedsReview('The RPC returned an unexpected transaction hash.');
  if (tx.step === 'swap') await tryReport(db, job, tx.hash, worker.fetcher);
}

export async function tryReport(db: Database, job: PaymentRow, hash: Hex, fetcher?: typeof fetch) {
  try {
    await reportSwap(storedQuote.parse(job.quote), hash, fetcher);
  } catch {
    return;
  }
  await db.query('UPDATE payment_attempts SET report_pending = false WHERE id = $1 AND quote_id = $2', [job.id, job.quote_id]);
}

async function reconcile(db: Database, job: PaymentRow, tx: TransactionRow, worker: Worker) {
  const { client, code } = worker;
  const receipt = await client.getTransactionReceipt({ hash: tx.hash }).catch((error: unknown) => {
    if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
    return undefined;
  });
  if (receipt) {
    if (await client.getBlockNumber({ cacheTime: 0 }) - receipt.blockNumber + 1n < confirmations) return;
    const onchain = await client.getTransaction({ hash: tx.hash });
    if (!isAddressEqual(receipt.from, job.payer) || !onchain.to || !isAddressEqual(onchain.to, tx.target) ||
        onchain.input.toLowerCase() !== tx.data.toLowerCase() || !hasTag(onchain.input, code) || onchain.value !== 0n ||
        BigInt(onchain.nonce) !== BigInt(tx.nonce)) {
      throw new NeedsReview('The confirmed Celo transaction does not match the recorded transaction.');
    }
    await finishTransaction(db, job, tx, receipt.status === 'success' ? 'confirmed' : 'reverted', receipt);
    if (tx.step === 'swap' && job.report_pending) await tryReport(db, job, tx.hash, worker.fetcher);
    return;
  }

  const known = await client.getTransaction({ hash: tx.hash }).catch((error: unknown) => {
    if (!(error instanceof TransactionNotFoundError)) throw error;
    return undefined;
  });
  if (known) {
    if (tx.step === 'swap' && job.report_pending) await tryReport(db, job, tx.hash, worker.fetcher);
    return;
  }
  if (await client.getTransactionCount({ address: job.payer, blockTag: 'latest' }) > Number(tx.nonce)) {
    throw new NeedsReview('The payer nonce was consumed and the expected receipt is missing. Check the recorded hash on Celo.');
  }
  if (tx.send_before && tx.send_before.getTime() <= Date.now()) {
    if (!tx.broadcast_at) return finishTransaction(db, job, tx, 'expired');
    throw new NeedsReview('The quote expired after a broadcast attempt. Check the recorded hash before moving funds.');
  }
  await broadcast(db, job, tx, worker);
}

async function stage(db: Database, job: PaymentRow, worker: Worker, step: Step, target: Address, callData: Hex, deadline?: number) {
  const { client, account, code } = worker;
  if (deadline !== undefined && deadline - Date.now() < quoteBuffer) throw new QuoteUnavailable('The quote expired before the next transaction could be sent.');
  const data = tagged(callData, code);
  await client.call({ account: account.address, to: target, data });
  const [latest, pending] = await Promise.all([
    client.getTransactionCount({ address: account.address, blockTag: 'latest' }),
    client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
  ]);
  if (latest !== pending) throw new QuoteUnavailable('The payer wallet has another pending Celo transaction.');
  const prepared = await client.prepareTransactionRequest({
    account, chain: celo, type: 'eip1559', to: target, data, value: 0n, nonce: latest,
  });
  const raw = await account.signTransaction({
    type: 'eip1559', chainId: celo.id, gas: prepared.gas, maxFeePerGas: prepared.maxFeePerGas,
    maxPriorityFeePerGas: prepared.maxPriorityFeePerGas, to: target, data, nonce: latest, value: 0n,
  });
  const hash = keccak256(raw);
  const sendBefore = deadline === undefined ? null : new Date(deadline - quoteBuffer);
  await db.query('BEGIN');
  try {
    await db.query(`INSERT INTO payment_transactions (hash, attempt_id, step, nonce, target, data, raw, send_before)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [hash, job.id, step, latest, target.toLowerCase(), data, raw, sendBefore]);
    if (step === 'swap') await db.query('UPDATE payment_attempts SET report_pending = true WHERE id = $1', [job.id]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  await broadcast(db, job, {
    hash, attempt_id: job.id, step, nonce: String(latest), target, data, raw,
    send_before: sendBefore, broadcast_at: null, result: null,
  }, worker);
}

export async function verifyApproval(job: PaymentRow, payer: Address) {
  const { workspaceId, approver } = workspaceConfig();
  const valid = await verifyTypedData({
    ...approvalData(workspaceId, { id: job.invoice_id, amount: job.amount, recipient: job.recipient, version: job.invoice_version },
      job.payer, job.cap, Math.floor(job.expires_at.getTime() / 1000)),
    address: approver, signature: job.signature,
  });
  if (!valid || !isAddressEqual(job.payer, payer) || isAddressEqual(job.recipient, payer)) {
    throw new NeedsReview('The signed agency approval could not be verified.');
  }
}

export async function saveQuote(db: Database, job: PaymentRow, quote: FirmQuote, code: string) {
  const checked = validateQuote(quote, job, job.payer, code);
  if (!Number.isSafeInteger(checked.latestDeadline) || checked.latestDeadline > job.expires_at.getTime()) {
    throw new QuoteUnavailable('The signed Textile order outlasts your agency approval. Sign a new approval to continue.');
  }
  if (checked.expiresAt - Date.now() < quoteBuffer) throw new QuoteUnavailable('Textile returned a quote too close to expiry.');
  await db.query(`UPDATE payment_attempts SET status = 'quoted', quote = $2, quote_id = $3, quote_expires_at = $4,
    issue = NULL, report_pending = false WHERE id = $1`, [job.id, quote, quote.rfqId, quote.quote.expiresAt]);
}

export async function nextCall(job: PaymentRow, client: Chain, code: string) {
  if (job.swap_hash) {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [job.recipient, BigInt(job.amount)] });
    return { step: 'payout', target: tokens.cngn, data: tagged(data, code), deadline: undefined } as const;
  }
  const existing = storedQuote.safeParse(job.quote);
  if (!existing.success) throw new QuoteUnavailable('Request a firm Textile quote before conversion.');
  const quote = validateQuote(existing.data, job, job.payer, code);
  if (!Number.isSafeInteger(quote.latestDeadline) || quote.latestDeadline > job.expires_at.getTime()) {
    throw new QuoteUnavailable('The signed Textile order outlasts your agency approval. Sign a new approval to continue.');
  }
  const deadline = Math.min(job.expires_at.getTime(), quote.expiresAt);
  if (deadline - Date.now() < quoteBuffer) throw new QuoteUnavailable('The Textile quote expired. Request a fresh quote.');
  const [allowance, balance] = await Promise.all([
    client.readContract({ address: tokens.usdt, abi: erc20Abi, functionName: 'allowance', args: [job.payer, reactor] }),
    client.readContract({ address: tokens.usdt, abi: erc20Abi, functionName: 'balanceOf', args: [job.payer] }),
  ]);
  if (balance < quote.cost) throw new QuoteUnavailable('The payer wallet has insufficient USD₮ for this quote.');
  if (allowance === quote.cost) return { step: 'swap', target: reactor, data: quote.data, deadline } as const;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [reactor, allowance === 0n ? quote.cost : 0n] });
  return { step: allowance === 0n ? 'approve' : 'reset', target: tokens.usdt, data: tagged(data, code), deadline } as const;
}

async function advance(db: Database, job: PaymentRow, worker: Worker) {
  await verifyApproval(job, worker.account.address);
  const pending = await pendingTransaction(db, job.id);
  if (pending) return reconcile(db, job, pending, worker);

  if (job.swap_hash && job.report_pending) await tryReport(db, job, job.swap_hash, worker.fetcher);
  if (!job.swap_hash) {
    if (job.expires_at.getTime() <= Date.now()) throw new QuoteUnavailable('The USD₮ approval expired before conversion.');
    if (job.status === 'queued' || !job.quote_expires_at || job.quote_expires_at.getTime() - Date.now() < quoteBuffer) {
      return saveQuote(db, job, await requestQuote(job.amount, worker.account, worker.fetcher), worker.code);
    }
  }
  const call = await nextCall(job, worker.client, worker.code);
  return stage(db, job, worker, call.step, call.target, call.data, call.deadline);
}

export async function processPayment(db: Database, worker: Worker) {
  const payer = worker.account.address.toLowerCase();
  const wallet = await db.query("SELECT 1 FROM wallet_intents WHERE payer = $1 AND (result IS NULL OR (result = 'review' AND attempt_id IS NOT NULL)) LIMIT 1", [payer]);
  if (wallet.rowCount) return false;
  const walletPayout = await db.query(`${paymentSelect}
    WHERE a.payer = $1 AND p.execution = 'wallet' AND (p.status = 'review' OR (p.swap_hash IS NOT NULL AND p.status <> 'paid')) LIMIT 1`, [payer]);
  if (walletPayout.rowCount) return false;
  const blocked = await db.query(`${paymentSelect} WHERE a.payer = $1 AND p.status = 'review'
    AND EXISTS (SELECT 1 FROM payment_transactions t WHERE t.attempt_id = p.id AND t.result IS NULL) LIMIT 1`,
    [payer]);
  if (blocked.rowCount) return false;
  const { rows } = await db.query<PaymentRow>(`${paymentSelect}
    WHERE a.payer = $1 AND p.execution = 'worker' AND p.status IN ('queued', 'quoted', 'swapped')
    ORDER BY EXISTS (SELECT 1 FROM payment_transactions t WHERE t.attempt_id = p.id AND t.result IS NULL) DESC,
      (p.status = 'swapped') DESC, p.requested_at LIMIT 1`, [payer]);
  const job = rows[0];
  if (!job) return false;
  try {
    await advance(db, job, worker);
  } catch (error) {
    const pending = await pendingTransaction(db, job.id);
    if (error instanceof NeedsReview) {
      await setState(db, job.id, 'review', error.message);
    } else if (!pending) {
      await setState(db, job.id, 'paused', error instanceof QuoteUnavailable ? error.message : 'The worker could not complete this step. Check the payer balance and try again.');
    } else {
      console.error('SettleNG is reconciling Celo transaction', pending.hash, error instanceof Error ? error.name : 'UnknownError');
    }
  }
  return true;
}
