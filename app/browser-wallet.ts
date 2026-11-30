import { getTypesForEIP712Domain, numberToHex, type Address, type Hex } from 'viem';
import { celo } from 'viem/chains';
import type { approvalData } from '../lib/approval';
import type { textileProofData } from '../lib/textile-proof';

type Provider = { request: (request: { method: string; params?: unknown[] }) => Promise<unknown> };

export type WalletRequest = {
  reservation: string; sendBefore: number | null;
  request: { from: Address; to: Address; data: Hex; value: Hex; nonce: Hex; chainId: Hex };
};

function walletErrorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}

export async function connectWallet(expected: Address) {
  const wallet = (window as Window & { ethereum?: Provider }).ethereum;
  if (!wallet) throw new Error('Open SettleNG in a browser with an Ethereum wallet extension.');
  const addresses = await wallet.request({ method: 'eth_requestAccounts' }) as string[];
  if (addresses[0]?.toLowerCase() !== expected) throw new Error(`Select the configured wallet ${expected} and try again.`);
  const chainId = numberToHex(celo.id);
  if (await wallet.request({ method: 'eth_chainId' }) !== chainId) {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    } catch (error) {
      if (walletErrorCode(error) !== 4902) throw new Error('Switch your wallet to Celo mainnet and try again.');
      await wallet.request({ method: 'wallet_addEthereumChain', params: [{
        chainId, chainName: celo.name, nativeCurrency: celo.nativeCurrency,
        rpcUrls: celo.rpcUrls.default.http, blockExplorerUrls: [celo.blockExplorers.default.url],
      }] });
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    }
  }
  return wallet;
}

export async function sendWalletTransaction(wallet: Provider, staged: WalletRequest, reject: () => Promise<unknown>) {
  if (await wallet.request({ method: 'eth_chainId' }) !== staged.request.chainId) {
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
      throw new Error('The wallet declined the transaction.');
    }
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
  return await wallet.request({ method: 'eth_signTypedData_v4', params: [account, typed] }) as Hex;
}
