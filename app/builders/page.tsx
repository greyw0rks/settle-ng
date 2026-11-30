import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUpRight, Download } from 'lucide-react';
import { builderWinner } from '../../lib/builder-entries';
import { pool } from '../../lib/db';
import { SiteFooter, SiteHeader } from '../site-chrome';
import { BuilderEntryForm } from './builder-entry-form';
import './builders.css';

const title = 'SettleNG Builder Program';
const description = 'Build an interactive SettleNG payout prototype using our brand kit and all five design skills. The first qualifying entry earns $5.';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { title, description, url: 'https://settlengx.vercel.app/builders', type: 'website' },
  twitter: { card: 'summary', title, description, images: ['https://settlengx.vercel.app/builders/settleng-mark.png'] },
};

const skills = [
  ['Impeccable', 'https://impeccable.style/'],
  ['Design Taste Frontend', 'https://github.com/Leonxlnx/taste-skill'],
  ['Anthropic Frontend Design', 'https://github.com/anthropics/skills/tree/main/skills/frontend-design'],
  ['Emil Design Engineering', 'https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng'],
  ['Garden Web Design Engineer', 'https://github.com/ConardLi/garden-skills/tree/main/skills/web-design-engineer'],
];

const steps = [
  ['Submit an invoice', 'Enter a sample cNGN invoice and a contractor’s receiving address.'],
  ['Approve a budget', 'Review the invoice and approve a maximum USD₮ spend.'],
  ['Review the conversion', 'Show a simulated Textile FX quote and whether it fits the approved cap.'],
  ['Pay and open the receipt', 'Simulate the cNGN payout and show a receipt with the amounts spent and received.'],
];

async function entryStatus() {
  try {
    return await builderWinner(pool()) ? 'closed' : 'open';
  } catch {
    return 'unavailable';
  }
}

export default async function BuildersPage() {
  const status = await entryStatus();
  return <div className="site">
    <SiteHeader />
    <main id="main-content" className="site-frame builder-main">
      <section className="builder-hero" aria-labelledby="builder-title">
        <div className="builder-intro">
          <h1 id="builder-title">Build the SettleNG prototype.</h1>
          <p>Make a payout people can click through, from a Nigerian contractor’s invoice to the cNGN receipt.</p>
          <div className="builder-actions">
            <a href="#submit-prototype" className="site-button site-button-primary">
              {status === 'open' ? 'Submit prototype' : 'View entry status'}<ArrowDown aria-hidden="true" size={18} />
            </a>
            <a href="/builders/SettleNG-brand-kit.zip" download className="site-text-link">
              <Download aria-hidden="true" size={18} />Download brand kit
            </a>
          </div>
        </div>
        <div className="builder-prize" aria-label="Five dollar prize for the first qualifying submission">
          <Image src="/builders/settleng-mark.png" width={64} height={64} alt="" priority />
          <div><p className="builder-prize-value">$5</p><p>First qualifying submission</p></div>
          <span className="builder-corridor">USD₮ <ArrowRight aria-hidden="true" size={18} /> cNGN</span>
        </div>
      </section>

      <div className="builder-content">
        <div className="builder-brief">
          <section aria-labelledby="builder-flow">
            <h2 id="builder-flow">The flow to build</h2>
            <p>Use the SettleNG brand kit and sample data for a browser-ready prototype.</p>
            <ol className="builder-steps">
              {steps.map(([name, detail]) => <li key={name}><h3>{name}</h3><p>{detail}</p></li>)}
            </ol>
            <Link href="/demo" className="site-text-link">Watch the SettleNG walkthrough<ArrowUpRight aria-hidden="true" size={16} /></Link>
          </section>
          <section aria-labelledby="builder-skills">
            <h2 id="builder-skills">Use all five skills</h2>
            <ul className="builder-skills">
              {skills.map(([name, href]) => <li key={name}>
                <a href={href} target="_blank" rel="noreferrer">{name}<ArrowUpRight aria-hidden="true" size={16} /></a>
              </li>)}
            </ul>
          </section>
        </div>

        <section id="submit-prototype" tabIndex={-1} className="builder-entry" aria-labelledby="builder-entry-title">
          <h2 id="builder-entry-title">Submit your prototype</h2>
          {status === 'open' && <>
            <p>Send a live link and show how you used each skill. We review entries in the order they arrive and contact the winner on X.</p>
            <BuilderEntryForm />
          </>}
          {status === 'closed' && <p>Entries are closed. We’ve selected the first qualifying submission.</p>}
          {status === 'unavailable' && <p>The entry form is temporarily unavailable. Refresh the page to try again.</p>}
        </section>
      </div>
    </main>
    <SiteFooter />
  </div>;
}
