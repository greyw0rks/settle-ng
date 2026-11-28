import type { Hex } from 'viem';
import { address } from './approval';
import type { Execution } from './db';

export function settlementMode(): Execution {
  return process.env.SETTLEMENT_MODE === 'worker' ? 'worker' : 'wallet';
}

export function payerAddress() {
  return address.parse(process.env.PAYER_ADDRESS);
}

export function workspaceConfig() {
  const workspaceId = process.env.WORKSPACE_ID;
  if (!workspaceId || !/^0x[\da-f]{64}$/i.test(workspaceId)) {
    throw new Error('WORKSPACE_ID must be a unique 32-byte hex value.');
  }
  const payer = payerAddress();
  const approver = address.parse(process.env.APPROVER_ADDRESS || payer);
  return { workspaceId: workspaceId as Hex, payer, approver };
}

export function webConfig() {
  const accessKey = process.env.WORKSPACE_ACCESS_KEY;
  const origin = process.env.WORKSPACE_ORIGIN;
  if (!accessKey || accessKey.length < 32 || !origin) throw new Error('Set the workspace access key and origin.');
  const url = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || url.protocol === 'http:' && local) || url.origin !== origin) {
    throw new Error('WORKSPACE_ORIGIN must be an HTTPS origin or a loopback development origin.');
  }
  return { ...workspaceConfig(), accessKey, origin, secure: url.protocol === 'https:' };
}
