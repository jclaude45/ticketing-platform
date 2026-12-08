'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { isSignedIn, runnerApi, runnerError } from '@/lib/runner';

/** Whether this browser holds a ZAYA account session, kept in step with sign-in and sign-out */
export function useSignedIn() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    const sync = () => setSignedIn(isSignedIn());
    sync();
    window.addEventListener('zaya-compte', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('zaya-compte', sync); window.removeEventListener('storage', sync); };
  }, []);
  return signedIn;
}

const field = 'h-12 w-full rounded-xl border border-[#ccc] bg-white px-4 text-[16px] text-black focus:border-black focus:outline-none';

/**
 * Sign-in with the phone number and a 6-digit SMS code: the same ZAYA account as the app.
 * Signing in here ends the session of another phone (one device at a time, as in the app).
 */
export function PhoneSignIn({ title = 'Connecte-toi avec ton numéro', why }: { title?: string; why?: string }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true); setError(null);
    try {
      await runnerApi.sendCode(phone);
      setStep('code');
    } catch (err) {
      setError(runnerError(err, 'Le code n’a pas pu partir. Réessaie.'));
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    setBusy(true); setError(null);
    try {
      await runnerApi.verify(phone, code);
    } catch (err) {
      setError(runnerError(err, 'Code incorrect'));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md rounded-[20px] border border-[#ddd] p-6">
      <h2 className="text-2xl font-bold">{title}</h2>
      <p className="mt-2 text-[15px] text-[#555]">
        {why ?? 'Le même compte que l’appli ZAYA : ton numéro de téléphone et un code reçu par SMS, sans mot de passe.'}
      </p>
      <form
        className="mt-5 space-y-3"
        onSubmit={e => { e.preventDefault(); step === 'phone' ? send() : verify(); }}
      >
        {step === 'phone' ? (
          <input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" required placeholder="Ton numéro (081…, 089…, +243…)" className={field} />
        ) : (
          <>
            <p className="text-sm text-[#555]">Code envoyé par SMS au {phone}. <button type="button" onClick={() => { setStep('phone'); setCode(''); }} className="underline">Changer</button></p>
            <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" required autoFocus placeholder="Code à 6 chiffres" className={`${field} tracking-[0.4em]`} />
          </>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy || (step === 'code' && code.length !== 6)} className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-black text-[16px] font-bold uppercase text-white disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {step === 'phone' ? 'Recevoir le code' : 'Me connecter'}
        </button>
      </form>
      <p className="mt-4 text-xs text-[#777]">Une session à la fois : te connecter ici déconnecte l’appli ZAYA sur ton téléphone.</p>
    </div>
  );
}
