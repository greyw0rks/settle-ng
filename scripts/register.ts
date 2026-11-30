import { isAddressEqual, type Hex } from 'viem';
import { celo } from 'viem/chains';
import { celoClient, getAttributionCode, registry } from '../lib/chain';
import { payerAddress } from '../lib/config';
import { agentRegistry, identityAbi, registeredAgentId, registrationCall } from '../lib/identity';

async function main() {
  const [target, argument, metadataUri] = process.argv.slice(2);
  const code = getAttributionCode();
  if (target === '--verify' && argument && /^0x[\da-f]{64}$/i.test(argument)) {
    const hash = argument as Hex;
    const payer = payerAddress();
    const client = celoClient();
    if (await client.getChainId() !== celo.id) throw new Error('The RPC must be Celo mainnet.');
    const [receipt, tx] = await Promise.all([client.getTransactionReceipt({ hash }), client.getTransaction({ hash })]);
    const uri = metadataUri ?? `${process.env.WORKSPACE_ORIGIN || 'https://settle-ng-eta.vercel.app'}/agent.json`;
    const agentId = registeredAgentId(tx, receipt, payer, uri, code);
    if (agentId === undefined) throw new Error('This receipt does not confirm the tagged SettleNG registration from the payer wallet.');
    const owner = await client.readContract({ address: registry, abi: identityAbi, functionName: 'ownerOf', args: [agentId] });
    if (!isAddressEqual(owner, payer)) throw new Error('The payer wallet no longer owns this agent.');
    console.log(JSON.stringify({
      chainId: celo.id, agentRegistry, agentId: agentId.toString(), uri, owner, hash,
    }, null, 2));
    return;
  }
  if (!target || new URL(target).protocol !== 'https:') throw new Error('Provide the public HTTPS URL for agent.json.');
  const response = await fetch(target, { signal: AbortSignal.timeout(10_000) });
  const metadata = response.ok ? await response.json() : null;
  if (metadata?.type !== 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1' || metadata.name !== 'SettleNG') {
    throw new Error('The public URL did not return SettleNG’s ERC-8004 metadata.');
  }
  const data = registrationCall(target, code);
  console.log(JSON.stringify({ chainId: celo.id, to: registry, value: '0', data }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Registration preparation failed.');
  process.exitCode = 1;
});
