import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowLeftRight, ArrowRight, ArrowUpRight, ChevronDown, FileText, ReceiptText, ShieldCheck } from 'lucide-react';
import { SiteFooter, SiteHeader } from './site-chrome';

export const metadata: Metadata = {
  title: { absolute: 'SettleNG | Pay Nigerian contractors in cNGN' },
  description: 'Approve a USD₮ budget, pay the exact cNGN amount on a Nigerian contractor’s invoice, and share a verified Celo receipt.',
  openGraph: {
    type: 'website',
    title: 'SettleNG | Pay Nigerian contractors in cNGN',
    description: 'Stablecoin invoice payments for agencies and Nigerian contractors on Celo.',
  },
};

const steps = [
  { title: 'Submit an invoice', description: 'The contractor enters the cNGN amount and their Celo wallet.', icon: FileText },
  { title: 'Approve the budget', description: 'The agency signs a maximum USD₮ spend and an expiry for the invoice.', icon: ShieldCheck },
  { title: 'Convert with Textile', description: 'SettleNG requests the exact cNGN amount and pauses if the quote exceeds the cap.', icon: ArrowLeftRight },
  { title: 'Pay and verify', description: 'SettleNG verifies the contractor’s transfer and provides a receipt with both Celo transactions.', icon: ReceiptText },
];

const questions = [
  {
    title: 'What does the contractor receive?',
    answer: 'They receive the exact cNGN amount on the invoice in their Celo wallet. cNGN is a naira-denominated stablecoin.',
  },
  {
    title: 'What if the exchange price moves?',
    answer: 'The payer-side worker requests a firm Textile quote before conversion. If the cost is above the signed USD₮ cap, the payment pauses. The agency can retry within the approval window or sign a new cap.',
  },
  {
    title: 'Who controls the payment wallet?',
    answer: 'The agency runs the settlement worker with its own Celo wallet. The signing key stays on the agency’s machine, and transaction fees are paid separately in CELO.',
  },
  {
    title: 'How do both sides verify payment?',
    answer: 'After the exact transfer is confirmed, the agency can share a receipt with the contractor. It includes the invoice reference, amount received, USD₮ spent, and links to the Textile swap and payout on Celo.',
  },
];

export default function Home() {
  return <div className="site">
    <SiteHeader />
    <main id="main-content">
      <section className="site-frame site-hero" aria-labelledby="home-title">
        <div className="hero-copy">
          <h1 id="home-title">Pay in USD₮.<br /><span>Settle in cNGN.</span></h1>
          <p>Pay Nigerian contractors the exact amount they invoice. Approve a USD₮ limit and share a receipt after payment.</p>
          <div className="hero-actions">
            <Link href="/workspace" className="site-button site-button-primary">Open workspace<ArrowUpRight aria-hidden="true" size={19} /></Link>
            <a href="#how-it-works" className="site-text-link">How it works<ArrowDown aria-hidden="true" size={17} /></a>
          </div>
        </div>
        <figure className="hero-image">
          <Image src="/site/contractor-workspace.webp" alt="A woman with a laptop at her desk" width={1100} height={733}
            sizes="(max-width: 820px) 94vw, (max-width: 1360px) 49vw, 670px" preload />
        </figure>
      </section>

      <dl className="site-frame corridor" aria-label="Payment corridor">
        <div className="corridor-cell"><dt>Agency pays</dt><dd>USD₮</dd></div>
        <div className="corridor-cell"><dt>Conversion</dt><dd>Textile FX</dd></div>
        <div className="corridor-cell"><dt>Contractor receives</dt><dd>cNGN</dd></div>
        <div className="corridor-cell"><dt>Settlement network</dt><dd>Celo mainnet</dd></div>
      </dl>

      <section id="how-it-works" className="site-frame workflow" aria-labelledby="workflow-title">
        <h2 id="workflow-title" className="site-heading">From invoice to receipt.</h2>
        <ol className="workflow-steps">
          {steps.map(({ title, description, icon: Icon }) => <li key={title}>
            <span className="workflow-icon"><Icon aria-hidden="true" size={25} strokeWidth={1.75} /></span>
            <div><h3>{title}</h3><p>{description}</p></div>
          </li>)}
        </ol>
      </section>

      <section id="for-contractors" className="site-frame contractor-section" aria-labelledby="contractor-title">
        <Image src="/site/design-workspace.webp" alt="A designer using a drawing tablet beside their laptop" width={850} height={569}
          sizes="(max-width: 820px) 94vw, 48vw" />
        <div className="contractor-copy">
          <h2 id="contractor-title" className="site-heading">Have an invoice to send?</h2>
          <p>Ask your agency for its SettleNG link. Submit your invoice with the amount in cNGN and the Celo wallet where you want to receive it.</p>
          <Link href="/submit" className="site-text-link">Open an invoice link<ArrowRight aria-hidden="true" size={19} /></Link>
        </div>
      </section>

      <section id="faq" className="site-frame site-faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className="site-heading">Common questions.</h2>
        <div className="faq-list">
          {questions.map(({ title, answer }) => <details key={title}>
            <summary>{title}<ChevronDown aria-hidden="true" size={21} /></summary>
            <p>{answer}</p>
          </details>)}
        </div>
      </section>
    </main>
    <SiteFooter />
  </div>;
}
