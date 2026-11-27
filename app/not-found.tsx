import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { SiteFooter, SiteHeader } from './site-chrome';

export default function NotFound() {
  return <div className="site site-inner">
    <SiteHeader />
    <main id="main-content" className="site-frame site-inner-main">
      <div className="site-form-panel">
        <h1 className="site-heading">Page unavailable.</h1>
        <p>If you followed an invoice or receipt link, ask the agency for a current link.</p>
        <Link href="/" className="site-button site-button-primary">Back to SettleNG<ArrowRight aria-hidden="true" size={18} /></Link>
      </div>
    </main>
    <SiteFooter />
  </div>;
}
