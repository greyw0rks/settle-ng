import Link from 'next/link';
import { ArrowRightLeft, ArrowUpRight } from 'lucide-react';

export function SiteHeader() {
  return <>
    <a className="site-skip" href="#main-content">Skip to content</a>
    <header className="site-frame site-header">
      <Link href="/" className="site-brand"><ArrowRightLeft aria-hidden="true" size={25} strokeWidth={2.6} />SettleNG</Link>
      <nav aria-label="Site navigation">
        <Link href="/#how-it-works">How it works</Link>
        <Link href="/submit">For contractors</Link>
        <Link href="/#faq">FAQ</Link>
      </nav>
      <Link href="/workspace" className="site-button site-button-header">Open workspace<ArrowUpRight aria-hidden="true" size={16} /></Link>
    </header>
  </>;
}

export function SiteFooter() {
  return <footer className="site-frame site-footer">
    <Link href="/" className="site-brand"><ArrowRightLeft aria-hidden="true" size={22} strokeWidth={2.6} />SettleNG</Link>
    <nav aria-label="Resources">
      <Link href="/builders">Builder program</Link>
      <a href="https://celo.org/">Celo<ArrowUpRight aria-hidden="true" size={14} /></a>
      <a href="https://docs.textilecredit.com/api/v2/rfq">Textile FX<ArrowUpRight aria-hidden="true" size={14} /></a>
      <a href="/agent.json">Agent metadata<ArrowUpRight aria-hidden="true" size={14} /></a>
    </nav>
  </footer>;
}
