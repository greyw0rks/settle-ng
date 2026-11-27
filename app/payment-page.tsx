import type { ReactNode } from 'react';
import Link from 'next/link';

export function PaymentPage({ title, children }: { title: string; children: ReactNode }) {
  return <main className="shell receipt-page">
    <header className="topbar">
      <Link className="brand" href="/" prefetch={false}>SettleNG</Link>
      <span className="network"><span aria-hidden="true" />Celo mainnet</span>
    </header>
    <div className="surface main-pane">
      <div className="page-heading"><h1>{title}</h1></div>
      {children}
    </div>
  </main>;
}
