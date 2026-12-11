import { BadRequestException } from '@nestjs/common';
import { normalizeDrcPhone, toInternationalPhone } from '../common/phone';
import { Answers, cleanAnswers, countTaken, fieldsFor, FormField } from '../invitations/guest-form';

/**
 * A runner's record as the registration form sends it, checked against the race (age on the
 * race day) and the event's rules (t-shirt sizes, organizer questions, race rules).
 */

export interface RunnerInput {
  raceId: string;
  firstName: string;
  lastName: string;
  /** YYYY-MM-DD */
  birthDate: string;
  sex: string;
  nationality: string;
  email?: string;
  phone: string;
  emergencyName: string;
  emergencyPhone: string;
  tshirtSize?: string | null;
  club?: string | null;
  answers?: Record<string, unknown>;
  rulesAccepted: boolean;
}

export interface CleanRunner {
  raceId: string;
  firstName: string;
  lastName: string;
  birthDate: Date;
  sex: 'F' | 'M';
  nationality: string;
  email: string;
  phone: string;
  emergencyName: string;
  emergencyPhone: string;
  tshirtSize: string | null;
  club: string | null;
  customValues: Answers;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day 'YYYY-MM-DD', or null */
export function parseDay(value: unknown): Date | null {
  const m = typeof value === 'string' ? DAY_RE.exec(value) : null;
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}

/** The race day where the race takes place ('YYYY-MM-DD' in the event's time zone) */
export function raceDay(startAt: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(startAt);
}

/** Age in whole years on a day: a runner born on 14 March is a year older on 14 March */
export function ageOn(birth: Date, day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  let age = y - birth.getUTCFullYear();
  if (m < birth.getUTCMonth() + 1 || (m === birth.getUTCMonth() + 1 && d < birth.getUTCDate())) age--;
  return age;
}

/** A phone as stored on tickets: 243… for Congolese numbers, +… with its country code otherwise */
export function storedPhone(raw: string): string | null {
  return normalizeDrcPhone(raw) ?? toInternationalPhone(raw);
}

const text = (v: unknown, max: number, what: string, required = true): string | null => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s) {
    if (required) throw new BadRequestException(`${what} : requis`);
    return null;
  }
  if (s.length > max) throw new BadRequestException(`${what} : ${max} caractères au plus`);
  return s;
};

export function cleanRunner(
  input: RunnerInput,
  who: string,
  race: { id: string; name: string; minAge: number | null; startAt: Date },
  rules: { timeZone: string; tshirtSizes: string[]; fields: FormField[]; taken: ReturnType<typeof countTaken> },
): CleanRunner {
  const birthDate = parseDay(input.birthDate);
  if (!birthDate) throw new BadRequestException(`${who} : date de naissance invalide (AAAA-MM-JJ)`);
  const age = ageOn(birthDate, raceDay(race.startAt, rules.timeZone));
  if (age < 0 || age > 110) throw new BadRequestException(`${who} : date de naissance invalide`);
  if (race.minAge != null && age < race.minAge) {
    throw new BadRequestException(`${who} aura ${age} an${age > 1 ? 's' : ''} le jour de la course : « ${race.name} » est ouverte à partir de ${race.minAge} ans`);
  }

  const sex = String(input.sex ?? '').toUpperCase();
  if (sex !== 'F' && sex !== 'M') throw new BadRequestException(`${who} : sexe F ou M`);
  const nationality = String(input.nationality ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(nationality)) throw new BadRequestException(`${who} : nationalité invalide (code pays à 2 lettres)`);

  // Optional: most runners registered on the ground have none, and made-up ones bounce
  const email = String(input.email ?? '').trim().toLowerCase();
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120)) {
    throw new BadRequestException(`${who} : adresse e-mail invalide (laissez le champ vide si le coureur n’en a pas)`);
  }
  const phone = storedPhone(input.phone);
  if (!phone) throw new BadRequestException(`${who} : numéro de téléphone invalide (avec l'indicatif du pays s'il n'est pas congolais)`);
  const emergencyPhone = storedPhone(input.emergencyPhone);
  if (!emergencyPhone) throw new BadRequestException(`${who} : numéro du contact d'urgence invalide`);

  let tshirtSize: string | null = null;
  if (rules.tshirtSizes.length) {
    tshirtSize = rules.tshirtSizes.find((s) => s.toUpperCase() === String(input.tshirtSize ?? '').trim().toUpperCase()) ?? null;
    if (!tshirtSize) throw new BadRequestException(`${who} : choisissez une taille de t-shirt (${rules.tshirtSizes.join(', ')})`);
  }
  if (input.rulesAccepted !== true) throw new BadRequestException(`${who} : le règlement de la course doit être accepté`);

  return {
    raceId: race.id,
    firstName: text(input.firstName, 60, `${who} : prénom`)!,
    lastName: text(input.lastName, 60, `${who} : nom`)!,
    birthDate,
    sex,
    nationality,
    email,
    phone,
    emergencyName: text(input.emergencyName, 100, `${who} : contact d'urgence`)!,
    emergencyPhone,
    tshirtSize,
    club: text(input.club, 80, `${who} : club`, false),
    customValues: cleanRaceAnswers(input.answers, fieldsFor(rules.fields, race.id), rules.taken, who),
  };
}

/**
 * Answers to the organizer's questions asked on this race: list, text and yes/no as on the
 * invitations' form, dates checked here. Files are sent after registering, from « Mes
 * inscriptions » (with the medical certificate), not with the form.
 */
export function cleanRaceAnswers(raw: unknown, fields: FormField[], taken: ReturnType<typeof countTaken>, who: string): Answers {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const answers: Answers = {};
  try {
    Object.assign(answers, cleanAnswers(input, fields.filter((f) => f.type !== 'DATE' && f.type !== 'FILE'), taken));
  } catch (err) {
    throw new BadRequestException(`${who} : ${(err as Error).message}`);
  }
  for (const f of fields.filter((f) => f.type === 'DATE')) {
    const v = input[f.id];
    if (v === undefined || v === null || v === '') {
      if (f.required) throw new BadRequestException(`${who} : « ${f.label} » : réponse requise`);
      continue;
    }
    if (!parseDay(v)) throw new BadRequestException(`${who} : « ${f.label} » : date invalide (AAAA-MM-JJ)`);
    answers[f.id] = v as string;
  }
  return answers;
}

/** Same person twice on a race: same first name, last name and birth date (any case) */
export function runnerKey(r: { raceId: string; firstName: string; lastName: string; birthDate: Date }) {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${r.raceId}|${norm(r.firstName)}|${norm(r.lastName)}|${r.birthDate.toISOString().slice(0, 10)}`;
}
