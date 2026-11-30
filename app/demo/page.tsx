import type { Metadata } from 'next';
import { SiteFooter, SiteHeader } from '../site-chrome';

export const metadata: Metadata = {
  title: 'Demo',
  description: 'Watch a SettleNG invoice walkthrough and see the confirmed Celo agent registration.',
};

export default function Demo() {
  return <div className="site site-inner">
    <SiteHeader />
    <main id="main-content" className="site-frame demo-page">
      <h1>SettleNG walkthrough</h1>
      <p>Follow a sample invoice through submission, budget approval, and contractor tracking.</p>
      <video controls playsInline preload="metadata" poster="/settleng-demo-poster.webp">
        <source src="/settleng-demo.mp4" type="video/mp4" />
        <track kind="captions" srcLang="en" label="English" src="/settleng-demo.vtt" />
        <a href="/settleng-demo.mp4">Download the walkthrough</a>
      </video>
      <a className="site-text-link" href="https://celoscan.io/tx/0x50c7f5d1a35ad461c216a9af17acecbdd992843c4544b351d44b8f898993cf23">View the confirmed Celo registration</a>
    </main>
    <SiteFooter />
  </div>;
}
