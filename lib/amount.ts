const atomicScale = 1_000_000n;

export function parseAmount(input: string): string | undefined {
  const amount = input.trim();
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(amount)) return undefined;
  const [whole, fraction = ''] = amount.split('.');
  const atomic = BigInt(whole) * atomicScale + BigInt(fraction.padEnd(6, '0'));
  return atomic > 0n ? atomic.toString() : undefined;
}

export function formatAmount(amount: string, minimumDecimals = 0, grouped = true) {
  const atomic = BigInt(amount);
  const whole = atomic / atomicScale;
  const fraction = (atomic % atomicScale).toString().padStart(6, '0').replace(/0+$/, '');
  const decimals = fraction.padEnd(minimumDecimals, '0');
  const integer = grouped ? whole.toLocaleString('en-US') : whole.toString();
  return decimals ? `${integer}.${decimals}` : integer;
}
