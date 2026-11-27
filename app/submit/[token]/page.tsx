import { notFound } from 'next/navigation';
import { webConfig } from '../../../lib/config';
import { hasIntakeAccess } from '../../../lib/web-access';
import { PaymentPage } from '../../payment-page';
import { InvoiceSubmission } from './submission';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Submit an invoice', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function SubmitPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token) || !process.env.WORKSPACE_ACCESS_KEY || !hasIntakeAccess(token, webConfig().accessKey)) notFound();

  return <PaymentPage title="Submit an invoice">
    <InvoiceSubmission token={token} />
  </PaymentPage>;
}
