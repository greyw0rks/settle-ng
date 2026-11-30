import { encodeFunctionData, isAddressEqual, parseAbi, parseEventLogs, type Address, type TransactionReceipt } from 'viem';
import { celo } from 'viem/chains';
import { registry, tagged } from './chain';
import type { ChainTransaction } from './wallet-settlement';

export const agentRegistry = `eip155:${celo.id}:${registry}`;
export const identityAbi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);

export function registrationCall(uri: string, code: string) {
  return tagged(encodeFunctionData({ abi: identityAbi, functionName: 'register', args: [uri] }), code);
}

export function registeredAgentId(tx: ChainTransaction, receipt: TransactionReceipt, payer: Address, uri: string, code: string) {
  if (receipt.status !== 'success' || !tx.to || !isAddressEqual(tx.to, registry) ||
      !isAddressEqual(tx.from, payer) || !isAddressEqual(receipt.from, payer) ||
      tx.value !== 0n || tx.input.toLowerCase() !== registrationCall(uri, code).toLowerCase()) return;

  const events = parseEventLogs({ abi: identityAbi, eventName: 'Registered',
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, registry)) });
  if (events.length !== 1 || events[0].args.agentURI !== uri || !isAddressEqual(events[0].args.owner, payer)) return;
  return events[0].args.agentId;
}
