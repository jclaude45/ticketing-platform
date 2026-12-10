import type { Metadata } from 'next';

// Personal ticket links (SMS from the ZAYA app): never in search engines
export const metadata: Metadata = { title: 'Votre billet', robots: { index: false, follow: false } };

export default function TicketLinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
