import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { connectWallet, sendWalletTransaction, type WalletRequest } from '../app/browser-wallet';

type Provider = Parameters<typeof sendWalletTransaction>[0];
const payer = '0x1111111111111111111111111111111111111111';
const staged: WalletRequest = {
  reservation: 'fixture', sendBefore: null,
  request: { from: payer, to: '0x2222222222222222222222222222222222222222', data: '0xabc0', value: '0x0', nonce: '0x1', chainId: '0xa4ec' },
};

function injectWallet(t: TestContext, wallet: Provider) {
  const current = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ethereum: wallet } });
  t.after(() => {
    if (current) Object.defineProperty(globalThis, 'window', current);
    else Reflect.deleteProperty(globalThis, 'window');
  });
}

test('explains a plain JSON-RPC error from a pending wallet connection', async (t) => {
  injectWallet(t, { request: async () => { throw { code: -32002, message: 'Already processing eth_requestAccounts' }; } });
  await assert.rejects(connectWallet(payer), { name: 'Error', message: /wallet request is already pending/ });
});

test('adds Celo after a wrapped unknown-chain error and uses the active network', async (t) => {
  let chainId = '0x1';
  const requests: string[] = [];
  const wallet = {
    request: async ({ method }: { method: string }) => {
      requests.push(method);
      if (method === 'eth_requestAccounts') return [payer];
      if (method === 'eth_chainId') return chainId;
      if (method === 'wallet_switchEthereumChain') throw { code: -32603, data: { originalError: { code: 4902 } } };
      if (method === 'wallet_addEthereumChain') { chainId = '0xa4ec'; return null; }
      throw new Error(`Unexpected wallet method ${method}`);
    },
  };
  injectWallet(t, wallet);
  assert.equal(await connectWallet(payer), wallet);
  assert.equal(requests.filter((method) => method === 'wallet_switchEthereumChain').length, 1);
  assert.ok(requests.includes('wallet_addEthereumChain'));
});

test('releases the reservation when the wallet disconnects before the send request', async () => {
  const requests: string[] = [];
  let releases = 0;
  const wallet = {
    request: async ({ method }: { method: string }) => {
      requests.push(method);
      throw { code: 4900, message: 'Disconnected' };
    },
  };
  await assert.rejects(sendWalletTransaction(wallet, staged, async () => { releases++; }), /reconnect your wallet/);
  assert.deepEqual(requests, ['eth_chainId']);
  assert.equal(releases, 1);
});

test('preserves a reservation when a wallet error leaves the broadcast uncertain', async () => {
  let releases = 0;
  const wallet = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return staged.request.chainId;
      throw { code: -32603, message: 'RPC response lost', data: { originalError: { code: 4001 } } };
    },
  };
  await assert.rejects(sendWalletTransaction(wallet, staged, async () => { releases++; }), /reconciles the reserved nonce.*RPC response lost/);
  assert.equal(releases, 0);
});
