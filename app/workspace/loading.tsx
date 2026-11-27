import { PaymentPage } from '../payment-page';
import { LoadingIndicator, LoadingSummary } from '../loading-indicator';

export default function LoadingWorkspace() {
  return <PaymentPage title="Payment workspace">
    <LoadingIndicator>Loading workspace…</LoadingIndicator>
    <div className="settings-details loading-panel"><LoadingSummary /></div>
  </PaymentPage>;
}
