import { PaymentPage } from '../../payment-page';
import { LoadingIndicator, LoadingSummary } from '../../loading-indicator';

export default function LoadingReceipt() {
  return <PaymentPage title="Payment receipt">
    <LoadingIndicator>Loading payment receipt…</LoadingIndicator>
    <div className="settings-details loading-panel"><LoadingSummary /></div>
  </PaymentPage>;
}
