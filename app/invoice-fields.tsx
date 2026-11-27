import { parseAmount } from '../lib/amount';

export function invoiceFields(form: HTMLFormElement) {
  const data = new FormData(form);
  const amount = parseAmount(String(data.get('amount')));
  if (!amount) throw new Error('Enter a positive cNGN amount with up to six decimal places.');
  return {
    reference: data.get('reference'), description: data.get('description'), recipient: data.get('recipient'),
    amount, dueDate: data.get('dueDate'),
  };
}

export function InvoiceFields({ readOnly = false }: { readOnly?: boolean }) {
  return <>
    <label>Invoice reference<input name="reference" maxLength={40} required placeholder="INV-014" readOnly={readOnly} /></label>
    <label>Description<input name="description" maxLength={120} required placeholder="Design retainer" readOnly={readOnly} /></label>
    <label>Contractor’s Celo wallet<input name="recipient" maxLength={42} autoComplete="off" spellCheck={false} required placeholder="0x…" readOnly={readOnly} /></label>
    <label>Invoice amount in cNGN<input name="amount" inputMode="decimal" required placeholder="50000" maxLength={19} readOnly={readOnly} /></label>
    <label>Due date (optional)<input type="date" name="dueDate" readOnly={readOnly} /></label>
  </>;
}
