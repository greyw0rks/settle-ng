import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi, keccak256, parseAbiParameters,
  TransactionNotFoundError, TransactionReceiptNotFoundError,
  type Address, type Hex, type TransactionReceipt,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { approvalData } from '../lib/approval';
import { hasTag, reactor, tokens } from '../lib/chain';
import { latestPayment, pendingTransaction, type Database } from '../lib/db';
import { processPayment, type Worker } from '../lib/settlement';
import { storedQuote, textileOrderAbi, validateQuote } from '../lib/textile';

const payer = privateKeyToAccount(generatePrivateKey());
const approver = privateKeyToAccount(generatePrivateKey());
const recipient = '0x1111111111111111111111111111111111111111';
const maker = '0x2222222222222222222222222222222222222222';
const feeCollector = '0x3333333333333333333333333333333333333333';
const workspaceId = `0x${'aa'.repeat(32)}` as Hex;
const code = 'settleng_test';
const amount = '50000000123';
const cost = '34006800';
const baseCost = 34_000_000n;
const fee = 6_800n;

function fixture() {
  const deadline = Math.floor(Date.now() / 1000) + 55;
  const { reactorAbi, limitOrder } = textileOrderAbi;
  const order = encodeAbiParameters(limitOrder, [{
    info: { reactor, swapper: maker, nonce: 100n, deadline: BigInt(deadline), additionalValidationContract: maker, additionalValidationData: '0x' },
    input: { token: tokens.cngn, amount: BigInt(amount), maxAmount: BigInt(amount) },
    outputs: [{ token: tokens.usdt, amount: baseCost, recipient: maker }],
  }]);
  return storedQuote.parse({
    status: 'quoted', rfqId: 'rfq-test', claimToken: 'test-claim',
    quote: {
      buyAmount: amount, takerPays: cost, feeAmount: fee.toString(), reactor, spender: reactor, taker: payer.address,
      orderDeadline: new Date(deadline * 1000).toISOString(), expiresAt: new Date((deadline - 3) * 1000).toISOString(),
    },
    transactions: {
      approval: { to: tokens.usdt, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [reactor, BigInt(cost)] }), value: '0', chainId: celo.id },
      swap: { to: reactor, data: encodeFunctionData({ abi: reactorAbi, functionName: 'executeBatch', args: [[{ order, sig: '0xabcd' }]] }), value: '0', chainId: celo.id },
    },
  });
}

function transfer(token: Address, from: Address, to: Address, value: bigint) {
  return {
    address: token,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }),
    data: encodeAbiParameters(parseAbiParameters('uint256'), [value]),
  };
}

async function context(cap = '40000000') {
  process.env.WORKSPACE_ID = workspaceId;
  process.env.PAYER_ADDRESS = payer.address;
  process.env.APPROVER_ADDRESS = approver.address;
  const sql = await PGlite.create();
  await sql.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const db = sql as unknown as Database;
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const signature = await approver.signTypedData(approvalData(workspaceId, { id: '1', recipient, amount }, payer.address, cap, expiry));
  await sql.query('INSERT INTO invoices (reference, description, recipient, amount) VALUES ($1,$2,$3,$4)', ['INV-001', 'Retainer', recipient, amount]);
  await sql.query('INSERT INTO approvals (invoice_id,payer,recipient,amount,cap,expires_at,signature) VALUES (1,$1,$2,$3,$4,$5,$6)',
    [payer.address.toLowerCase(), recipient, amount, cap, new Date(expiry * 1000), signature]);
  await sql.exec('INSERT INTO payment_attempts (approval_id) VALUES (1)');
  const chainState = {
    known: new Map<Hex, { to: Address; input: Hex; nonce: number; value: bigint }>(),
    receipts: new Map<Hex, TransactionReceipt>(),
    sends: [] as Hex[],
    allowance: 0n,
    nonce: 0,
    timeoutAfterAccept: false,
    reports: 0,
  };
  const quote = fixture();
  const client = {
    call: async () => ({}),
    readContract: async ({ functionName }: { functionName: string }) => functionName === 'balanceOf' ? 100_000_000n : chainState.allowance,
    prepareTransactionRequest: async () => ({ gas: 200_000n, maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 100n }),
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const receipt = chainState.receipts.get(hash);
      if (!receipt) throw new TransactionReceiptNotFoundError({ hash });
      return receipt;
    },
    getTransaction: async ({ hash }: { hash: Hex }) => {
      const tx = chainState.known.get(hash);
      if (!tx) throw new TransactionNotFoundError({ hash });
      return tx;
    },
    getTransactionCount: async () => chainState.nonce,
    getBlockNumber: async () => 120n,
    sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
      const hash = keccak256(serializedTransaction);
      const journal = await pendingTransaction(db, '1');
      assert.equal(journal.hash, hash);
      assert.equal(journal.raw, serializedTransaction);
      assert.ok(journal.broadcast_at);
      assert.ok(hasTag(journal.data, code));
      chainState.sends.push(hash);
      chainState.known.set(hash, { to: journal.target, input: journal.data, nonce: Number(journal.nonce), value: 0n });
      if (chainState.timeoutAfterAccept) throw new Error('RPC response lost after accepting the transaction');
      return hash;
    },
  } as unknown as Worker['client'];
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/submit')) {
      chainState.reports++;
      assert.equal(new Headers(init?.headers).get('x-rfq-claim'), quote.claimToken);
      return Response.json({ data: { status: 'submitted' } });
    }
    const body = JSON.parse(String(init?.body));
    assert.equal(body.buyAmount, amount);
    assert.equal(body.taker, payer.address);
    assert.ok(body.takerProof.signature);
    return Response.json({ data: quote });
  };
  const worker: Worker = { client, account: payer, code, fetcher };
  async function mine(logs: ReturnType<typeof transfer>[], status: 'success' | 'reverted' = 'success') {
    const tx = await pendingTransaction(db, '1');
    chainState.nonce++;
    chainState.receipts.set(tx.hash, { from: payer.address, status, blockNumber: 118n, logs } as TransactionReceipt);
    return tx;
  }
  return { db, sql, worker, chainState, mine, quote };
}

