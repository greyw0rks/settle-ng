import { randomBytes } from 'node:crypto';
import {
  decodeAbiParameters, decodeFunctionData, encodeFunctionData, erc20Abi, isAddressEqual,
  parseAbi, parseAbiParameters, type Address, type Hex,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { z } from 'zod';
import { address, atomic } from './approval';
import { reactor, tagged, tokens } from './chain';
import { textileProofData } from './textile-proof';

const api = 'https://api.textilecredit.com/v2';
const hex = z.string().regex(/^0x(?:[\da-f]{2})+$/i).transform((value) => value as Hex);
const date = z.iso.datetime({ offset: true });
const transaction = z.object({ to: address, data: hex, value: z.literal('0'), chainId: z.literal(celo.id) });
const noQuote = z.object({ status: z.literal('no_quote'), reason: z.string().optional() });
const quoted = z.object({
  status: z.literal('quoted'), rfqId: z.string().min(1).max(128), claimToken: z.string().min(1),
  route: z.never().optional(),
  quote: z.object({
    buyAmount: atomic, takerPays: atomic, feeAmount: z.string().regex(/^\d{1,18}$/),
    expiresAt: date, orderDeadline: date, reactor: address, spender: address.optional(), taker: address,
  }),
  transactions: z.object({ approval: transaction, swap: transaction }),
});
export const storedQuote = quoted;
export type FirmQuote = z.infer<typeof quoted>;
export const textileProof = z.object({
  nonce: z.string().regex(/^0x[\da-f]{64}$/i).transform((value) => value as Hex),
  issuedAt: z.number().int().positive(),
  signature: z.string().regex(/^0x[\da-f]{130}$/i).transform((value) => value as Hex),
});

export class QuoteUnavailable extends Error {}

function corridor(amount: string) {
  return { chainId: celo.id, sellToken: tokens.usdt, buyToken: tokens.cngn, buyAmount: amount };
}

async function post(path: string, body: object, fetcher = fetch, headers: Record<string, string> = {}) {
  const response = await fetcher(api + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(path === '/rfq/request' ? 75_000 : 10_000),
  });
  if (!response.ok) throw new Error(`Textile returned HTTP ${response.status}.`);
  return response.json() as Promise<unknown>;
}

function explain(reason?: string) {
  if (reason === 'no_makers_online') return 'Textile has no maker online for this corridor.';
  return 'Textile has no quote for this exact cNGN amount right now.';
}

export async function previewQuote(amount: string, fetcher = fetch) {
  const preview = z.object({ status: z.literal('preview'), buyAmount: atomic, takerPays: atomic });
  const { data } = z.object({ data: z.union([preview, noQuote]) }).parse(await post('/rfq/preview', corridor(amount), fetcher));
  if (data.status === 'no_quote') throw new QuoteUnavailable(explain(data.reason));
  if (data.buyAmount !== amount) throw new Error('The Textile preview did not match the invoice amount.');
  return { cost: data.takerPays };
}

export async function requestQuote(amount: string, account: PrivateKeyAccount, fetcher = fetch) {
  const nonce = `0x${randomBytes(32).toString('hex')}` as const;
  const issuedAt = Date.now();
  const signature = await account.signTypedData(textileProofData(account.address, nonce, issuedAt));
  return requestQuoteForPayer(amount, account.address, { nonce, issuedAt, signature }, fetcher);
}

export async function requestQuoteForPayer(amount: string, taker: Address, takerProof: z.infer<typeof textileProof>, fetcher = fetch) {
  const { data } = z.object({ data: z.union([quoted, noQuote]) }).parse(await post('/rfq/request', {
    ...corridor(amount), taker, takerProof,
  }, fetcher));
  if (data.status === 'no_quote') throw new QuoteUnavailable(explain(data.reason));
  return data;
}

