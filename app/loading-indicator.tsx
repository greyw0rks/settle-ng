import { LoaderCircle } from 'lucide-react';

export function LoadingIndicator({ children }: { children: string }) {
  return <p className="loading-indicator" role="status">
    <LoaderCircle aria-hidden="true" size={21} strokeWidth={2.2} />{children}
  </p>;
}

export function LoadingSummary() {
  return <div className="loading-summary" aria-hidden="true">
    <span className="skeleton-line" />
    <span className="skeleton-line" />
    <span className="skeleton-line" />
  </div>;
}
