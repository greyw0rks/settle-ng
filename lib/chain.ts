import { fromDataSuffix, toDataSuffix } from '@celo/attribution-tags';
import { concatHex, createPublicClient, erc20Abi, http, isAddressEqual, parseEventLogs, type Address, type Hex, type TransactionReceipt } from 'viem';
import { celo } from 'viem/chains';

export const tokens = {
  usdt: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
  cngn: '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f',
} as const;
export const reactor = '0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3' as const;
export const registry = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' as const;
export const explorer = 'https://celoscan.io';

export function getAttributionCode() {
  const code = process.env.CELO_ATTRIBUTION_CODE?.trim();
  if (!code || !/^[a-z0-9_]{1,32}$/.test(code)) throw new Error('Set CELO_ATTRIBUTION_CODE to the code issued by Loops.');
  return code;
}

export function tagged(data: Hex, code: string): Hex {
  const current = fromDataSuffix(data);
  if (current?.codes.includes(code)) return data;
  if (current) throw new Error('The transaction already has a different attribution suffix.');
  return concatHex([data, toDataSuffix(code)]);
}

export function hasTag(data: Hex, code: string) {
  return fromDataSuffix(data)?.codes.includes(code) ?? false;
}

export function tokenTransfers(receipt: TransactionReceipt, token: Address) {
  return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs.filter((log) => isAddressEqual(log.address, token)) });
}

export function celoClient() {
  return createPublicClient({ chain: celo, transport: http(process.env.CELO_RPC_URL, { timeout: 12_000, retryCount: 0 }) });
}
