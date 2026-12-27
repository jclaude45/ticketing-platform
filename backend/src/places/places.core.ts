/**
 * Pure rules of the places (no database): names, distances, duplicates, ZAYA categories and
 * Kinshasa communes. Shared by the import (places.cli), the public routes and the back-office.
 */

/** ZAYA categories (brief, section 4), in display order; the list is editable later */
export const CATEGORIES: { key: string; label: string }[] = [
  { key: 'bar', label: 'Bar' },
  { key: 'lounge', label: 'Lounge et boîte de nuit' },
  { key: 'restaurant', label: 'Restaurant' },
  { key: 'cafe', label: 'Café et snack' },
  { key: 'hotel', label: 'Hôtel' },
  { key: 'hall', label: 'Salle de fête et d\'événements' },
  { key: 'worship', label: 'Église et lieu de culte' },
  { key: 'sport', label: 'Stade et salle de sport' },
  { key: 'culture', label: 'Culture' },
  { key: 'outdoor', label: 'Plein air' },
];
export const CATEGORY_KEYS = new Set(CATEGORIES.map((c) => c.key));

/** Licences of the sources, shown on the app's « Sources des données » page (LIE-10) */
export const SOURCES: Record<string, { label: string; license: string; attribution: string; url: string }> = {
  overture: {
    label: 'Overture Maps Foundation',
    license: 'CDLA-Permissive-2.0',
    attribution: '© Overture Maps Foundation — données Places, licence CDLA Permissive 2.0 (et Apache 2.0 pour les lieux issus de Foursquare)',
    url: 'https://overturemaps.org',
  },
  fsq_os: {
    label: 'Foursquare Open Source Places',
    license: 'Apache-2.0',
    attribution: '© Foursquare — Foursquare Open Source Places, licence Apache 2.0',
    url: 'https://opensource.foursquare.com/os-places/',
  },
};

/** Import rules (brief, section 4): every threshold is a parameter */
export const IMPORT_RULES = {
  /** Same place when closer than this, with close names and compatible categories */
  mergeMeters: Number(process.env.PLACES_MERGE_METERS) || 50,
  mergeSimilarity: Number(process.env.PLACES_MERGE_SIMILARITY) || 0.6,
  /** Records not updated for longer are left out, unless another source confirms the place (N0) */
  staleMonths: Number(process.env.PLACES_STALE_MONTHS) || 24,
  /** Overture records under this confidence are left out */
  minConfidence: Number(process.env.PLACES_MIN_CONFIDENCE) || 0.5,
  /** A change of the visible places by more than this share waits for the team's validation */
  maxVariation: Number(process.env.PLACES_MAX_VARIATION) || 0.2,
};

