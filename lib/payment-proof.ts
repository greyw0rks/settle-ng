import { decodeFunctionData, encodeFunctionData, erc20Abi, isAddressEqual, zeroAddress, type Address, type TransactionReceipt } from 'viem';
import { hasTag, reactor, tagged, tokens, tokenTransfers } from './chain';
import { textileOrderAbi } from './textile';
import type { ChainTransaction } from './wallet-settlement';

export type MinedCall = {
  tx: Pick<ChainTransaction, 'from' | 'to' | 'input' | 'value'>;
  receipt: TransactionReceipt;
};

function isTaggedCall({ tx, receipt }: MinedCall, payer: Address, target: Address, code: string) {
  return receipt.status === 'success' && tx.to && isAddressEqual(tx.to, target) &&
    isAddressEqual(tx.from, payer) && isAddressEqual(receipt.from, payer) && tx.value === 0n && hasTag(tx.input, code);
}

export function verifyPaymentProof(swap: MinedCall, payout: MinedCall, payer: Address, amount: bigint, code: string) {
  if (!isTaggedCall(swap, payer, reactor, code)) throw new Error('The swap must be a successful tagged Textile Reactor call from the payer.');
  if (!isTaggedCall(payout, payer, tokens.cngn, code)) throw new Error('The payout must be a successful tagged cNGN transfer from the payer.');
  const route = decodeFunctionData({ abi: textileOrderAbi.reactorAbi, data: swap.tx.input });
  if (route.functionName === 'executeBatch' && route.args[0].length === 0) throw new Error('The Textile swap batch is empty.');
  const convertedAt = swap.receipt.blockNumber;
  const paidAt = payout.receipt.blockNumber;
  if (convertedAt > paidAt || (convertedAt === paidAt && swap.receipt.transactionIndex >= payout.receipt.transactionIndex)) {
    throw new Error('The Textile conversion must precede the contractor payout.');
  }

  const received = tokenTransfers(swap.receipt, tokens.cngn).filter(({ args }) => isAddressEqual(args.to, payer))
    .reduce((sum, { args }) => sum + args.value, 0n);
  const spent = tokenTransfers(swap.receipt, tokens.usdt).filter(({ args }) => isAddressEqual(args.from, payer))
    .reduce((sum, { args }) => sum + args.value, 0n);
  if (amount <= 0n || received !== amount || spent <= 0n) throw new Error('The Textile conversion does not match the invoice amount.');

  const sent = tokenTransfers(payout.receipt, tokens.cngn).filter(({ args }) => isAddressEqual(args.from, payer));
  const transfer = sent[0]?.args;
  if (!transfer || sent.length !== 1 || transfer.value !== amount || isAddressEqual(transfer.to, payer) || isAddressEqual(transfer.to, zeroAddress)) {
    throw new Error('The payout does not deliver the exact invoice amount to a separate recipient.');
  }
  const expected = tagged(encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [transfer.to, amount] }), code);
  if (payout.tx.input.toLowerCase() !== expected.toLowerCase()) throw new Error('The payout calldata does not match the verified cNGN transfer.');
  return { spent, delivered: received };
}
