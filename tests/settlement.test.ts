import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import {
  encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi, keccak256, parseAbiParameters, toHex,
  TransactionNotFoundError, TransactionReceiptNotFoundError,
  type Address, type Hex, type TransactionReceipt,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { approvalData } from '../lib/approval';
import { checkRegistration, prepareRegistration, publishedAgentId } from '../lib/agent-registration';
import { hasTag, reactor, registry, tagged, tokens } from '../lib/chain';
import { latestPayment, pendingTransaction, pendingWalletIntent, pool, type Database, type WalletIntent, type WalletStep } from '../lib/db';
import { identityAbi, registeredAgentId, registrationCall } from '../lib/identity';
import { verifyPaymentProof } from '../lib/payment-proof';
import { processPayment, type Worker } from '../lib/settlement';
import { planWalletCall, quoteForWallet, reconcileWalletCall, rejectWalletCall } from '../lib/wallet-settlement';
import { storedQuote, textileOrderAbi, validateQuote } from '../lib/textile';
import { textileProofData } from '../lib/textile-proof';
import { approveInvoice, readInvoice, reviseInvoice } from '../lib/workspace-data';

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
const origin = 'https://settleng.example';
const metadataUri = `${origin}/agent.json`;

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

async function context(cap = '40000000', execution = 'worker') {
  process.env.WORKSPACE_ID = workspaceId;
  process.env.PAYER_ADDRESS = payer.address;
  process.env.APPROVER_ADDRESS = approver.address;
  const sql = await PGlite.create();
  await sql.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const db = sql as unknown as Database;
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const version = execution === 'wallet' ? 1 : null;
  const signature = await approver.signTypedData(approvalData(workspaceId, { id: '1', recipient, amount, version }, payer.address, cap, expiry));
  await sql.query('INSERT INTO invoices (reference, description, recipient, amount) VALUES ($1,$2,$3,$4)', ['INV-001', 'Retainer', recipient, amount]);
  await sql.query('INSERT INTO approvals (invoice_id,payer,recipient,amount,cap,expires_at,signature,invoice_version) VALUES (1,$1,$2,$3,$4,$5,$6,$7)',
    [payer.address.toLowerCase(), recipient, amount, cap, new Date(expiry * 1000), signature, version]);
  await sql.query('INSERT INTO payment_attempts (approval_id, execution) VALUES (1, $1)', [execution]);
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
    assert.equal(body.taker.toLowerCase(), payer.address.toLowerCase());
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

test('verifies registration and recovers browser-wallet swap and payout without saved hashes', async () => {
  const { sql, worker, chainState } = await context('40000000', 'wallet');
  const socket = new PGLiteSocketServer({ db: sql, port: 0 });
  await socket.start();
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`;
  process.env.CELO_ATTRIBUTION_CODE = code;
  process.env.SETTLEMENT_MODE = 'wallet';
  const db = pool();
  let head = 120n;
  const mined = new Map<bigint, {
    hash: Hex; from: Address; to: Address; nonce: number; input: Hex; value: bigint; blockNumber: bigint;
  }>();
  const client = {
    ...worker.client,
    call: async ({ to }: { to: Address }) => to === registry ? { data: toHex(42n, { size: 32 }) } : {},
    readContract: async (call: Parameters<Worker['client']['readContract']>[0]) => {
      if (call.functionName === 'ownerOf') return payer.address;
      if (call.functionName === 'tokenURI') return metadataUri;
      return worker.client.readContract(call);
    },
    getChainId: async () => celo.id,
    getBlockNumber: async () => head,
    estimateGas: async () => 100_000n,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 1_000_000_000n }),
    getBalance: async () => 1_000_000_000_000_000_000n,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ transactions: [mined.get(blockNumber)] }),
    getTransactionCount: async ({ blockNumber }: { blockNumber?: bigint }) =>
      [...mined.keys()].filter((block) => blockNumber === undefined || block <= blockNumber).length,
  } as unknown as Worker['client'];
  function confirm(intent: WalletIntent<WalletStep>, logs: (ReturnType<typeof transfer> | ReturnType<typeof registrationLog>)[]) {
    const hash = keccak256(`0x0${intent.nonce}`);
    const blockNumber = ++head;
    mined.set(blockNumber, {
      hash, from: payer.address, to: intent.target, nonce: Number(intent.nonce), input: intent.data, value: 0n, blockNumber,
    });
    chainState.receipts.set(hash, { from: payer.address, status: 'success', blockNumber, logs } as TransactionReceipt);
    return hash;
  }
  try {
    const original = await readInvoice('1');
    const expiresAt = Math.floor(Date.now() / 1000) + 3_500;
    const cap = '40000000';
    const obsolete = await approver.signTypedData(approvalData(workspaceId, original.invoice, payer.address, cap, expiresAt));
    await reviseInvoice('1', { recipient: maker, amount, version: 1 });
    await reviseInvoice('1', { recipient, amount, version: 2 });
    const changed = await readInvoice('1');
    assert.equal(changed.invoice.version, 3);
    assert.equal(changed.payment, null);
    await assert.rejects(approveInvoice('1', { cap, expiresAt, signature: obsolete }), /configured agency wallet/);
    const nonce = `0x${'ab'.repeat(32)}` as Hex;
    const issuedAt = Date.now();
    const proof = await payer.signTypedData(textileProofData(payer.address, nonce, issuedAt));
    const lowCap = '33000000';
    const lowSignature = await approver.signTypedData(approvalData(workspaceId, changed.invoice, payer.address, lowCap, expiresAt));
    await approveInvoice('1', { cap: lowCap, expiresAt, signature: lowSignature });
    await assert.rejects(quoteForWallet('1', { nonce, issuedAt, signature: proof }, worker.fetcher), /exceeds/);
    assert.equal((await readInvoice('1')).payment?.status, 'paused');

    const signature = await approver.signTypedData(approvalData(workspaceId, changed.invoice, payer.address, cap, expiresAt));
    await approveInvoice('1', { cap, expiresAt, signature });
    await quoteForWallet('1', { nonce, issuedAt, signature: proof }, worker.fetcher);
    const current = (await readInvoice('1')).payment!;
    assert.equal(current.quoteCost, cost);
    assert.equal(current.execution, 'wallet');

    const payerAddress = payer.address.toLowerCase() as Address;
    const registration = await prepareRegistration(payerAddress, origin, true, client);
    assert.ok('request' in registration && registration.request && hasTag(registration.request.data, code));
    assert.equal(registration.fee, '0.0001');
    await assert.rejects(planWalletCall('1', undefined, client), /pending agent registration/);
    const { rows: [agentIntent] } = await db.query<WalletIntent<'register'>>("SELECT * FROM wallet_intents WHERE step = 'register'");
    const registrationHash = confirm(agentIntent, [registrationLog()]);
    assert.equal((await checkRegistration(payerAddress, origin, undefined, client)).status, 'pending');
    head++;
    assert.deepEqual(await checkRegistration(payerAddress, origin, undefined, client), {
      status: 'registered', hash: registrationHash, agentId: '42',
    });
    assert.equal(await publishedAgentId(payerAddress), '42');
    await assert.rejects(prepareRegistration(payerAddress, origin, true, client), /already has a verified registration/);
    await db.query("UPDATE payment_attempts SET quote = jsonb_set(quote, '{quote,expiresAt}', to_jsonb($2::text)) WHERE id = $1",
      [current.id, new Date(Date.now() - 1_000).toISOString()]);
    await assert.rejects(planWalletCall('1', undefined, client), /expired/);
    assert.equal((await readInvoice('1')).payment?.status, 'paused');
    assert.equal(await pendingWalletIntent(db, current.id), undefined);
    await db.query("UPDATE payment_attempts SET status = 'queued' WHERE id = $1", [current.id]);
    await quoteForWallet('1', { nonce, issuedAt, signature: proof }, worker.fetcher);

    const allowance = (await planWalletCall('1', undefined, client)).plan!;
    assert.equal(allowance.step, 'approve');
    assert.equal(allowance.fee, '0.0001');
    const attempt = await planWalletCall('1', allowance, client);
    assert.ok('reservation' in attempt);
    const staged = await pendingWalletIntent(db, current.id);
    assert.equal(staged.id, attempt.reservation);
    assert.ok(hasTag(staged.data, code));
    await rejectWalletCall('1', attempt.reservation!, client);
    assert.equal(await pendingWalletIntent(db, current.id), undefined);

    chainState.allowance = BigInt(cost);
    const swap = (await planWalletCall('1', undefined, client)).plan!;
    await planWalletCall('1', swap, client);
    const swapHash = confirm(await pendingWalletIntent(db, current.id),
      [transfer(tokens.cngn, maker, payer.address, BigInt(amount)), transfer(tokens.usdt, payer.address, maker, BigInt(cost))]);
    await reconcileWalletCall('1', undefined, client, worker.fetcher);
    assert.equal((await readInvoice('1')).payment?.swapHash, null);
    head++;
    await reconcileWalletCall('1', undefined, client, worker.fetcher);
    assert.equal((await readInvoice('1')).payment?.swapHash, swapHash);

    const payout = (await planWalletCall('1', undefined, client)).plan!;
    assert.equal(payout.step, 'payout');
    const requests = await Promise.allSettled([planWalletCall('1', payout, client), planWalletCall('1', payout, client)]);
    assert.equal(requests.filter(({ status }) => status === 'fulfilled').length, 1);
    await assert.rejects(planWalletCall('1', payout, client), /current payment/);
    const payoutHash = confirm(await pendingWalletIntent(db, current.id), [transfer(tokens.cngn, payer.address, recipient, BigInt(amount))]);
    head++;
    await reconcileWalletCall('1', undefined, client, worker.fetcher);
    const paid = (await readInvoice('1')).payment!;
    assert.equal(paid.status, 'paid');
    assert.equal(paid.payoutHash, payoutHash);
    assert.equal(paid.spent, cost);
    assert.match(paid.receiptToken ?? '', /^[0-9a-f]{48}$/);
    assert.equal(chainState.reports, 1);
    await assert.rejects(planWalletCall('1', payout, client), /refresh the invoice/i);
  } finally {
    await db.end();
    await socket.stop();
    await sql.close();
  }
});

function registrationLog() {
  return {
    address: registry,
    topics: encodeEventTopics({ abi: identityAbi, eventName: 'Registered', args: { owner: payer.address, agentId: 42n } }),
    data: encodeAbiParameters(parseAbiParameters('string'), [metadataUri]),
  };
}

test('checks registry ownership, metadata URI and exact Loops-tagged calldata in a registration receipt', () => {
  const receipt = { from: payer.address, status: 'success', logs: [registrationLog()] } as unknown as TransactionReceipt;
  const tx = { from: payer.address, to: registry, value: 0n, input: registrationCall(metadataUri, code) } as unknown as Parameters<typeof registeredAgentId>[0];
  assert.equal(registeredAgentId(tx, receipt, payer.address, metadataUri, code), 42n);
  assert.equal(registeredAgentId(tx, receipt, payer.address, 'https://another.example/agent.json', code), undefined);
  assert.equal(registeredAgentId(tx, receipt, payer.address, metadataUri, 'different_tag'), undefined);
  assert.equal(registeredAgentId(tx, receipt, approver.address, metadataUri, code), undefined);
});

test('produces payment proof only for a tagged conversion followed by the exact tagged payout', () => {
  const swapData = fixture().transactions.swap.data;
  const payoutData = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, BigInt(amount)] });
  const conversion = {
    tx: { from: payer.address, to: reactor, input: tagged(swapData, code), value: 0n },
    receipt: {
      from: payer.address, status: 'success', blockNumber: 120n, transactionIndex: 0,
      logs: [transfer(tokens.cngn, maker, payer.address, BigInt(amount)), transfer(tokens.usdt, payer.address, maker, BigInt(cost))],
    } as TransactionReceipt,
  };
  const payout = {
    tx: { from: payer.address, to: tokens.cngn, input: tagged(payoutData, code), value: 0n },
    receipt: {
      from: payer.address, status: 'success', blockNumber: 121n, transactionIndex: 0,
      logs: [transfer(tokens.cngn, payer.address, recipient, BigInt(amount))],
    } as TransactionReceipt,
  };
  assert.deepEqual(verifyPaymentProof(conversion, payout, payer.address, BigInt(amount), code), { spent: BigInt(cost), delivered: BigInt(amount) });
  assert.throws(() => verifyPaymentProof(conversion, { ...payout, tx: { ...payout.tx, input: payoutData } }, payer.address, BigInt(amount), code), /tagged cNGN/);
  assert.throws(() => verifyPaymentProof(conversion, payout, payer.address, BigInt(amount) + 1n, code), /invoice amount/);
  assert.throws(() => verifyPaymentProof(conversion, { ...payout, receipt: { ...payout.receipt, blockNumber: 119n } }, payer.address, BigInt(amount), code), /precede/);
});
