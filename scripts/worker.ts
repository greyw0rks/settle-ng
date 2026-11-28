import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { isAddressEqual, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { celoClient, getAttributionCode } from '../lib/chain';
import { workspaceConfig } from '../lib/config';
import { payerLock, pool } from '../lib/db';
import { processPayment } from '../lib/settlement';

async function main() {
  const { values } = parseArgs({ options: { execute: { type: 'boolean' }, once: { type: 'boolean' } } });
  if (!values.execute) throw new Error('Start the payer-side worker with --execute to authorize processing signed invoices.');
  const key = process.env.PAYER_PRIVATE_KEY;
  if (!key || !/^0x[\da-f]{64}$/i.test(key)) throw new Error('Set PAYER_PRIVATE_KEY in the payer-side process.');
  const code = getAttributionCode();
  const account = privateKeyToAccount(key as Hex);
  const { payer } = workspaceConfig();
  if (!isAddressEqual(payer, account.address)) throw new Error('The payer key does not match PAYER_ADDRESS.');
  const client = celoClient();
  if (await client.getChainId() !== celo.id) throw new Error('The RPC must be Celo mainnet (42220).');
  const db = await pool().connect();
  const lock = payerLock(payer);
  let running = true;
  process.once('SIGINT', () => { running = false; });
  process.once('SIGTERM', () => { running = false; });
  try {
    const { rows: [row] } = await db.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired', [lock],
    );
    if (!row.acquired) throw new Error('A worker is already running for this payer.');
    console.log(`SettleNG worker ready for ${payer} on Celo mainnet.`);
    do {
      await processPayment(db, { client, account, code });
      if (running && !values.once) await delay(2_000);
    } while (running && !values.once);
  } finally {
    // Destroy the connection so its advisory lock cannot return to the pool.
    db.release(true);
    await pool().end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'SettleNG worker stopped.');
  process.exitCode = 1;
});
