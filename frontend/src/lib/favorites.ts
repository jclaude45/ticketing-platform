/**
 * Favourite events, kept on this device (no account needed): the heart of an event page and
 * of the « Courses » cards. Every change is announced so open views stay in step.
 */
const KEY = 'zaya_favoris';
const EVENT = 'zaya-favoris';

export function readFavorites(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}

/** Adds or removes an event; returns whether it is now a favourite */
export function toggleFavorite(id: string): boolean {
  const favs = readFavorites();
  const next = favs.includes(id) ? favs.filter(f => f !== id) : [...favs, id];
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(EVENT));
  return next.includes(id);
}

export function onFavoritesChange(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener('storage', fn);
  return () => { window.removeEventListener(EVENT, fn); window.removeEventListener('storage', fn); };
}
