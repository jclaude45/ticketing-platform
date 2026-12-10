import type { Metadata } from 'next';
import { pageMeta } from '@/lib/seo';
import { SiteHeader } from '@/components/site/SiteHeader';
import { SiteFooter } from '@/components/site/SiteFooter';

export const metadata: Metadata = pageMeta({
  title: 'L’app ZAYA',
  description: 'Vos billets, vos sorties et vos dossards dans l’app ZAYA : connexion par SMS, billets accessibles même sans connexion.',
  path: '/app',
});

// Store pages of the buyers' app, set on the server once it is published
const IOS_URL = process.env.NEXT_PUBLIC_ZAYA_APP_IOS_URL;
const ANDROID_URL = process.env.NEXT_PUBLIC_ZAYA_APP_ANDROID_URL;

const POINTS = [
  'Connexion avec votre numéro de téléphone, sans mot de passe',
  'Vos billets et vos dossards, même sans connexion',
  'QR code en direct pour les événements où l’entrée se fait par l’app',
  'Transfert d’un billet à un proche, par son numéro',
];

export default function AppPage() {
  const stores = [
    IOS_URL && { href: IOS_URL, label: 'App Store' },
    ANDROID_URL && { href: ANDROID_URL, label: 'Google Play' },
  ].filter(Boolean) as { href: string; label: string }[];

  return (
    <div className="min-h-screen bg-white text-black">
      <SiteHeader variant="landing" />
      <section className="px-6 pb-20 pt-16 text-center lg:pb-28 lg:pt-28">
        <h1 className="t-display">L&apos;app ZAYA</h1>
        <p className="t-lead mx-auto mt-8 max-w-[640px] text-[#222]">Toutes vos sorties, vos billets et vos dossards dans votre téléphone.</p>
        {stores.length ? (
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            {stores.map((s) => (
              <a key={s.label} href={s.href} className="inline-block rounded-full bg-black px-6 py-3 text-lg uppercase text-white transition-opacity hover:opacity-85">
                {s.label}
              </a>
            ))}
          </div>
        ) : (
          <p className="mx-auto mt-10 inline-block rounded-full border border-black px-6 py-3 text-lg">Bientôt sur l&apos;App Store et Google Play</p>
        )}
        <ul className="mx-auto mt-14 max-w-[520px] space-y-3 text-left text-[17px]">
          {POINTS.map((p) => (
            <li key={p} className="border-b border-[#ddd] pb-3">{p}</li>
          ))}
        </ul>
      </section>
      <SiteFooter />
    </div>
  );
}
