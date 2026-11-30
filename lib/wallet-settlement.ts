import { randomUUID } from 'node:crypto';
import {
  formatEther, isAddressEqual, numberToHex, TransactionNotFoundError, TransactionReceiptNotFoundError,
  verifyTypedData, type Address, type Hex,
} from 'viem';
import { celo } from 'viem/chains';
import { z } from 'zod';
import { celoClient, getAttributionCode, hasTag } from './chain';
import { workspaceConfig } from './config';
import { latestPayment, paymentSelect, pendingWalletIntent, pool, transaction, type Database, type PaymentRow, type WalletIntent, type WalletStep } from './db';
import { confirmations, NeedsReview, nextCall, quoteBuffer, recordOutcome, saveQuote, setState, tryReport, verifyApproval, type Chain } from './settlement';
import { QuoteUnavailable, requestQuoteForPayer, textileProof } from './textile';
import { textileProofData } from './textile-proof';
import { lockPayer, WorkspaceError } from './workspace-data';

export const walletPlanInput = z.object({ step: z.enum(['reset', 'approve', 'swap', 'payout']), quoteId: z.string().max(128).nullable() });
export const walletHash = z.string().regex(/^0x[\da-f]{64}$/i, 'Enter a Celo transaction hash.').transform((hash) => hash.toLowerCase() as Hex);

async function walletPayment(db: Database, id: string) {
  const job = await latestPayment(db, id);
  if (!job || job.execution !== 'wallet') throw new WorkspaceError('This invoice needs a browser-wallet approval.');
  await verifyApproval(job, workspaceConfig().payer);
  return job;
}

async function withPayment<T>(id: string, run: (db: Database, job: PaymentRow) => Promise<T>) {
  const { payer } = workspaceConfig();
  return transaction(async (db) => {
    await lockPayer(db, payer);
    await db.query('SELECT id FROM invoices WHERE id = $1 FOR UPDATE', [id]);
    return run(db, await walletPayment(db, id));
  });
}

export async function checkChain(client: Chain) {
  if (await client.getChainId() !== celo.id) throw new WorkspaceError('SettleNG could not confirm the Celo mainnet connection.', 503);
}

async function checkQuoteRequest(db: Database, job: PaymentRow) {
  if (!['queued', 'quoted'].includes(job.status) || job.swap_hash || await pendingWalletIntent(db, job.id)) {
    throw new WorkspaceError('This invoice is not ready for a new quote.');
  }
  if (job.expires_at.getTime() - Date.now() < quoteBuffer) throw new QuoteUnavailable('The USD₮ approval expired. Sign a new approval.');
}

export async function quoteForWallet(id: string, proof: z.infer<typeof textileProof>, fetcher = fetch) {
  const job = await walletPayment(pool(), id);
  if (Math.abs(Date.now() - proof.issuedAt) >= 60_000 || !await verifyTypedData({
    ...textileProofData(job.payer, proof.nonce, proof.issuedAt), address: job.payer, signature: proof.signature,
  })) throw new WorkspaceError('Sign a fresh Textile proof with the configured payer wallet.', 400);
  const code = getAttributionCode();
  const problem = await withPayment(id, async (db, current) => {
    if (current.id !== job.id) throw new WorkspaceError('The invoice approval changed. Reload before requesting a quote.');
    try {
      await checkQuoteRequest(db, current);
    } catch (error) {
      if (!(error instanceof QuoteUnavailable)) throw error;
      await setState(db, current.id, 'paused', error.message);
      return error;
    }
  });
  if (problem) throw problem;
  let quote: Awaited<ReturnType<typeof requestQuoteForPayer>> | undefined;
  let issue: string | undefined;
  try {
    quote = await requestQuoteForPayer(job.amount, job.payer, proof, fetcher);
  } catch (error) {
    issue = error instanceof QuoteUnavailable ? error.message : 'Textile could not provide a firm quote. Try again shortly.';
  }
  const failure = await withPayment(id, async (db, current) => {
    if (current.id !== job.id) throw new WorkspaceError('The invoice approval changed while Textile was quoting.');
    try {
      await checkQuoteRequest(db, current);
      if (current.quote_id && current.quote_id !== job.quote_id &&
          current.quote_expires_at && current.quote_expires_at.getTime() - Date.now() >= quoteBuffer) return;
      if (!quote) throw new QuoteUnavailable(issue);
      await saveQuote(db, current, quote, code);
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      const message = error instanceof QuoteUnavailable ? error.message : 'The Textile order could not be validated.';
      await setState(db, current.id, 'paused', message);
      return new QuoteUnavailable(message);
    }
  });
  if (failure) throw failure;
}

