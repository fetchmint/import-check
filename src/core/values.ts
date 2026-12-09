import type { CheckId, Params } from './messages.js';
import type { Field } from './org.js';
import type { Cell } from './read.js';

export type Finding = { check: CheckId; params?: Params };

/** The value to load (null when invalid), and at most one finding about the cell. */
export type Converted = { value: string | null; finding?: Finding };

const ok = (value: string, finding?: Finding): Converted => ({ value, finding });
const bad = (check: CheckId, params?: Params): Converted => ({ value: null, finding: { check, params } });

export function cellText(c: Cell): string {
  if (c === null) return '';
  if (c instanceof Date) return c.toISOString().replace('T00:00:00.000Z', '');
  return String(c).trim();
}

const pad = (n: number): string => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;
const validDate = (y: number, m: number, d: number): boolean =>
  m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Parse a number written the Belgian way ("1.250.000,50", "12,5") or the API way ("1250000.50").
 * Returns a canonical decimal string, and whether the text had to be reinterpreted.
 */
export function parseNumber(raw: Cell): { canonical: string; converted: boolean } | undefined {
  // toPrecision(15) drops binary noise like 1234.5600000000001 from Excel cells.
  if (typeof raw === 'number') return Number.isFinite(raw) ? { canonical: String(+raw.toPrecision(15)), converted: false } : undefined;
  if (typeof raw !== 'string') return undefined;
  const s = raw.replace(/[\s\u00a0\u202f€$£]/g, '').replace(/^\+/, '');
  // Belgian first: "845.000" is a thousands separator, not 845 with three decimals. Marked as a fix, so it's visible.
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || /^-?\d+,\d+$/.test(s)) return { canonical: s.replace(/\./g, '').replace(',', '.'), converted: true };
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return { canonical: s.replace(/,/g, ''), converted: true };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { canonical: s, converted: s !== raw.trim() };
  return undefined;
}

function convertNumber(raw: Cell, field: Field): Converted {
  const text = cellText(raw);
  const isPercent = field.type === 'percent' && /%\s*$/.test(text);
  const parsed = parseNumber(isPercent ? text.replace(/%\s*$/, '') : raw);
  if (!parsed) return bad('type.number', { value: text });
  // Normalise "1250000.50" → int part, decimals (keep trailing zeros out of the count).
  const [intPart, dec = ''] = parsed.canonical.replace('-', '').split('.');
  const intDigits = intPart.replace(/^0+(?=\d)/, '').length;
  const decimals = dec.replace(/0+$/, '').length;
  const value = parsed.canonical.includes('.') ? parsed.canonical.replace(/\.?0+$/, '') : parsed.canonical;
  if (field.type === 'int') {
    if (decimals > 0) return bad('type.integer', { value: text });
    if (field.digits && intDigits > field.digits) return bad('type.tooLarge', { value: text, max: field.digits });
  } else if (field.precision) {
    const maxInt = field.precision - field.scale;
    if (intDigits > maxInt) return bad('type.tooLarge', { value: text, max: maxInt });
    if (decimals > field.scale) return ok(value, { check: 'type.rounded', params: { value: text, max: field.scale } });
  }
  return parsed.converted ? ok(value, { check: 'fix.decimal', params: { from: text, to: value } }) : ok(value);
}

const DATE_RE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;
const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

function convertDate(raw: Cell): Converted {
  if (raw instanceof Date) return ok(raw.toISOString().slice(0, 10));
  if (typeof raw === 'number') {
    if (raw < 1 || raw > 2_958_465 || !Number.isInteger(raw)) return bad('type.date', { value: String(raw) });
    const iso = new Date(EXCEL_EPOCH + raw * 86_400_000).toISOString().slice(0, 10);
    return ok(iso, { check: 'fix.serialDate', params: { from: raw, to: iso } });
  }
  const text = cellText(raw);
  const iso = ISO_RE.exec(text);
  if (iso) {
    const [y, m, d] = iso.slice(1).map(Number);
    return validDate(y, m, d) ? ok(isoDate(y, m, d)) : bad('type.dateImpossible', { value: text });
  }
  const be = DATE_RE.exec(text);
  if (!be) return bad('type.date', { value: text });
  const [d, m] = [Number(be[1]), Number(be[2])];
  // Two-digit years: up to this year means 20xx, later means 19xx (birthdates like 12/05/67).
  const yy = Number(be[3]);
  const y = be[3].length === 4 ? yy : yy <= new Date().getFullYear() % 100 ? 2000 + yy : 1900 + yy;
  if (!validDate(y, m, d)) return bad('type.dateImpossible', { value: text });
  const out = isoDate(y, m, d);
  return ok(out, { check: 'fix.date', params: { from: text, to: out } });
}

