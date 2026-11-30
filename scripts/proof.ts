import { isAddressEqual, type Hex } from 'viem';
import { celo } from 'viem/chains';
import { formatAmount, parseAmount } from '../lib/amount';
import { celoClient, explorer, getAttributionCode, registry } from '../lib/chain';
import { payerAddress } from '../lib/config';
import { agentRegistry, identityAbi, registeredAgentId } from '../lib/identity';
import { verifyPaymentProof } from '../lib/payment-proof';
import { confirmations } from '../lib/settlement';

function parseHash(value: string | undefined): Hex {
  if (!value || !/^0x[\da-f]{64}$/i.test(value)) {
    throw new Error('Usage: npm run proof -- REGISTRATION_HASH SWAP_HASH PAYOUT_HASH INVOICE_CNGN [METADATA_URL]');
  }
  return value.toLowerCase() as Hex;
}

async function main() {
  const [registrationHash, swapHash, payoutHash, invoiceAmount, metadataUrl] = process.argv.slice(2);
  const registration = parseHash(registrationHash);
  const swap = parseHash(swapHash);
  const payout = parseHash(payoutHash);
  const amount = parseAmount(invoiceAmount ?? '');
  if (!amount) throw new Error('Enter the invoice amount in cNGN with up to six decimal places.');
  const metadata = new URL(metadataUrl ?? 'https://settle-ng-eta.vercel.app/agent.json');
  if (metadata.protocol !== 'https:') throw new Error('Use the public HTTPS agent metadata URL.');
  const payer = payerAddress();
  const code = getAttributionCode();
  const client = celoClient();
  if (await client.getChainId() !== celo.id) throw new Error('The RPC must be Celo mainnet.');
  const [identity, conversion, delivery] = await Promise.all([registration, swap, payout].map(async (hash) => {
    const [tx, receipt] = await Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })]);
    if (tx.hash !== hash || receipt.transactionHash !== hash) throw new Error('The RPC did not return the requested transaction.');
    return { tx, receipt };
  }));
  const head = await client.getBlockNumber({ cacheTime: 0 });
  if ([identity, conversion, delivery].some(({ receipt }) => head - receipt.blockNumber + 1n < confirmations)) {
    throw new Error('Wait for two Celo confirmations before generating the receipt.');
  }
  const agentId = registeredAgentId(identity.tx, identity.receipt, payer, metadata.href, code);
  if (agentId === undefined) throw new Error('The registration does not match the tagged SettleNG agent and payer.');
  const [owner, uri, block] = await Promise.all([
    client.readContract({ address: registry, abi: identityAbi, functionName: 'ownerOf', args: [agentId] }),
    client.readContract({ address: registry, abi: identityAbi, functionName: 'tokenURI', args: [agentId] }),
    client.getBlock({ blockHash: delivery.receipt.blockHash }),
  ]);
  if (!isAddressEqual(owner, payer) || uri !== metadata.href) throw new Error('The registry owner or metadata URI changed.');
  const { spent, delivered } = verifyPaymentProof(conversion, delivery, payer, BigInt(amount), code);

  console.log([
    '# SettleNG payment receipt',
    '',
    '| Field | Confirmed on Celo mainnet |',
    '| --- | --- |',
    `| ERC-8004 agent | \`${agentId}\` on \`${agentRegistry}\` |`,
    `| Agent registration | [CeloScan](${explorer}/tx/${registration}) |`,
    `| Textile conversion | [CeloScan](${explorer}/tx/${swap}) |`,
    `| Contractor payout | [CeloScan](${explorer}/tx/${payout}) |`,
    `| USD₮ debited | ${formatAmount(spent.toString(), 2)} USD₮ |`,
    `| cNGN delivered | ${formatAmount(delivered.toString())} cNGN |`,
    `| Loops attribution tag | \`${code}\` |`,
    `| Paid at | ${new Date(Number(block.timestamp) * 1000).toISOString()} |`,
  ].join('\n'));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not verify the Celo payment proof.');
  process.exitCode = 1;
});
