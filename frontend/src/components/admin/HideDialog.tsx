'use client';

import { useState } from 'react';
import { Loader2, X } from 'lucide-react';

/** Asks the reason before taking a place or an event off the app and the site (logged) */
export function HideDialog({
  title, subtitle, presets, pending, onConfirm, onClose,
}: {
  title: string;
  subtitle?: string;
  presets: string[];
  pending: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <form
        onSubmit={e => { e.preventDefault(); if (reason.trim()) onConfirm(reason.trim()); }}
        className="relative w-full max-w-md rounded-[18px] border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-700 dark:bg-gray-900"
      >
        <button type="button" onClick={onClose} aria-label="Fermer" className="absolute right-4 top-4 rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-black dark:hover:bg-gray-800">
          <X className="h-4 w-4" />
        </button>
        <h3 className="pr-8 text-lg font-bold text-black dark:text-white">{title}</h3>
        {subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}
        <p className="mt-4 text-sm font-medium text-black dark:text-white">Motif</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {presets.map(p => (
            <button
              key={p}
              type="button"
              onClick={() => setReason(p)}
              className={`rounded-full border px-3 py-1 text-sm ${reason === p ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black' : 'border-gray-200 text-gray-600 hover:border-black dark:border-gray-700 dark:text-gray-300'}`}
            >
              {p}
            </button>
          ))}
        </div>
        <textarea
          value={reason}
          onChange={e => setReason(e.target.value)}
          rows={2}
          maxLength={300}
          placeholder="Ou écrivez le motif"
          className="mt-3 w-full resize-none rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] text-black focus:border-black focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
        />
        <p className="mt-2 text-xs text-gray-500">Rien n’est supprimé : vous pourrez le réafficher à tout moment. L’action est notée dans le journal d’audit.</p>
        <button type="submit" disabled={pending || !reason.trim()} className="btn-primary mt-5 h-11 w-full gap-2 disabled:opacity-50">
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          Masquer
        </button>
      </form>
    </div>
  );
}
