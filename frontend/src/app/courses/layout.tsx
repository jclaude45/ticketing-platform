import type { Metadata } from 'next';
import { SiteHeader } from '@/components/site/SiteHeader';
import { SiteFooter } from '@/components/site/SiteFooter';

// Registration, account and payment pages: nothing for search engines (the race page is in /billetterie)
export const metadata: Metadata = { title: 'Courses — ZAYA', robots: { index: false, follow: false } };

export default function CoursesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-white text-black">
      <SiteHeader variant="billetterie" />
      <main className="mx-auto w-full max-w-[1000px] flex-1 px-5 pb-16 pt-8 lg:pt-14">{children}</main>
      <SiteFooter />
    </div>
  );
}
