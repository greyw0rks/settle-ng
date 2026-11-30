import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { connectWallet, sendWalletTransaction, type WalletRequest } from '../app/browser-wallet';

type Provider = Parameters<typeof sendWalletTransaction>[0];
const payer = '0x1111111111111111111111111111111111111111';
const staged: WalletRequest = {
  reservation: 'fixture', sendBefore: null,
  request: { from: payer, to: '0x2222222222222222222222222222222222222222', data: '0xabc0', value: '0x0', nonce: '0x1', chainId: '0xa4ec' },
};

function injectWallets(t: TestContext, wallets: { ethereum?: Provider; okxwallet?: Provider }) {
  const current = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: wallets });
  t.after(() => {
    if (current) Object.defineProperty(globalThis, 'window', current);
    else Reflect.deleteProperty(globalThis, 'window');
  });
}

test('connects to the OKX provider when the generic Ethereum provider is absent', async (t) => {
  const methods: string[] = [];
  const okxwallet = {
    request: async ({ method }: { method: string }) => {
      methods.push(method);
      if (method === 'eth_requestAccounts') return [payer];
      if (method === 'eth_chainId') return '0xa4ec';
      throw new Error(`Unexpected OKX method ${method}`);
    },
  };
  injectWallets(t, { okxwallet });
  assert.equal(await connectWallet(payer), okxwallet);
  assert.deepEqual(methods, ['eth_requestAccounts', 'eth_chainId']);
});

test('opens OKX for a new connection even if another extension owns window.ethereum', async (t) => {
  const genericMethods: string[] = [];
  const ethereum = {
    request: async ({ method }: { method: string }) => {
      genericMethods.push(method);
      if (method === 'eth_accounts') return [];
      throw new Error(`The generic wallet should not receive a ${method} request`);
    },
  };
  const okxwallet = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') return [];
      if (method === 'eth_requestAccounts') return [payer];
      if (method === 'eth_chainId') return '0xa4ec';
      throw new Error(`Unexpected OKX method ${method}`);
    },
  };
  injectWallets(t, { ethereum, okxwallet });
  assert.equal(await connectWallet(payer), okxwallet);
  assert.deepEqual(genericMethods, ['eth_accounts']);
});

test('keeps using the wallet that already has the configured account connected', async (t) => {
  const ethereum = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [payer];
      if (method === 'eth_chainId') return '0xa4ec';
      throw new Error(`Unexpected Ethereum method ${method}`);
    },
  };
  const okxwallet = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') return [];
      throw new Error(`OKX should not receive a ${method} request`);
    },
  };
  injectWallets(t, { ethereum, okxwallet });
  assert.equal(await connectWallet(payer), ethereum);
});

test('explains a plain JSON-RPC error from a pending wallet connection', async (t) => {
  injectWallets(t, { ethereum: { request: async () => { throw { code: -32002, message: 'Already processing eth_requestAccounts' }; } } });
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
  injectWallets(t, { ethereum: wallet });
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