async function checkWalletAvailable(db: Database, job: PaymentRow) {
  const registration = await db.query("SELECT 1 FROM wallet_intents WHERE payer = $1 AND step = 'register' AND result IS NULL", [job.payer]);
  if (registration.rowCount) throw new WorkspaceError('Check the pending agent registration in Agent settings before settling the invoice.');
  const { rowCount } = await db.query(`${paymentSelect}
    WHERE a.payer = $1 AND (
      p.status = 'review'
      OR EXISTS (SELECT 1 FROM wallet_intents w WHERE w.attempt_id = p.id AND w.result IS NULL)
      OR EXISTS (SELECT 1 FROM payment_transactions t WHERE t.attempt_id = p.id AND t.result IS NULL)
      OR (p.id <> $2 AND p.swap_hash IS NOT NULL AND p.status <> 'paid')
    ) LIMIT 1`, [job.payer, job.id]);
  if (rowCount) throw new WorkspaceError('Resolve the payer wallet’s current payment before sending another transaction.');
}

export async function reserveWalletTransaction(
  db: Database, client: Chain, payer: Address, call: { step: WalletStep; target: Address; data: Hex },
  attemptId: string | null, sendBefore: number | null,
) {
  if (!hasTag(call.data, getAttributionCode())) throw new WorkspaceError('The Celo attribution tag is missing from the transaction.');
  const block = await client.getBlockNumber({ cacheTime: 0 });
  const [nonce, pending] = await Promise.all([
    client.getTransactionCount({ address: payer, blockNumber: block }),
    client.getTransactionCount({ address: payer, blockTag: 'pending' }),
  ]);
  if (nonce !== pending) throw new WorkspaceError('The payer wallet has another Celo transaction in progress. Wait for it to confirm.');
  if (sendBefore !== null && sendBefore <= Date.now()) throw new QuoteUnavailable('The Textile quote expired. Request a fresh quote.');
  const reservation = randomUUID();
  await db.query(`INSERT INTO wallet_intents (id, attempt_id, payer, step, nonce, start_block, target, data)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [reservation, attemptId, payer, call.step, nonce, block.toString(), call.target.toLowerCase(), call.data]);
  return { reservation, sendBefore, request: {
    from: payer, to: call.target, data: call.data, value: '0x0' as Hex, nonce: numberToHex(nonce), chainId: numberToHex(celo.id),
  } };
}

export async function planWalletCall(
  id: string, expected?: z.infer<typeof walletPlanInput>, client: Chain = celoClient(),
) {
  const code = getAttributionCode();
  const result = await withPayment(id, async (db, job) => {
    if (!(job.status === 'quoted' || job.status === 'swapped')) throw new WorkspaceError('Refresh the invoice before preparing a transaction.');
    await checkWalletAvailable(db, job);
    await checkChain(client);
    try {
      const call = await nextCall(job, client, code);
      const quoteId = call.step === 'payout' ? null : job.quote_id;
      if (expected && (expected.step !== call.step || expected.quoteId !== quoteId)) {
        throw new WorkspaceError('The next transaction changed. Review it before signing.');
      }
      const params = { account: job.payer, to: call.target, data: call.data, value: 0n };
      const [simulation, gas, fees, balance] = await Promise.all([
        client.call(params), client.estimateGas(params), client.estimateFeesPerGas(), client.getBalance({ address: job.payer }),
      ]).catch(() => { throw new QuoteUnavailable('The next Celo transaction did not pass simulation. Check the wallet balance and retry.'); });
      if (call.step !== 'swap' && simulation.data && simulation.data.length === 66 && BigInt(simulation.data) === 0n) {
        throw new QuoteUnavailable('The Celo token contract declined the simulated transaction.');
      }
      const estimatedFee = gas * fees.maxFeePerGas;
      if (balance < estimatedFee) throw new QuoteUnavailable('The payer wallet needs more CELO for the next transaction.');
      const plan = { step: call.step, quoteId, fee: formatEther(estimatedFee) };
      if (!expected) return { plan };

      const sendBefore = call.deadline === undefined ? null : call.deadline - quoteBuffer;
      const reservation = await reserveWalletTransaction(db, client, job.payer, call, job.id, sendBefore);
      if (call.step === 'swap') await db.query('UPDATE payment_attempts SET report_pending = true WHERE id = $1', [job.id]);
      return { plan, ...reservation };
    } catch (error) {
      if (!(error instanceof QuoteUnavailable)) throw error;
      await setState(db, job.id, 'paused', error.message);
      return { error };
    }
  });
  if ('error' in result) throw result.error;
  return result;
}

export async function noteWalletHash(id: string, reservation: string, hash: Hex) {
  await transaction(async (db) => {
    const job = await walletPayment(db, id);
    await db.query('UPDATE wallet_intents SET hash = $3 WHERE attempt_id = $1 AND id = $2 AND result IS NULL AND hash IS NULL',
      [job.id, reservation, hash]);
  });
}

export async function rejectWalletCall(id: string, reservation: string, client: Chain = celoClient()) {
  await withPayment(id, async (db, job) => {
    const intent = await pendingWalletIntent(db, job.id);
    if (!intent || intent.id !== reservation || intent.hash) return;
    await checkChain(client);
    const nonce = await client.getTransactionCount({ address: job.payer, blockTag: 'pending' });
    if (nonce !== Number(intent.nonce)) throw new WorkspaceError('Celo shows activity on this nonce. Check the transaction before trying again.');
    const rejected = await db.query("UPDATE wallet_intents SET result = 'rejected' WHERE id = $1 AND hash IS NULL AND result IS NULL", [intent.id]);
    if (rejected.rowCount && intent.step === 'swap') await db.query('UPDATE payment_attempts SET report_pending = false WHERE id = $1', [job.id]);
  });
}

export type ChainTransaction = Awaited<ReturnType<Chain['getTransaction']>>;

export function matchesIntent(tx: ChainTransaction, intent: WalletIntent<WalletStep>) {
  return tx.to && isAddressEqual(tx.to, intent.target) && isAddressEqual(tx.from, intent.payer) &&
    tx.input.toLowerCase() === intent.data.toLowerCase() && tx.nonce === Number(intent.nonce) && tx.value === 0n;
}

export async function transactionAtNonce(client: Chain, intent: WalletIntent<WalletStep>, head: bigint) {
  let start = BigInt(intent.start_block);
  let end = head - confirmations + 1n;
  const used = async (blockNumber: bigint) => await client.getTransactionCount({ address: intent.payer, blockNumber }) > Number(intent.nonce);
  if (end < start || !await used(end)) return;

  // Find the first confirmed block that consumed the reserved nonce.
  while (start < end) {
    const middle = (start + end) / 2n;
    if (await used(middle)) end = middle;
    else start = middle + 1n;
  }
  const block = await client.getBlock({ blockNumber: start, includeTransactions: true });
  const tx = block.transactions.find((candidate) => candidate.nonce === Number(intent.nonce) && isAddressEqual(candidate.from, intent.payer));
  if (!tx) throw new NeedsReview('Celo consumed the payer nonce without a matching transaction. Review the payer wallet before continuing.');
  return tx;
}

export async function reconcileWalletCall(id: string, hash?: Hex, client: Chain = celoClient(), fetcher?: typeof fetch) {
  const report = await withPayment(id, async (db, job) => {
    const intent = await pendingWalletIntent(db, job.id);
    if (!intent) return job.swap_hash && job.report_pending ? { job, hash: job.swap_hash } : undefined;
    await checkChain(client);
    const head = await client.getBlockNumber({ cacheTime: 0 });
    try {
      const candidate = hash ?? intent.hash;
      const hinted = candidate && await client.getTransaction({ hash: candidate }).catch((error: unknown) => {
        if (!(error instanceof TransactionNotFoundError)) throw error;
      });
      const matchingHint = hinted && matchesIntent(hinted, intent) ? hinted : undefined;
      const tx = matchingHint?.blockNumber != null ? matchingHint : await transactionAtNonce(client, intent, head);
      if (!tx) {
        if (!matchingHint) return;
        if (matchingHint.hash !== intent.hash) await db.query('UPDATE wallet_intents SET hash = $2 WHERE id = $1', [intent.id, matchingHint.hash]);
        return intent.step === 'swap' && job.report_pending ? { job, hash: matchingHint.hash } : undefined;
      }
      if (!matchesIntent(tx, intent)) {
        await db.query('UPDATE wallet_intents SET hash = $2 WHERE id = $1', [intent.id, tx.hash]);
        throw new NeedsReview(`Celo used the reserved nonce for a different transaction (${tx.hash}). Check the payer wallet before retrying.`);
      }
      const receipt = await client.getTransactionReceipt({ hash: tx.hash }).catch((error: unknown) => {
        if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
      });
      if (!receipt || head - receipt.blockNumber + 1n < confirmations) {
        if (tx.hash !== intent.hash) await db.query('UPDATE wallet_intents SET hash = $2 WHERE id = $1', [intent.id, tx.hash]);
        return intent.step === 'swap' && job.report_pending ? { job, hash: tx.hash } : undefined;
      }
      if (receipt.blockNumber < BigInt(intent.start_block) || !isAddressEqual(receipt.from, job.payer)) {
        throw new NeedsReview('The receipt does not match the reserved wallet transaction.');
      }
      const outcome = receipt.status === 'success' ? 'confirmed' : 'reverted';
      await db.query('UPDATE wallet_intents SET hash = $2, result = $3 WHERE id = $1', [intent.id, tx.hash, outcome]);
      await recordOutcome(db, job, intent.step, tx.hash, outcome, receipt);
      return intent.step === 'swap' && job.report_pending ? { job, hash: tx.hash } : undefined;
    } catch (error) {
      if (!(error instanceof NeedsReview)) throw error;
      await db.query("UPDATE wallet_intents SET result = 'review' WHERE id = $1", [intent.id]);
      await setState(db, job.id, 'review', error.message);
    }
  });
  if (report) await tryReport(pool(), report.job, report.hash, fetcher);
}
