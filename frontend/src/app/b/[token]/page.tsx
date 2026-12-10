'use client';

import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { Loader2 } from 'lucide-react';
import { TicketVisual } from '@/components/billetterie/TicketCard';
import { AppOnlyNotice } from '@/components/billetterie/AppOnlyNotice';

interface LinkedTicket {
  ticketId: string; serialNumber: string; status: 'VALID' | 'USED' | 'CANCELLED' | string;
  holderName: string | null; category: string; price: number; currency: string;
  event: { id: string; name: string; venue: string; city: string; startDate: string; timeZone: string };
  appOnly: boolean; phone: string | null; qrTag: string | null;
}

/** A ticket opened from the link of its SMS (sent from the ZAYA app): its QR, or where to find it */
export default function TicketLinkPage() {
  const { token } = useParams<{ token: string }>();
  const { data: t, isLoading, error } = useQuery({
    queryKey: ['ticket-link', token],
    queryFn: async () => {
      const r = await axios.get(`/api/public/tickets/${token}`);
      return (r.data?.data ?? r.data) as LinkedTicket;
    },
    retry: false,
  });

  return (
    <div className="min-h-screen bg-white px-6 pb-16 pt-10 text-black">
      <div className="mx-auto max-w-[420px]">
        {isLoading && <Loader2 className="mx-auto mt-24 h-10 w-10 animate-spin" />}
        {error && (
          <div className="mt-24 text-center">
            <h1 className="text-2xl font-black uppercase">Lien expiré</h1>
            <p className="mt-3 text-[15px] text-[#555]">
              Ce billet a été transféré, ou le lien est incomplet. Ouvrez vos billets dans l&apos;app ZAYA, ou demandez un nouveau SMS depuis l&apos;app.
            </p>
          </div>
        )}
        {t && (
          <>
            <h1 className="text-3xl font-black uppercase leading-none tracking-tight">Votre billet</h1>
            <p className="mt-2 text-lg font-semibold">{t.event.name}</p>
            {t.appOnly ? (
              <AppOnlyNotice count={1} phone={t.phone} className="mt-8" />
            ) : t.status !== 'VALID' ? (
              <p className="mt-8 rounded-[20px] border border-black p-5 text-[15px]">
                {t.status === 'USED' ? 'Ce billet a déjà servi à l’entrée.' : 'Ce billet a été annulé.'}
              </p>
            ) : (
              <div className="mt-8 flex justify-center">
                <TicketVisual data={{
                  ticketId: t.ticketId, serialNumber: t.serialNumber, qrTag: t.qrTag, holderName: t.holderName ?? '',
                  eventName: t.event.name, templateName: t.category, price: t.price, currency: t.currency,
                  eventStart: t.event.startDate, eventTimeZone: t.event.timeZone, eventVenue: t.event.venue, eventCity: t.event.city,
                }} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