/** Lower case, no accents, letters and digits separated by single spaces */
export function normalizeName(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of normalizeName(s).split(' ').filter(Boolean)) {
    const w = `  ${word} `;
    for (let i = 0; i < w.length - 2; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

/** Trigram similarity of two names, 0 to 1, as PostgreSQL's pg_trgm similarity() */
export function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return common / (A.size + B.size - common);
}

/**
 * How well `query` matches `name` in a search: 1 when the name contains it (accents and case
 * aside), else the best trigram similarity between the query and the name or one of its words,
 * so that a typo (« ntemva ») still finds « Chez Ntemba ».
 */
export function searchScore(query: string, name: string): number {
  // Searches are short: a long text would only make the comparisons slow
  const q = normalizeName(query.slice(0, 80));
  const n = normalizeName(name.slice(0, 200));
  if (!q || !n) return 0;
  if (n.includes(q)) return 1;
  const words = n.split(' ');
  const qWords = q.split(' ').length;
  let best = similarity(q, n);
  for (let i = 0; i < words.length; i++) {
    for (let len = 1; len <= Math.min(3, words.length - i); len++) {
      const part = words.slice(i, i + len).join(' ');
      best = Math.max(best, similarity(q, part));
      // One or two letters wrong in a word of five or more (« ntemva »): close enough
      if (len === qWords && q.length >= 5) {
        const ratio = 1 - levenshtein(q, part) / Math.max(q.length, part.length);
        if (ratio >= 0.75) best = Math.max(best, 0.9 * ratio);
      }
    }
  }
  return best;
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Distance in metres between two points */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

/** The rectangle around a point that holds every point within `meters` of it */
export function boundsAround(lat: number, lon: number, meters: number) {
  const dLat = meters / 111320;
  const dLon = meters / (111320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  return { south: lat - dLat, north: lat + dLat, west: lon - dLon, east: lon + dLon };
}

/** Bars and lounges go together (a « lounge bar » is both); others must be equal */
const COMPATIBLE: Record<string, string[]> = { bar: ['lounge', 'restaurant'], lounge: ['bar'], restaurant: ['bar', 'cafe'], cafe: ['restaurant'] };
export function compatibleCategories(a: string, b: string): boolean {
  return a === b || (COMPATIBLE[a] ?? []).includes(b);
}

export function samePlace(
  a: { name: string; category: string; latitude: number; longitude: number },
  b: { name: string; category: string; latitude: number; longitude: number },
): boolean {
  return (
    distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude) <= IMPORT_RULES.mergeMeters &&
    similarity(a.name, b.name) >= IMPORT_RULES.mergeSimilarity &&
    compatibleCategories(a.category, b.category)
  );
}

// ─── Categories ─────────────────────────────────────────────────────────────

/** Overture categories (basic_category or taxonomy) → ZAYA, from the N0 test */
const OVERTURE: Record<string, string[]> = {
  bar: ['bar', 'pub', 'beer_bar', 'cocktail_bar', 'wine_bar', 'sports_bar', 'beer_garden'],
  lounge: ['lounge', 'lounge_bar', 'dance_club', 'night_club', 'nightlife', 'karaoke'],
  restaurant: ['restaurant', 'casual_eatery', 'fast_food_restaurant', 'fine_dining_restaurant', 'buffet_restaurant', 'seafood_restaurant', 'pizzaria', 'grill', 'steakhouse', 'african_restaurant', 'food_court'],
  cafe: ['cafe', 'coffee_shop', 'bakery', 'snack_bar', 'ice_cream_shop', 'juice_bar', 'tea_room', 'sandwich_shop'],
  hotel: ['hotel', 'lodging', 'motel', 'guest_house', 'resort', 'bed_and_breakfast', 'hostel'],
  hall: ['event_space', 'event_venue', 'banquet_hall', 'wedding_venue', 'convention_center', 'music_venue', 'event_or_party_service', 'auditorium', 'concert_hall'],
  worship: ['christian_place_of_worship', 'religious_organization', 'place_of_worship', 'muslim_place_of_worship', 'church', 'mosque', 'cathedral'],
  sport: ['stadium', 'stadium_arena', 'sports_club', 'gym', 'sports_and_recreation_venue', 'fitness_center', 'sports_complex', 'arena', 'swimming_pool'],
  culture: ['museum', 'cultural_center', 'art_gallery', 'movie_theater', 'cinema', 'theater', 'theatre', 'arts_and_entertainment', 'performing_arts_venue', 'library', 'historic_site', 'monument'],
  outdoor: ['park', 'garden', 'botanical_garden', 'zoo', 'beach', 'plaza', 'public_square', 'waterfront', 'amusement_park', 'nature_reserve', 'landmark_and_historical_building'],
};
const OVERTURE_INDEX = new Map(Object.entries(OVERTURE).flatMap(([z, cats]) => cats.map((c) => [c, z] as const)));

/** Foursquare labels (« Dining and Drinking > Bar > Cocktail Bar »): the most precise level wins */
const FSQ: [RegExp, string][] = [
  [/night ?club|lounge|karaoke|dance/i, 'lounge'],
  [/\bbars?\b|pub|brewery|beer garden/i, 'bar'],
  [/caf[eé]|coffee|bakery|snack|ice cream|juice|tea room|dessert/i, 'cafe'],
  [/restaurant|steakhouse|pizz|grill|diner|food court|bbq|joint/i, 'restaurant'],
  [/hotel|motel|hostel|resort|bed and breakfast|guest ?house|lodging/i, 'hotel'],
  [/event space|banquet|wedding|convention|music venue|auditorium|concert hall/i, 'hall'],
  [/church|mosque|temple|cathedral|place of worship|spiritual/i, 'worship'],
  [/stadium|gym|fitness|sports club|arena|swimming|athletic|soccer field/i, 'sport'],
  [/museum|cultural|art gallery|cinema|movie theater|theater|performing arts|library|monument|historic/i, 'culture'],
  [/\bpark\b|garden|zoo|beach|plaza|scenic lookout|nature preserve|waterfront/i, 'outdoor'],
];

/** The default ZAYA category of a source's category; null = not a place to go out */
export function defaultCategory(source: string, sourceCategory: string | null | undefined): string | null {
  if (!sourceCategory) return null;
  if (source === 'overture') {
    for (const key of sourceCategory.split('|')) {
      const z = OVERTURE_INDEX.get(key.trim());
      if (z) return z;
    }
    return null;
  }
  if (source === 'fsq_os') {
    const levels = sourceCategory.split('>').map((l) => l.trim()).reverse();
    for (const level of levels) for (const [re, z] of FSQ) if (re.test(level)) return z;
    return null;
  }
  return null;
}

// ─── Communes ───────────────────────────────────────────────────────────────

/**
 * The 24 communes of Kinshasa and an approximate centre of each: the starting point of the list
 * when the buyer refuses location (LIE-01), and the commune of a place no source names (the
 * nearest centre; the team corrects it by hand when it is wrong).
 * TODO(question-ouverte): replace by the communes' outlines once a licence is chosen.
 */
export const COMMUNES: { name: string; latitude: number; longitude: number }[] = [
  { name: 'Gombe', latitude: -4.3050, longitude: 15.3050 },
  { name: 'Lingwala', latitude: -4.3220, longitude: 15.2960 },
  { name: 'Kinshasa', latitude: -4.3250, longitude: 15.3080 },
  { name: 'Barumbu', latitude: -4.3150, longitude: 15.3220 },
  { name: 'Kintambo', latitude: -4.3300, longitude: 15.2700 },
  { name: 'Ngaliema', latitude: -4.3600, longitude: 15.2450 },
  { name: 'Mont-Ngafula', latitude: -4.4500, longitude: 15.2700 },
  { name: 'Selembao', latitude: -4.3800, longitude: 15.2800 },
  { name: 'Bumbu', latitude: -4.3700, longitude: 15.2950 },
  { name: 'Makala', latitude: -4.3650, longitude: 15.3050 },
  { name: 'Ngiri-Ngiri', latitude: -4.3500, longitude: 15.3000 },
  { name: 'Bandalungwa', latitude: -4.3400, longitude: 15.2850 },
  { name: 'Kasa-Vubu', latitude: -4.3350, longitude: 15.3050 },
  { name: 'Kalamu', latitude: -4.3400, longitude: 15.3150 },
  { name: 'Lemba', latitude: -4.3850, longitude: 15.3200 },
  { name: 'Ngaba', latitude: -4.3750, longitude: 15.3250 },
  { name: 'Limete', latitude: -4.3550, longitude: 15.3450 },
  { name: 'Matete', latitude: -4.3750, longitude: 15.3400 },
  { name: 'Kisenso', latitude: -4.4050, longitude: 15.3350 },
  { name: 'Ndjili', latitude: -4.3850, longitude: 15.3800 },
  { name: 'Kimbanseke', latitude: -4.4200, longitude: 15.3900 },
  { name: 'Masina', latitude: -4.3850, longitude: 15.4100 },
  { name: 'N\'Sele', latitude: -4.3800, longitude: 15.6000 },
  { name: 'Maluku', latitude: -4.0700, longitude: 15.9400 },
];
const COMMUNE_ALIASES: Record<string, string> = { bandal: 'Bandalungwa', nsele: 'N\'Sele', 'mont ngafula': 'Mont-Ngafula', kasavubu: 'Kasa-Vubu', 'kasa vubu': 'Kasa-Vubu', 'ngiri ngiri': 'Ngiri-Ngiri' };
const COMMUNE_BY_NORM = new Map(COMMUNES.map((c) => [normalizeName(c.name), c.name]));

/** The commune a source names (« Kinshasa - Gombe », « Bandal »...), else the nearest centre */
export function communeOf(latitude: number, longitude: number, ...named: (string | null | undefined)[]): string {
  for (const text of named) {
    const n = normalizeName(text);
    if (!n) continue;
    for (const [alias, name] of Object.entries(COMMUNE_ALIASES)) if (` ${n} `.includes(` ${alias} `)) return name;
    for (const [norm, name] of COMMUNE_BY_NORM) if (norm !== 'kinshasa' && ` ${n} `.includes(` ${norm} `)) return name;
  }
  let best = COMMUNES[0];
  let bestD = Infinity;
  for (const c of COMMUNES) {
    const d = distanceMeters(latitude, longitude, c.latitude, c.longitude);
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best.name;
}

/** +243XXXXXXXXX from the usual ways of writing a Congolese number; null if it is not one */
export function normalizePhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/[^\d+]/g, '');
  if (!digits) return null;
  let d = digits.replace(/^\+/, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('243')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^\d{9}$/.test(d) ? `+243${d}` : null;
}
