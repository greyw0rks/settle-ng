import { isAddress, zeroAddress, type Address, type Hex } from 'viem';
import { celo } from 'viem/chains';
import { z } from 'zod';

export const address = z.string().refine((value) => isAddress(value) && value !== zeroAddress, 'Enter a valid Celo wallet address.')
  .transform((value) => value.toLowerCase() as Address);
export const atomic = z.string().regex(/^[1-9][0-9]{0,17}$/, 'Enter a positive amount with up to six decimal places.');
export const invoiceId = z.string().regex(/^[1-9][0-9]{0,17}$/);
export const approvalParams = z.object({
  cap: atomic, expiresAt: z.number().int().positive(), signature: z.string().regex(/^0x[\da-f]{130}$/i),
});
export const approvalTypes = {
  InvoiceApproval: [
    { name: 'invoiceId', type: 'uint256' },
    { name: 'recipient', type: 'address' },
    { name: 'amountCNgnAtomic', type: 'uint256' },
    { name: 'payer', type: 'address' },
    { name: 'maxUsdtAtomic', type: 'uint256' },
    { name: 'expiresAtUnix', type: 'uint256' },
  ],
} as const;

export function approvalData(
  workspaceId: Hex,
  invoice: { id: string; recipient: Address; amount: string; version?: number | null },
  payer: Address,
  cap: string,
  expiresAt: number,
) {
  return {
    domain: { name: 'SettleNG', version: invoice.version ? '2' : '1', chainId: celo.id, salt: workspaceId },
    types: invoice.version ? {
      InvoiceApproval: [...approvalTypes.InvoiceApproval, { name: 'invoiceVersion', type: 'uint256' }] as const,
    } : approvalTypes,
    primaryType: 'InvoiceApproval',
    message: {
      invoiceId: BigInt(invoice.id), recipient: invoice.recipient, amountCNgnAtomic: BigInt(invoice.amount),
      payer, maxUsdtAtomic: BigInt(cap), expiresAtUnix: BigInt(expiresAt),
      ...(invoice.version && { invoiceVersion: BigInt(invoice.version) }),
    },
  } as const;
}