test('rejects a firm quote above the signed cap before sending anything', async () => {
  const { db, sql, worker, chainState } = await context('33000000');
  try {
    await processPayment(db, worker);
    const payment = await latestPayment(db, '1');
    assert.equal(payment.status, 'paused');
    assert.match(payment.issue ?? '', /exceeds/);
    assert.deepEqual(chainState.sends, []);
  } finally { await sql.close(); }
});

test('prepares an exact allowance, reconciles an uncertain swap, and verifies one payout after restart', async () => {
  const { db, sql, worker, chainState, mine } = await context();
  try {
    await processPayment(db, worker);
    assert.equal((await latestPayment(db, '1')).status, 'quoted');
    await processPayment(db, worker);
    const approval = await mine([]);
    assert.equal(approval.step, 'approve');
    chainState.allowance = BigInt(cost);
    await processPayment(db, worker);

    chainState.timeoutAfterAccept = true;
    await processPayment(db, worker);
    const swap = await pendingTransaction(db, '1');
    assert.equal(swap.step, 'swap');
    assert.equal(chainState.sends.length, 2);
    await processPayment(db, worker);
    assert.equal(chainState.sends.length, 2);
    assert.equal(chainState.reports, 1);
    await mine([transfer(tokens.cngn, maker, payer.address, BigInt(amount)),
      transfer(tokens.usdt, payer.address, maker, baseCost), transfer(tokens.usdt, payer.address, feeCollector, fee)]);
    await processPayment(db, worker);
    assert.equal((await latestPayment(db, '1')).status, 'swapped');

    chainState.timeoutAfterAccept = false;
    await processPayment(db, { ...worker });
    const payout = await mine([transfer(tokens.cngn, payer.address, recipient, BigInt(amount))]);
    assert.equal(payout.step, 'payout');
    await processPayment(db, worker);
    const paid = await latestPayment(db, '1');
    assert.equal(paid.status, 'paid');
    assert.equal(paid.spent, cost);
    assert.equal(paid.swap_hash, swap.hash);
    assert.equal(paid.payout_hash, payout.hash);
    assert.match(paid.receipt_token ?? '', /^[0-9a-f]{48}$/);
    assert.equal(await processPayment(db, worker), false);
    assert.equal(chainState.sends.length, 3);
  } finally { await sql.close(); }
});

test('halts before payout when the confirmed swap delivers a different amount', async () => {
  const { db, sql, worker, chainState, mine } = await context();
  try {
    chainState.allowance = BigInt(cost);
    await processPayment(db, worker);
    await processPayment(db, worker);
    await mine([transfer(tokens.cngn, maker, payer.address, BigInt(amount) - 1n), transfer(tokens.usdt, payer.address, maker, BigInt(cost))]);
    await processPayment(db, worker);
    assert.equal((await latestPayment(db, '1')).status, 'review');
    assert.equal(await processPayment(db, worker), false);
    assert.equal(chainState.sends.length, 1);
  } finally { await sql.close(); }
});

test('validates the calldata against the signed corridor and exact amount', () => {
  const quote = fixture();
  const invoice = { amount, cap: '40000000' };
  assert.ok(hasTag(validateQuote(quote, invoice, payer.address, code).data, code));
  assert.throws(() => validateQuote(quote, { ...invoice, amount: '50000000000' }, payer.address, code), /invoice amount/);
  assert.throws(() => validateQuote({ ...quote, quote: { ...quote.quote, spender: maker } }, invoice, payer.address, code), /settlement contract/);
});
