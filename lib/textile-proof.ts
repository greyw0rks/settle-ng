import type { Address, Hex } from 'viem';
import { celo } from 'viem/chains';

export function textileProofData(payer: Address, nonce: Hex, issuedAt: number) {
  return {
    domain: { name: 'Textile Proof of Funds', version: '2', chainId: celo.id },
    types: { ProofOfFunds: [
      { name: 'purpose', type: 'string' }, { name: 'wallet', type: 'address' },
      { name: 'chainId', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
      { name: 'issuedAt', type: 'uint256' },
    ] },
    primaryType: 'ProofOfFunds',
    message: {
      purpose: 'Proves you control this wallet and its funds. Moves no funds and approves no transfer, trade or allowance.',
      wallet: payer, chainId: BigInt(celo.id), nonce, issuedAt: BigInt(issuedAt),
    },
  } as const;
}
