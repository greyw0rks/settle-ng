import { randomUUID } from 'node:crypto';
import {
  erc20Abi, formatEther, formatUnits, isAddressEqual, TransactionNotFoundError, TransactionReceiptNotFoundError,
  type Address, type Hex,
} from 'viem';
import { celoClient, getAttributionCode, registry, tokens } from './chain';
import { paymentSelect, pool, transaction, type Database, type WalletIntent } from './db';
import { identityAbi, registeredAgentId, registrationCall } from './identity';
import { confirmations, NeedsReview, type Chain } from './settlement';
import { checkChain, matchesIntent, reserveWalletTransaction, transactionAtNonce } from './wallet-settlement';
import { lockPayer, WorkspaceError } from './workspace-data';

type AgentIntent = WalletIntent<'register'>;
type RegistrationStatus = 'unregistered' | 'pending' | 'registered' | 'review' | 'reverted';

async function latestRegistration(db: Database, payer: Address) {
  return (await db.query<AgentIntent>(`SELECT * FROM wallet_intents WHERE payer = $1 AND step = 'register'
    ORDER BY created_at DESC LIMIT 1`, [payer])).rows[0];
}

function registrationStatus(intent?: AgentIntent) {
  let status: RegistrationStatus = 'unregistered';
  if (intent?.result === 'confirmed') status = 'registered';
  else if (intent?.result === 'review') status = 'review';
  else if (intent?.result === 'reverted') status = 'reverted';
  else if (intent && intent.result === null) status = 'pending';
  return { status, hash: status === 'unregistered' ? null : intent?.hash ?? null, agentId: intent?.agent_id ?? null };
}

export async function publishedAgentId(payer: Address) {
  const intent = await latestRegistration(pool(), payer);
  return intent?.result === 'confirmed' ? intent.agent_id : null;
}

export async function agentSettings(payer: Address, origin: string, client: Chain = celoClient()) {
  await checkChain(client);
  const [celo, usdt, intent] = await Promise.all([
    client.getBalance({ address: payer }),
    client.readContract({ address: tokens.usdt, abi: erc20Abi, functionName: 'balanceOf', args: [payer] }),
    latestRegistration(pool(), payer),
  ]);
  return {
    celo: formatEther(celo), usdt: formatUnits(usdt, 6),
    code: getAttributionCode(), metadata: `${origin}/agent.json`, ...registrationStatus(intent),
  };
}

export async function prepareRegistration(payer: Address, origin: string, reserve: boolean, client: Chain = celoClient()) {
  if (new URL(origin).protocol !== 'https:') throw new WorkspaceError('Open the hosted HTTPS workspace to register this agent.', 400);
  return transaction(async (db) => {
    await lockPayer(db, payer);
    const previous = await latestRegistration(db, payer);
    if (previous?.result === 'confirmed') throw new WorkspaceError('SettleNG already has a verified registration.');
    if (previous && (previous.result === null || previous.result === 'review')) {
      throw new WorkspaceError('Check the earlier registration transaction before signing again.');
    }
    const pending = await db.query('SELECT 1 FROM wallet_intents WHERE payer = $1 AND result IS NULL LIMIT 1', [payer]);
    const settling = await db.query(`${paymentSelect} WHERE a.payer = $1 AND (
       (p.swap_hash IS NOT NULL AND p.status <> 'paid')
       OR EXISTS (SELECT 1 FROM payment_transactions t WHERE t.attempt_id = p.id AND t.result IS NULL)
    ) LIMIT 1`, [payer]);
    if (pending.rowCount || settling.rowCount) throw new WorkspaceError('Finish the pending invoice payment before registering the agent.');
    await checkChain(client);
    const data = registrationCall(`${origin}/agent.json`, getAttributionCode());
    const call = { account: payer, to: registry, data, value: 0n };
    const [simulation, gas, fees, balance] = await Promise.all([
      client.call(call), client.estimateGas(call), client.estimateFeesPerGas(), client.getBalance({ address: payer }),
    ]).catch(() => { throw new WorkspaceError('The Celo Identity Registry did not accept the registration simulation.'); });
    if (simulation.data?.length !== 66) throw new WorkspaceError('Celo did not return an agent ID in the registration simulation.');
    const cost = gas * fees.maxFeePerGas;
    if (balance < cost) throw new WorkspaceError('The payer wallet needs more CELO to register the agent.');
    const fee = formatEther(cost);
    if (!reserve) return { fee };
    const intent = await reserveWalletTransaction(db, client, payer, { step: 'register', target: registry, data }, null, null);
    return { fee, ...intent };
  });
}

export async function noteRegistrationHash(payer: Address, reservation: string, hash: Hex) {
  await pool().query(`UPDATE wallet_intents SET hash = $3 WHERE payer = $1 AND id = $2
    AND step = 'register' AND result IS NULL AND hash IS NULL`, [payer, reservation, hash]);
}