export async function reportSwap(quote: FirmQuote, hash: Hex, fetcher = fetch) {
  await post(`/rfq/${encodeURIComponent(quote.rfqId)}/submit`, { txHash: hash }, fetcher, { 'X-Rfq-Claim': quote.claimToken });
}

const reactorAbi = parseAbi([
  'function execute((bytes order, bytes sig) order) payable',
  'function executeBatch((bytes order, bytes sig)[] orders) payable',
]);
const limitOrder = parseAbiParameters(
  '((address reactor, address swapper, uint256 nonce, uint256 deadline, address additionalValidationContract, bytes additionalValidationData) info, (address token, uint256 amount, uint256 maxAmount) input, (address token, uint256 amount, address recipient)[] outputs)',
);
export const textileOrderAbi = { reactorAbi, limitOrder };

export function validateQuote(rfq: FirmQuote, invoice: { amount: string; cap: string }, payer: Address, code: string) {
  const { quote, transactions } = rfq;
  const cost = BigInt(quote.takerPays);
  if (quote.buyAmount !== invoice.amount || !isAddressEqual(quote.taker, payer)) {
    throw new QuoteUnavailable('The Textile quote does not match the invoice amount or payer.');
  }
  if (cost > BigInt(invoice.cap)) throw new QuoteUnavailable('The firm Textile quote exceeds your approved USD₮ cap.');
  if (![quote.reactor, quote.spender ?? quote.reactor, transactions.swap.to].every((value) => isAddressEqual(value, reactor))) {
    throw new QuoteUnavailable('This Textile route uses a settlement contract outside the SettleNG corridor.');
  }
  const approval = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [reactor, cost] });
  if (!isAddressEqual(transactions.approval.to, tokens.usdt) || transactions.approval.data.toLowerCase() !== approval) {
    throw new QuoteUnavailable('The Textile allowance does not match the exact quoted cost.');
  }

  const call = decodeFunctionData({ abi: reactorAbi, data: transactions.swap.data });
  const orders = call.functionName === 'execute' ? [call.args[0]] : call.args[0];
  const canonical = call.functionName === 'execute'
    ? encodeFunctionData({ abi: reactorAbi, functionName: 'execute', args: [call.args[0]] })
    : encodeFunctionData({ abi: reactorAbi, functionName: 'executeBatch', args: [call.args[0]] });
  if (canonical !== transactions.swap.data.toLowerCase()) throw new QuoteUnavailable('Unexpected Textile swap calldata.');

  let delivered = 0n;
  let debit = 0n;
  let earliest: bigint | undefined;
  let latest = 0n;
  for (const signed of orders) {
    const [order] = decodeAbiParameters(limitOrder, signed.order);
    if (!isAddressEqual(order.info.reactor, reactor) || isAddressEqual(order.info.swapper, payer) ||
        !isAddressEqual(order.input.token, tokens.cngn) || order.input.amount <= 0n) {
      throw new QuoteUnavailable('A signed Textile order does not match the USD₮ to cNGN corridor.');
    }
    earliest = earliest === undefined || order.info.deadline < earliest ? order.info.deadline : earliest;
    latest = latest > order.info.deadline ? latest : order.info.deadline;
    delivered += order.input.amount;
    for (const output of order.outputs) {
      if (!isAddressEqual(output.token, tokens.usdt)) throw new QuoteUnavailable('A signed Textile order debits an unexpected token.');
      debit += output.amount;
    }
  }
  const expiresAt = Date.parse(quote.expiresAt);
  const orderDeadline = Date.parse(quote.orderDeadline);
  if (delivered !== BigInt(invoice.amount) || debit + BigInt(quote.feeAmount) !== cost ||
      earliest === undefined || BigInt(Math.floor(orderDeadline / 1000)) !== earliest || expiresAt > orderDeadline) {
    throw new QuoteUnavailable('The signed Textile orders do not match the exact-output quote.');
  }
  return { cost, expiresAt, latestDeadline: Number(latest) * 1000, data: tagged(canonical, code) };
}
