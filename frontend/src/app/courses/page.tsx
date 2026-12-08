import type { Metadata } from 'next';
import { Suspense } from 'react';
import { pageMeta } from '@/lib/seo';
import { CoursesView } from '@/components/courses/CoursesView';

// The section is for search engines (the layout keeps registration pages out of them)
export const metadata: Metadata = {
  ...pageMeta({
    title: 'Courses à pied en RDC : marathons, semi-marathons, 10 km',
    description: 'Toutes les courses à pied à venir à Kinshasa et en RDC : marathon, semi-marathon, 10 km, trail. Inscription en ligne par Mobile Money, dossard et QR de retrait.',
    path: '/courses',
  }),
  robots: { index: true, follow: true },
};

export default function CoursesPage() {
  return <Suspense><CoursesView /></Suspense>;
}
