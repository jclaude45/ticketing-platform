/**
 * SMS in the GSM-7 alphabet: 160 characters (153 a part once split). One character outside it
 * sends the whole text as Unicode: 70 characters (67 a part), so about twice the SMS paid.
 * Every SMS is brought back into GSM-7 before it goes: ê → e, ç → c, – → -, ’ → ', … → ...,
 * ɛ → e, emojis removed. What has no GSM equivalent (other scripts) is kept as typed.
 */
const BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
/** Allowed, but each takes two of the 160 */
const EXTENDED = '^{}\\[~]|€';
const GSM = new Set([...BASIC, ...EXTENDED]);

const REPLACE: Record<string, string> = {
  // Accents the alphabet lacks
  â: 'a', á: 'a', ã: 'a', ê: 'e', ë: 'e', î: 'i', ï: 'i', í: 'i', ô: 'o', ó: 'o', õ: 'o',
  û: 'u', ú: 'u', ÿ: 'y', ý: 'y', ç: 'c', œ: 'oe', ñ: 'ñ',
  À: 'A', Â: 'A', Á: 'A', Ã: 'A', È: 'E', Ê: 'E', Ë: 'E', Î: 'I', Ï: 'I', Í: 'I', Ì: 'I',
  Ô: 'O', Ó: 'O', Ò: 'O', Õ: 'O', Ù: 'U', Û: 'U', Ú: 'U', Ÿ: 'Y', Œ: 'OE',
  // Lingala and Swahili letters
  ɛ: 'e', Ɛ: 'E', ɔ: 'o', Ɔ: 'O', ŋ: 'ng', Ŋ: 'NG',
  // Typographic punctuation
  '’': "'", '‘': "'", '‚': "'", '′': "'", '`': "'", '´': "'",
  '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '″': '"',
  '–': '-', '—': '-', '‒': '-', '−': '-', '‐': '-', '‑': '-',
  '…': '...', '•': '-', '·': '.',
  // Spaces
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '\t': ' ',
  // Symbols
  '°': 'o', 'º': 'o', 'ª': 'a', '©': '(c)', '®': '(R)', '™': '(TM)', '×': 'x', '÷': '/',
  '±': '+/-', 'µ': 'u', '½': '1/2', '¼': '1/4', '¾': '3/4',
};

export function toGsm(text: string): string {
  let out = '';
  // French quotes « … » carry their own spaces: "…"
  const source = text.normalize('NFC').replace(/«[\s\u00a0\u202f]*/g, '"').replace(/[\s\u00a0\u202f]*»/g, '"');
  for (const ch of source) {
    if (GSM.has(ch)) out += ch;
    else if (ch in REPLACE) out += REPLACE[ch];
    // Combining accents (the tones of Lingala, ɔ́ written ɔ + ´): left out
    else if (/\p{M}/u.test(ch)) continue;
    // Emojis and pictographs (with their joiners and variation selectors): left out
    else if (/\p{Extended_Pictographic}|‍|️|[\u{1F3FB}-\u{1F3FF}]/u.test(ch)) continue;
    else {
      // Another accented Latin letter: its base letter
      const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
      out += base && [...base].every((c) => GSM.has(c)) ? base : ch;
    }
  }
  return out.replace(/ {2,}/g, ' ');
}

export function isGsm(text: string): boolean {
  return [...text].every((ch) => GSM.has(ch));
}

/** How many SMS a text takes once sent */
export function smsSegments(text: string): number {
  if (!text) return 0;
  if (isGsm(text)) {
    const units = [...text].reduce((n, ch) => n + (EXTENDED.includes(ch) ? 2 : 1), 0);
    return units <= 160 ? 1 : Math.ceil(units / 153);
  }
  const units = [...text].length;
  return units <= 70 ? 1 : Math.ceil(units / 67);
}
