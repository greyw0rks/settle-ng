import type { Metadata } from 'next';
import { FileText } from 'lucide-react';
import { SiteFooter, SiteHeader } from '../site-chrome';
import { InvoiceLinkForm } from './invoice-link-form';

export const metadata: Metadata = {
  title: 'Open an invoice link',
  description: 'Open the invoice submission link shared by your agency.',
};

export default function InvoiceLinkPage() {
  return <div className="site site-inner">
    <SiteHeader />
    <main id="main-content" className="site-frame site-inner-main">
      <div className="site-form-panel">
        <span className="workflow-icon"><FileText aria-hidden="true" size={25} strokeWidth={1.75} /></span>
        <h1 className="site-heading">Open an invoice link.</h1>
        <p>Paste the SettleNG link your agency shared. If you need a link, ask your agency to send one.</p>
        <InvoiceLinkForm />
      </div>
    </main>
    <SiteFooter />
  </div>;
}
