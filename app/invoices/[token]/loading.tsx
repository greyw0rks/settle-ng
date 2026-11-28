import { LoadingIndicator, LoadingSummary } from '../../loading-indicator';
import { PaymentPage } from '../../payment-page';

export default function Loading() {
  return <PaymentPage title="Invoice status">
    <div className="settings-details">
      <LoadingIndicator>Loading invoice status…</LoadingIndicator>
      <LoadingSummary />
    </div>
  </PaymentPage>;
}
