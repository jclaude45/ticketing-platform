import Link from 'next/link';
import { Smartphone } from 'lucide-react';

/**
 * « Billets uniquement dans l'app »: the order shows no QR (it would be a fixed one, refused
 * at the door). The tickets are in the ZAYA app, under the number given at checkout.
 */
export function AppOnlyNotice({ count, phone, className = '' }: { count: number; phone?: string | null; className?: string }) {
  return (
    <div className={`rounded-[20px] border border-black p-5 text-left ${className}`}>
      <div className="flex items-start gap-3">
        <Smartphone className="mt-0.5 h-6 w-6 flex-shrink-0" strokeWidth={1.6} />
        <div>
          <p className="text-lg font-bold">{count > 1 ? 'Vos billets sont' : 'Votre billet est'} dans l&apos;app ZAYA</p>
          <p className="mt-1 text-[15px] text-[#555]">
            Pour cet événement, l&apos;entrée se fait uniquement avec l&apos;application : le QR code change toutes les 30 secondes,
            une capture d&apos;écran ou une impression est refusée.
            {phone ? <> Connectez-vous dans l&apos;app avec le numéro <strong className="text-black">{phone}</strong> : un code vous est envoyé par SMS.</> : null}
          </p>
          <Link href="/app" className="mt-4 inline-flex h-11 items-center rounded-full bg-black px-6 text-sm font-bold uppercase text-white">
            Télécharger l&apos;app
          </Link>
        </div>
      </div>
    </div>
  );
}
