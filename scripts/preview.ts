import { formatAmount, parseAmount } from '../lib/amount';
import { previewQuote } from '../lib/textile';

async function main() {
  const input = process.argv[2];
  const amount = input && parseAmount(input);
  if (!amount) throw new Error('Provide an exact cNGN amount, for example npm run quote -- 50000.');
  const preview = await previewQuote(amount);
  console.log(`Textile indicative quote for ${formatAmount(amount)} cNGN: ${formatAmount(preview.cost, 2)} USD₮ before CELO gas.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Textile preview unavailable.');
  process.exitCode = 1;
});
