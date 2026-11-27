import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import './site.css';

export const metadata: Metadata = {
  title: { default: 'SettleNG', template: '%s | SettleNG' },
  description: 'Approve a USD₮ budget, settle a cNGN invoice, and share the receipt.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