const TIME_RE = /^(.+?)[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function convertDatetime(raw: Cell): Converted {
  // Excel stores wall-clock time; interpret it in the local time zone of this machine.
  if (raw instanceof Date) {
    const local = new Date(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate(), raw.getUTCHours(), raw.getUTCMinutes(), raw.getUTCSeconds());
    return ok(local.toISOString());
  }
  const text = cellText(raw);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(text) && !Number.isNaN(Date.parse(text))) return ok(text);
  const t = TIME_RE.exec(text);
  const date = convertDate(t ? t[1] : raw);
  if (date.value === null) return date.finding?.check === 'type.dateImpossible' ? date : bad('type.datetime', { value: text });
  const [y, m, d] = date.value.split('-').map(Number);
  const [h, mi, s] = t ? [Number(t[2]), Number(t[3]), Number(t[4] ?? 0)] : [0, 0, 0];
  if (h > 23 || mi > 59 || s > 59) return bad('type.datetime', { value: text });
  const out = new Date(y, m - 1, d, h, mi, s).toISOString();
  return date.finding ? ok(out, { check: 'fix.date', params: { from: text, to: out } }) : ok(out);
}

const TRUE = new Set(['true', '1', 'yes', 'y', 'ja', 'j', 'oui', 'x', 'waar', 'vrai']);
const FALSE = new Set(['false', '0', 'no', 'n', 'nee', 'non', 'onwaar', 'faux']);

function convertBoolean(raw: Cell): Converted {
  if (typeof raw === 'boolean') return ok(String(raw));
  const text = cellText(raw).toLowerCase();
  if (TRUE.has(text)) return ok('true');
  if (FALSE.has(text)) return ok('false');
  return bad('type.boolean', { value: cellText(raw) });
}

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i;
const URL_RE = /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i;

const TEXT_TYPES = new Set(['string', 'textarea', 'email', 'url', 'phone', 'encryptedstring', 'combobox']);

/**
 * Convert one cell for a field of a simple type. Picklists, lookups and record types are handled
 * elsewhere because they need org data; for those this only trims the text.
 */
export function convert(raw: Cell, field: Field): Converted {
  switch (field.type) {
    case 'int':
    case 'double':
    case 'currency':
    case 'percent':
      return convertNumber(raw, field);
    case 'date':
      return convertDate(raw);
    case 'datetime':
      return convertDatetime(raw);
    case 'boolean':
      return convertBoolean(raw);
    default:
      break;
  }
  const text = cellText(raw);
  if (field.type === 'email' && !EMAIL_RE.test(text)) return bad('type.email', { value: text });
  if (TEXT_TYPES.has(field.type) && field.length && text.length > field.length) {
    return bad('type.tooLong', { length: text.length, max: field.length, field: field.label });
  }
  if (field.type === 'url' && !URL_RE.test(text)) return ok(text, { check: 'type.url', params: { value: text } });
  return ok(text);
}

/** Check the case-sensitive checksum suffix of an 18-character Salesforce ID. */
export function isValidId(id: string): boolean {
  if (!/^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(id)) return false;
  if (id.length === 15) return true;
  return to18(id.slice(0, 15)) === id;
}

export function to18(id15: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
  let suffix = '';
  for (let i = 0; i < 3; i++) {
    let bits = 0;
    for (let j = 0; j < 5; j++) if (/[A-Z]/.test(id15[i * 5 + j])) bits |= 1 << j;
    suffix += chars[bits];
  }
  return id15 + suffix;
}

/** Looks like an ID (15 or 18 alphanumerics with at least one digit), whether or not the checksum is right. */
export const looksLikeId = (s: string): boolean => /^(?=.*\d)[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(s);

/** Lower-case, accent-free, letters and digits only: used to compare headers, labels and values. */
export function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Edit distance where swapping two neighbouring letters counts as one edit ("Emial" -> "Email" is 1),
 * like a person counts typos (optimal string alignment distance).
 */
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The closest candidate by edit distance on normalised text, if it's close enough to be a likely typo. */
export function closest(input: string, candidates: string[]): string | undefined {
  const n = norm(input);
  let best: string | undefined;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = editDistance(n, norm(c));
    if (d < bestDist) [best, bestDist] = [c, d];
  }
  return bestDist <= Math.max(1, Math.floor(n.length / 3)) ? best : undefined;
}
