import type { Metadata } from 'next';
import { Workspace } from './workspace';

export const metadata: Metadata = {
  title: 'Payment workspace',
  robots: { index: false, follow: false },
};

export default function WorkspacePage() {
  return <Workspace />;
}
