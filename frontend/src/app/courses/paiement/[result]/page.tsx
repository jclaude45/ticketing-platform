'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { PaymentWait } from '@/components/courses/PaymentWait';

/** Return from FlexPay's card page: success, cancel or decline (the status decides, not the address) */
function Result() {
  const { result } = useParams<{ result: string }>();
  const reference = useSearchParams().get('reference');
  if (!reference) {
    return <p className="text-center text-[#555]">Lien incomplet. <Link href="/courses/mes-inscriptions" className="underline">Mes inscriptions</Link></p>;
  }
  return <PaymentWait reference={reference} mobileMoney={false} key={result} />;
}

export default function CardReturnPage() {
  return <Suspense><Result /></Suspense>;
}
