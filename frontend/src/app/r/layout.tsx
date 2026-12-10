import type { Metadata } from 'next';

// Runners' personal links (race SMS and e-mails): never in search engines
export const metadata: Metadata = { title: 'Mon dossard', robots: { index: false, follow: false } };

export default function RunnerLinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