export async function rejectRegistration(payer: Address, reservation: string, client: Chain = celoClient()) {
  return transaction(async (db) => {
    await lockPayer(db, payer);
    const intent = await latestRegistration(db, payer);
    if (!intent || intent.id !== reservation || intent.result !== null || intent.hash) return;
    await checkChain(client);
    const nonce = await client.getTransactionCount({ address: payer, blockTag: 'pending' });
    if (nonce !== Number(intent.nonce)) throw new WorkspaceError('Celo shows activity on this nonce. Check the transaction before trying again.');
    await db.query("UPDATE wallet_intents SET result = 'rejected' WHERE id = $1 AND hash IS NULL AND result IS NULL", [intent.id]);
  });
}

export async function checkRegistration(payer: Address, origin: string, hash?: Hex, client: Chain = celoClient()) {
  return transaction(async (db) => {
    await lockPayer(db, payer);
    const previous = await latestRegistration(db, payer);
    const pending = previous?.result === null ? previous : undefined;
    if (previous?.result === 'confirmed' || (!pending && !hash)) return registrationStatus(previous);
    await checkChain(client);
    const candidate = hash ?? pending?.hash;
    const hinted = candidate && await client.getTransaction({ hash: candidate }).catch((error: unknown) => {
      if (!(error instanceof TransactionNotFoundError)) throw error;
    });
    const head = await client.getBlockNumber({ cacheTime: 0 });
    let tx = hinted;
    if (pending && (!hinted || hinted.blockNumber === null || !matchesIntent(hinted, pending))) {
      try {
        tx = await transactionAtNonce(client, pending, head) ?? (hinted && matchesIntent(hinted, pending) ? hinted : undefined);
      } catch (error) {
        if (!(error instanceof NeedsReview)) throw error;
        await db.query("UPDATE wallet_intents SET result = 'review' WHERE id = $1", [pending.id]);
        return registrationStatus({ ...pending, result: 'review' });
      }
      if (tx && !matchesIntent(tx, pending)) {
        await db.query("UPDATE wallet_intents SET result = 'review', hash = $2 WHERE id = $1", [pending.id, tx.hash]);
        return registrationStatus({ ...pending, result: 'review', hash: tx.hash });
      }
    }
    if (!tx) {
      if (hash && !pending) throw new WorkspaceError('Celo has not found this registration transaction yet.');
      return registrationStatus(previous);
    }
    const receipt = await client.getTransactionReceipt({ hash: tx.hash }).catch((error: unknown) => {
      if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
    });
    if (!receipt || head - receipt.blockNumber + 1n < confirmations) {
      if (!pending) throw new WorkspaceError('Wait for two Celo confirmations and check the registration again.');
      if (pending.hash !== tx.hash) await db.query('UPDATE wallet_intents SET hash = $2 WHERE id = $1', [pending.id, tx.hash]);
      return registrationStatus({ ...pending, hash: tx.hash });
    }
    if (pending && receipt.status === 'reverted') {
      await db.query("UPDATE wallet_intents SET result = 'reverted', hash = $2 WHERE id = $1", [pending.id, tx.hash]);
      return registrationStatus({ ...pending, result: 'reverted', hash: tx.hash });
    }
    const uri = `${origin}/agent.json`;
    const agentId = registeredAgentId(tx, receipt, payer, uri, getAttributionCode());
    if (agentId === undefined || pending && receipt.blockNumber < BigInt(pending.start_block)) {
      if (!pending) throw new WorkspaceError('This transaction did not register the SettleNG metadata from the listed payer with its Loops tag.');
      await db.query("UPDATE wallet_intents SET result = 'review', hash = $2 WHERE id = $1", [pending.id, tx.hash]);
      return registrationStatus({ ...pending, result: 'review', hash: tx.hash });
    }
    const [owner, tokenUri] = await Promise.all([
      client.readContract({ address: registry, abi: identityAbi, functionName: 'ownerOf', args: [agentId] }),
      client.readContract({ address: registry, abi: identityAbi, functionName: 'tokenURI', args: [agentId] }),
    ]);
    if (!isAddressEqual(owner, payer) || tokenUri !== uri) throw new WorkspaceError('The Celo registry owner or metadata URI changed. Verify the agent before continuing.');
    if (pending) {
      await db.query("UPDATE wallet_intents SET result = 'confirmed', hash = $2, agent_id = $3 WHERE id = $1",
        [pending.id, tx.hash, agentId.toString()]);
    } else {
      await db.query(`INSERT INTO wallet_intents (id, payer, step, nonce, start_block, target, data, hash, result, agent_id)
        VALUES ($1,$2,'register',$3,$4,$5,$6,$7,'confirmed',$8)`,
      [randomUUID(), payer, tx.nonce, receipt.blockNumber.toString(), registry.toLowerCase(), tx.input, tx.hash, agentId.toString()]);
    }
    return { status: 'registered' as const, hash: tx.hash, agentId: agentId.toString() };
  });
}
