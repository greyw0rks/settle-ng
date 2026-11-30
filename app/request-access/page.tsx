import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { SiteFooter, SiteHeader } from '../site-chrome';
import { AccessRequestForm } from './access-request-form';

export const metadata: Metadata = {
  title: 'Request workspace access',
  description: 'Request a SettleNG workspace for your agency.',
};

export default function RequestAccessPage() {
  return <div className="site site-inner">
    <SiteHeader />
    <main id="main-content" className="site-frame site-inner-main">
      <div className="site-form-panel">
        <h1 className="site-heading">Request workspace access.</h1>
        <p>Tell us who will manage payments. We’ll follow up by email about setting up your agency workspace.</p>
        <AccessRequestForm />
        <Link href="/workspace" className="site-text-link">Already have access?<ArrowUpRight aria-hidden="true" size={16} /></Link>
      </div>
    </main>
    <SiteFooter />
  </div>;
}
