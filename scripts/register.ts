import { encodeFunctionData, isAddressEqual, parseAbi, parseEventLogs, type Hex } from 'viem';
import { celo } from 'viem/chains';
import { celoClient, getAttributionCode, hasTag, registry, tagged } from '../lib/chain';
import { payerAddress } from '../lib/config';

const abi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);

async function main() {
  const [target, argument] = process.argv.slice(2);
  const code = getAttributionCode();
  if (target === '--verify' && argument && /^0x[\da-f]{64}$/i.test(argument)) {
    const hash = argument as Hex;
    const payer = payerAddress();
    const client = celoClient();
    if (await client.getChainId() !== celo.id) throw new Error('The RPC must be Celo mainnet.');
    const [receipt, tx] = await Promise.all([client.getTransactionReceipt({ hash }), client.getTransaction({ hash })]);
    if (receipt.status !== 'success' || !tx.to || !isAddressEqual(tx.to, registry) || !hasTag(tx.input, code)) {
      throw new Error('This is not a successful tagged registration in the Celo Identity Registry.');
    }
    const [event] = parseEventLogs({ abi, eventName: 'Registered', logs: receipt.logs.filter((log) => isAddressEqual(log.address, registry)) });
    if (!event) throw new Error('The Registered event is missing.');
    if (!isAddressEqual(tx.from, payer) || !isAddressEqual(event.args.owner, payer)) {
      throw new Error('The registry transaction must come from the configured payer wallet.');
    }
    console.log(JSON.stringify({
      chainId: celo.id, agentRegistry: `eip155:${celo.id}:${registry}`, agentId: event.args.agentId.toString(),
      uri: event.args.agentURI, owner: event.args.owner, hash,
    }, null, 2));
    return;
  }
  if (!target || new URL(target).protocol !== 'https:') throw new Error('Provide the public HTTPS URL for agent.json.');
  const response = await fetch(target, { signal: AbortSignal.timeout(10_000) });
  const metadata = response.ok ? await response.json() : null;
  if (metadata?.type !== 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1' || metadata.name !== 'SettleNG') {
    throw new Error('The public URL did not return SettleNG’s ERC-8004 metadata.');
  }
  const data = tagged(encodeFunctionData({ abi, functionName: 'register', args: [target] }), code);
  console.log(JSON.stringify({ chainId: celo.id, to: registry, value: '0', data }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Registration preparation failed.');
  process.exitCode = 1;
});
