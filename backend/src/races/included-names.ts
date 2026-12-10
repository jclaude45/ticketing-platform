/**
 * What a registration may include, as stored (Race settings « included ») and as said to the
 * runners: the same names as on the race page (frontend lib/runner.ts INCLUDED_NAMES)
 */
export const INCLUDED_NAMES: Record<string, string> = {
  MEDAL: 'Médaille', TIMING_CHIP: 'Puce de chronométrage', TSHIRT: 'T-shirt', REFRESHMENTS: 'Ravitaillements',
  BAG_DROP: 'Consigne', MEDICAL: 'Assistance médicale',
};

/** « médaille, puce de chronométrage, t-shirt » for a sentence; unknown entries as typed */
export function includedText(codes: string[]): string {
  return codes
    .map((c) => c.trim()).filter(Boolean)
    .map((c) => INCLUDED_NAMES[c] ?? c)
    .map((n, i) => (i === 0 && n === 'T-shirt' ? n : n.charAt(0).toLowerCase() + n.slice(1)))
    .join(', ');
}
