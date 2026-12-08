'use client';

import { useEffect, useState } from 'react';
import { Check, Link2, Share2 } from 'lucide-react';

/** WhatsApp's mark (lucide has none) */
function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M17.5 14.4c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.1c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4.9 2.9.8 3.4.7.6-.1 1.7-.7 2-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.3zM12 21.8c-1.8 0-3.5-.5-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4c-1-1.6-1.5-3.4-1.5-5.2C2.2 6.6 6.6 2.2 12 2.2c2.6 0 5.1 1 6.9 2.9 1.8 1.8 2.9 4.3 2.9 6.9 0 5.4-4.4 9.8-9.8 9.8zm8.3-18.1C18.1 1.4 15.1.2 12 .2 5.5.2.2 5.5.2 12c0 2.1.5 4.1 1.6 5.9L.1 24l6.3-1.6c1.7.9 3.7 1.4 5.6 1.4 6.5 0 11.8-5.3 11.8-11.8 0-3.2-1.2-6.1-3.5-8.3z" />
    </svg>
  );
}

/**
 * Sharing a race or a search: the phone's own share sheet when there is one, WhatsApp (most
 * used in the DRC) and copying the link.
 */
export function ShareButtons({ title, path, compact = false }: { title: string; path?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  // Known once in the browser: the server renders the page without it
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare('share' in navigator), []);
  const url = () => `${window.location.origin}${path ?? window.location.pathname}`;
  const native = async () => {
    try { await navigator.share({ title, url: url() }); } catch { /* dismissed */ }
  };
  const copy = async () => {
    await navigator.clipboard?.writeText(url()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const whatsapp = () => window.open(`https://wa.me/?text=${encodeURIComponent(`${title} — ${url()}`)}`, '_blank', 'noopener');
  const btn = compact
    ? 'flex h-9 w-9 items-center justify-center rounded-full border border-[#ccc] bg-white hover:border-black'
    : 'inline-flex h-10 items-center gap-2 rounded-full border border-black px-4 text-sm font-semibold';
  return (
    <div className="flex gap-2">
      <button type="button" onClick={whatsapp} className={btn} aria-label="Partager sur WhatsApp"><WhatsAppIcon className="h-4 w-4" />{!compact && 'WhatsApp'}</button>
      <button type="button" onClick={copy} className={btn} aria-label="Copier le lien">
        {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}{!compact && (copied ? 'Lien copié' : 'Copier le lien')}
      </button>
      {canShare && (
        <button type="button" onClick={native} className={btn} aria-label="Partager"><Share2 className="h-4 w-4" />{!compact && 'Partager'}</button>
      )}
    </div>
  );
}
