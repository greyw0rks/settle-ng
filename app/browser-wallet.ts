import { getTypesForEIP712Domain, numberToHex, type Address, type Hex } from 'viem';
import { celo } from 'viem/chains';
import type { approvalData } from '../lib/approval';
import type { textileProofData } from '../lib/textile-proof';

type Provider = { request: (request: { method: string; params?: unknown[] }) => Promise<unknown> };
type WalletWindow = Window & { ethereum?: Provider; okxwallet?: Provider };

export type WalletRequest = {
  reservation: string; sendBefore: number | null;
  request: { from: Address; to: Address; data: Hex; value: Hex; nonce: Hex; chainId: Hex };
};

function walletErrorCode(error: unknown, includeOriginal = false) {
  if (!error || typeof error !== 'object') return;
  const cause = error as { code?: unknown; data?: { originalError?: { code?: unknown } } };
  const code = includeOriginal ? cause.data?.originalError?.code ?? cause.code : cause.code;
  return typeof code === 'number' || typeof code === 'string' ? Number(code) : undefined;
}

function walletErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message.trim().slice(0, 200);
  }
  return typeof error === 'string' ? error.trim().slice(0, 200) : '';
}

function walletFailure(error: unknown, fallback: string): Error {
  switch (walletErrorCode(error, true)) {
    case 4001:
      return new Error('The wallet request was declined. Try again and approve it in your wallet.');
    case -32002:
      return new Error('A wallet request is already pending. Open your wallet to approve or dismiss it, then try again.');
    case 4100:
      return new Error('Connect the listed payer account to SettleNG in your wallet, then try again.');
    case 4900:
    case 4901:
      return new Error('Unlock or reconnect your wallet, select Celo mainnet, and try again.');
  }
  const message = walletErrorMessage(error);
  return new Error(message ? `${fallback} ${message}` : fallback);
}

async function requestWallet(wallet: Provider, request: Parameters<Provider['request']>[0], fallback: string) {
  try {
    return await wallet.request(request);
  } catch (error) {
    throw walletFailure(error, fallback);
  }
}

async function walletChainId(wallet: Provider) {
  const chainId = await wallet.request({ method: 'eth_chainId' });
  return typeof chainId === 'string' ? chainId.toLowerCase() : chainId;
}

function selectedAddress(accounts: unknown) {
  const first = Array.isArray(accounts) && accounts[0];
  return typeof first === 'string' ? first.toLowerCase() : undefined;
}

async function connectedAddress(wallet: Provider) {
  try {
    return selectedAddress(await wallet.request({ method: 'eth_accounts' }));
  } catch {
    return undefined;
  }
}

async function chooseWallet(browser: WalletWindow, expected: string) {
  const injected = typeof browser.ethereum?.request === 'function' ? browser.ethereum : undefined;
  const okx = typeof browser.okxwallet?.request === 'function' ? browser.okxwallet : undefined;
  if (!okx || !injected || okx === injected) return okx ?? injected;

  const [okxAccount, injectedAccount] = await Promise.all([connectedAddress(okx), connectedAddress(injected)]);
  if (injectedAccount === expected && okxAccount !== expected) return injected;
  return okx;
}

export async function connectWallet(expected: Address) {
  const address = expected.toLowerCase();
  const wallet = await chooseWallet(window, address);
  if (!wallet) throw new Error('Open SettleNG in a browser with an Ethereum wallet extension.');
  const addresses = await requestWallet(wallet, { method: 'eth_requestAccounts' }, 'Could not connect your wallet.');
  if (selectedAddress(addresses) !== address) {
    throw new Error(`Select the configured wallet ${expected} and try again.`);
  }
  const chainId = numberToHex(celo.id);
  const readChain = () => walletChainId(wallet).catch((error) => {
    throw walletFailure(error, 'Could not read the active network in your wallet.');
  });
  if (await readChain() !== chainId) {
    const switchChain = { method: 'wallet_switchEthereumChain', params: [{ chainId }] };
    try {
      await wallet.request(switchChain);
    } catch (error) {
      if (walletErrorCode(error, true) !== 4902) throw walletFailure(error, 'Switch your wallet to Celo mainnet and try again.');
      await requestWallet(wallet, { method: 'wallet_addEthereumChain', params: [{
        chainId, chainName: celo.name, nativeCurrency: celo.nativeCurrency,
        rpcUrls: celo.rpcUrls.default.http, blockExplorerUrls: [celo.blockExplorers.default.url],
      }] }, 'Add Celo mainnet in your wallet and try again.');
      if (await readChain() !== chainId) await requestWallet(wallet, switchChain, 'Switch your wallet to Celo mainnet and try again.');
    }
    if (await readChain() !== chainId) throw new Error('Select Celo mainnet in your wallet and try again.');
  }
  return wallet;
}

export async function sendWalletTransaction(wallet: Provider, staged: WalletRequest, reject: () => Promise<unknown>) {
  const chainId = await walletChainId(wallet).catch(async (error) => {
    await reject();
    throw walletFailure(error, 'Could not read the active network in your wallet.');
  });
  if (chainId !== staged.request.chainId) {
    await reject();
    throw new Error('Switch the payer wallet back to Celo mainnet.');
  }
  if (staged.sendBefore !== null && staged.sendBefore <= Date.now()) {
    await reject();
    throw new Error('The quote expired before the wallet opened. Request a fresh one.');
  }
  let hash;
  try {
    hash = await wallet.request({ method: 'eth_sendTransaction', params: [staged.request] });
  } catch (error) {
    if (walletErrorCode(error) === 4001) {
      await reject();
      throw walletFailure(error, 'The wallet declined the transaction.');
    }
    const message = walletErrorMessage(error);
    throw new Error(`Check your wallet activity while SettleNG reconciles the reserved nonce.${message ? ` ${message}` : ''}`);
  }
  if (typeof hash !== 'string' || !/^0x[\da-f]{64}$/i.test(hash)) {
    throw new Error('The wallet did not confirm the broadcast. Check its activity while SettleNG reconciles the reserved nonce.');
  }
  return hash;
}

export async function signWalletData(
  wallet: Provider, account: Address, data: ReturnType<typeof approvalData> | ReturnType<typeof textileProofData>,
) {
  const typed = JSON.stringify({
    ...data, types: { ...data.types, EIP712Domain: getTypesForEIP712Domain({ domain: data.domain }) },
  }, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value);
  return await requestWallet(wallet, { method: 'eth_signTypedData_v4', params: [account, typed] }, 'Could not sign with your wallet.') as Hex;
}
