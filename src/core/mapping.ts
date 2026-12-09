import { readFile } from 'node:fs/promises';
import { isMap, isScalar, parse, parseDocument, stringify, type Document, type YAMLMap } from 'yaml';
import type { Describe, Field } from './org.js';
import { editDistance, norm } from './values.js';
import { FileError } from './read.js';
import { importable, isWritable, requiredFields, typeLabel, writableFields, type Operation } from './fields.js';

export { isWritable, type Operation } from './fields.js';

export type Column = {
  index: number;
  header: string;
  status: 'mapped' | 'unknown' | 'notWritable' | 'duplicate' | 'ignored';
  field?: Field;
  /** For `Relationship.ExternalIdField` columns: the field on the related object to match on. */
  matchBy?: string;
  suggestion?: string;
  /** The field behind `suggestion`. */
  suggested?: Field;
  /** For duplicates: the header of the column that already maps to the field. */
  other?: string;
};

export type MappingFile = {
  columns?: Record<string, string | null>;
  values?: Record<string, Record<string, string>>;
};

/**
 * Dutch and French headers seen in Belgian exports, for standard fields. The first field that
 * exists on the object wins, so "Straat" maps to BillingStreet on Account and MailingStreet on Contact.
 */
const SYNONYMS: Record<string, string[]> = {
  naam: ['Name'],
  nom: ['Name'],
  bedrijfsnaam: ['Name'],
  firmanaam: ['Name'],
  telefoon: ['Phone'],
  tel: ['Phone'],
  telephone: ['Phone'],
  gsm: ['MobilePhone'],
  mobiel: ['MobilePhone'],
  portable: ['MobilePhone'],
  sitewebsite: ['Website'],
  siteweb: ['Website'],
  straat: ['BillingStreet', 'MailingStreet'],
  adres: ['BillingStreet', 'MailingStreet'],
  rue: ['BillingStreet', 'MailingStreet'],
  adresse: ['BillingStreet', 'MailingStreet'],
  postcode: ['BillingPostalCode', 'MailingPostalCode'],
  codepostal: ['BillingPostalCode', 'MailingPostalCode'],
  gemeente: ['BillingCity', 'MailingCity'],
  stad: ['BillingCity', 'MailingCity'],
  plaats: ['BillingCity', 'MailingCity'],
  ville: ['BillingCity', 'MailingCity'],
  commune: ['BillingCity', 'MailingCity'],
  land: ['BillingCountry', 'MailingCountry'],
  pays: ['BillingCountry', 'MailingCountry'],
  omzet: ['AnnualRevenue'],
  jaaromzet: ['AnnualRevenue'],
  chiffredaffaires: ['AnnualRevenue'],
  werknemers: ['NumberOfEmployees'],
  aantalwerknemers: ['NumberOfEmployees'],
  employes: ['NumberOfEmployees'],
  eigenaar: ['OwnerId'],
  proprietaire: ['OwnerId'],
  moederbedrijf: ['ParentId'],
  societemere: ['ParentId'],
  vestiging: ['Site'],
  sector: ['Industry'],
  secteur: ['Industry'],
  recordtype: ['RecordTypeId'],
  typedenregistrement: ['RecordTypeId'],
  beschrijving: ['Description'],
  omschrijving: ['Description'],
  voornaam: ['FirstName'],
  prenom: ['FirstName'],
  achternaam: ['LastName'],
  familienaam: ['LastName'],
  nomdefamille: ['LastName'],
  email: ['Email'],
  emailadres: ['Email'],
  courriel: ['Email'],
  functie: ['Title'],
  fonction: ['Title'],
  bedrijf: ['AccountId'],
  societe: ['AccountId'],
  entreprise: ['AccountId'],
  aanspreking: ['Salutation'],
  civilite: ['Salutation'],
  geboortedatum: ['Birthdate'],
  datedenaissance: ['Birthdate'],
  afdeling: ['Department'],
  departement: ['Department'],
};

/** Names a column header could use for this field, normalised. */
function namesOf(f: Field): string[] {
  const names = [f.name, f.label];
  if (f.type === 'reference') {
    names.push(f.label.replace(/ ID$/i, ''));
    if (f.relationshipName) names.push(f.relationshipName);
  }
  return names.map(norm);
}

/**
 * Dutch and French words in headers, translated to the English words Salesforce labels use. Only used for
 * suggestions: "Lead bron" -> "Lead Source", "Telefoon kantoor" -> "Business Phone".
 */
const WORDS: Record<string, string[]> = {
  bron: ['source'],
  herkomst: ['source'],
  origine: ['source'],
  kantoor: ['business', 'office'],
  bureau: ['business', 'office'],
  werk: ['business', 'work'],
  telefoon: ['phone'],
  telefoonnummer: ['phone'],
  tel: ['phone'],
  telephone: ['phone'],
  gsm: ['mobile phone'],
  mobiel: ['mobile'],
  portable: ['mobile'],
  naam: ['name'],
  nom: ['name', 'last name'],
  voornaam: ['first name'],
  prenom: ['first name'],
  achternaam: ['last name'],
  familienaam: ['last name'],
  piste: ['lead'],
  prospect: ['lead'],
  klant: ['customer', 'account'],
  client: ['customer', 'account'],
  bedrijf: ['company', 'account'],
  firma: ['company', 'account'],
  societe: ['company', 'account'],
  entreprise: ['company', 'account'],
  datum: ['date'],
  geboorte: ['birth'],
  naissance: ['birth'],
  nummer: ['number'],
  nr: ['number'],
  numero: ['number'],
  adres: ['address', 'street'],
  adresse: ['address', 'street'],
  straat: ['street'],
  rue: ['street'],
  postcode: ['postal code'],
  stad: ['city'],
  gemeente: ['city'],
  plaats: ['city'],
  ville: ['city'],
  land: ['country'],
  pays: ['country'],
  provincie: ['state', 'province'],
  facturatie: ['billing'],
  facturation: ['billing'],
  levering: ['shipping'],
  livraison: ['shipping'],
  beschrijving: ['description'],
  omschrijving: ['description'],
  eigenaar: ['owner'],
  proprietaire: ['owner'],
  functie: ['title'],
  fonction: ['title'],
  afdeling: ['department'],
  departement: ['department'],
  soort: ['type'],
  sector: ['industry'],
  secteur: ['industry'],
  omzet: ['revenue'],
  jaarlijks: ['annual'],
  annuel: ['annual'],
  werknemers: ['employees'],
  employes: ['employees'],
  personeel: ['employees'],
  courriel: ['email'],
  mail: ['email'],
  statut: ['status'],
  aanspreking: ['salutation'],
  civilite: ['salutation'],
};

/** Filler words that carry no meaning for matching. */
const STOP = new Set(['de', 'het', 'een', 'van', 'en', 'le', 'la', 'les', 'du', 'des', 'et', 'of', 'the', 'and', 'a']);

/** Typos allowed for a name of this length: none for very short names, at most three. */
const maxTypos = (len: number): number => (len < 4 ? 0 : len < 6 ? 1 : len < 9 ? 2 : 3);

const wordsOf = (s: string): string[] =>
  s
    .split(/[\s_/()&+.,;:-]+/)
    .map(norm)
    .filter((w) => w && !STOP.has(w));

/** Everything a header can be compared against: per field, its names (normalised) and label words. */
type FieldIndex = { fields: Field[]; byName: Map<string, Field>; candidates: Array<{ field: Field; names: string[]; words: Set<string> }> };

function indexFields(describe: Describe, operation: Operation): FieldIndex {
  const fields = describe.fields.filter(importable);
  const byName = new Map<string, Field>();
  // Priority: API names, then labels and relationship names, then built-in synonyms.
  for (const f of fields) byName.set(norm(f.name), f);
  for (const f of fields) for (const n of namesOf(f)) if (!byName.has(n)) byName.set(n, f);
  for (const [syn, targets] of Object.entries(SYNONYMS)) {
    const f = targets.map((t) => fields.find((x) => x.name === t)).find(Boolean);
    if (f && !byName.has(syn)) byName.set(syn, f);
  }
  const synonymsOf = (f: Field): string[] => Object.entries(SYNONYMS).flatMap(([syn, targets]) => (byName.get(syn) === f && targets.includes(f.name) ? [syn] : []));
  const candidates = writableFields(describe, operation).map((field) => ({
    field,
    names: [...new Set([...namesOf(field), ...synonymsOf(field)])],
    words: new Set(wordsOf(field.type === 'reference' ? field.label.replace(/ ID$/i, '') : field.label)),
  }));
  return { fields, byName, candidates };
}

/**
 * Likely fields for a header that doesn't match exactly, best first. Catches typos ("Emial", a swap counts as one
 * typo), Dutch and French words ("Lead bron", "Telefoon kantoor") and single known words in a longer header.
 * These are suggestions only: a fuzzy match is never mapped automatically.
 */
export function suggestFields(header: string, describe: Describe, operation: Operation, exclude: Set<string> = new Set()): Field[] {
  return suggestFrom(header, indexFields(describe, operation), exclude);
}

function suggestFrom(header: string, index: FieldIndex, exclude: Set<string>): Field[] {
  const words = wordsOf(header);
  // Each header word stands for itself or one of its translations (which can be several words, like "first name").
  const options = words.map((w) => [w, ...(WORDS[w] ?? [])].map((o) => o.split(' ')));
  let phrases = [''];
  for (const opts of options) phrases = phrases.flatMap((p) => opts.map((o) => p + o.join(''))).slice(0, 64);
  phrases = [...new Set([norm(header), ...phrases])].filter(Boolean);

  const score = new Map<Field, number>();
  const offer = (f: Field, s: number): void => {
    if (!exclude.has(f.name) && s < (score.get(f) ?? Infinity)) score.set(f, s);
  };
  for (const c of index.candidates) {
    // The whole header, or its translation, is the field's name or label with a few typos.
    for (const p of phrases) {
      for (const n of c.names) {
        const d = editDistance(p, n);
        if (d <= maxTypos(Math.min(p.length, n.length))) offer(c.field, d / Math.max(p.length, 1));
      }
    }
    // Same words in another order: "Telefoon kantoor" -> phone business -> "Business Phone".
    if (c.words.size && words.length) {
      const covers = options.map((o) => o.flat().filter((w) => c.words.has(w)));
      const covered = new Set(covers.flat());
      if (covers.every((x) => x.length) && [...c.words].every((w) => covered.has(w))) offer(c.field, 0.1);
    }
  }
  // One word of the header is a field name or a known synonym: "Telefoon kantoor" -> Phone.
  if (words.length > 1) {
    for (const opts of options) {
      for (const o of opts) {
        const f = index.byName.get(o.join(''));
        if (f && index.candidates.some((c) => c.field === f)) offer(f, 0.5);
      }
    }
  }
  return [...score.entries()].sort((a, b) => a[1] - b[1]).map(([f]) => f);
}

export const fieldTitle = (f: Field): string => `${f.label} (${f.name})`;

/** Resolve a mapping target like "Website" or "Parent.Customer_Number__c" to a field. */
function resolveTarget(target: string, describe: Describe): { field?: Field; matchBy?: string } {
  const lower = target.toLowerCase();
  const direct = describe.fields.find((f) => f.name.toLowerCase() === lower);
  if (direct) return { field: direct };
  const dot = target.indexOf('.');
  if (dot > 0) {
    const rel = lower.slice(0, dot);
    const field = describe.fields.find((f) => f.type === 'reference' && f.relationshipName?.toLowerCase() === rel);
    if (field) return { field, matchBy: target.slice(dot + 1) };
  }
  return {};
}

export function mapColumns(
  headers: string[],
  describe: Describe,
  operation: Operation,
  matchField: string,
  mappingFile: MappingFile = {}
): Column[] {
  const index = indexFields(describe, operation);
  const fileColumns = Object.fromEntries(Object.entries(mappingFile.columns ?? {}).map(([k, v]) => [k.trim(), v]));
  const seen = new Map<string, string>();

  const columns = headers.map((header, i): Column => {
    let target: { field?: Field; matchBy?: string };
    if (Object.hasOwn(fileColumns, header)) {
      const t = fileColumns[header];
      if (t === null || t === '') return { index: i, header, status: 'ignored' };
      target = resolveTarget(t, describe);
      if (!target.field) throw new FileError(`Mapping file: column "${header}" maps to "${t}", which is not a field of ${describe.name}.`);
    } else {
      target = resolveTarget(header, describe);
      if (!target.field) target = { field: index.byName.get(norm(header)) };
    }
    const { field, matchBy } = target;
    if (!field) return { index: i, header, status: 'unknown' };
    if (field.name !== matchField && !isWritable(field, operation)) return { index: i, header, status: 'notWritable', field };
    const other = seen.get(field.name);
    if (other !== undefined) return { index: i, header, status: 'duplicate', field, other };
    seen.set(field.name, header);
    return { index: i, header, status: 'mapped', field, matchBy };
  });
  // Suggest only fields no other column maps to yet.
  const used = new Set(seen.keys());
  for (const c of columns) {
    if (c.status !== 'unknown') continue;
    const best = suggestFrom(c.header, index, used)[0];
    if (best) {
      c.suggestion = fieldTitle(best);
      c.suggested = best;
    }
  }
  return columns;
}

export async function readMappingFile(path: string): Promise<MappingFile> {
  let data: unknown;
  try {
    data = parse(await readFile(path, 'utf8'));
  } catch (e) {
    throw new FileError(`Cannot read mapping file ${path}: ${(e as Error).message}`);
  }
  if (data === null || typeof data !== 'object') throw new FileError(`Mapping file ${path} is empty or not a YAML map.`);
  return data;
}

export type BadValues = Record<string, Array<{ value: string; suggestion?: string }>>;

/** The block map under a top-level key, created (or turned from `{}` into block style) when needed. */
function blockMap(doc: Document, key: string): YAMLMap {
  let map = doc.get(key);
  if (!isMap(map)) {
    map = doc.createNode({});
    doc.set(key, map);
  }
  (map as YAMLMap).flow = false;
  return map as YAMLMap;
}

const keyText = (key: unknown): string => String(isScalar(key) ? key.value : key).trim();

/**
 * Change an existing mapping file in place: set the field of some columns and add value maps for new picklist values.
 * Everything else stays as it was, including hand-written comments (a comment on a changed column line goes, since it
 * described the old target).
 */
export function updateMappingYaml(text: string, columns: Record<string, string | null>, values: BadValues = {}): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new FileError(`Cannot read the mapping file: ${doc.errors[0].message}`);
  if (Object.keys(columns).length) {
    const map = blockMap(doc, 'columns');
    for (const [header, target] of Object.entries(columns)) {
      const pair = map.items.find((p) => keyText(p.key) === header.trim());
      const node = doc.createNode(target);
      if (pair) pair.value = node;
      else map.add(doc.createPair(header, node));
    }
  }
  for (const [field, list] of Object.entries(values)) {
    const fresh = list.filter((v) => {
      const existing = doc.getIn(['values', field]);
      return !(isMap(existing) && existing.items.some((p) => keyText(p.key) === v.value.trim()));
    });
    if (!fresh.length) continue;
    const valuesMap = blockMap(doc, 'values');
    let fieldMap = valuesMap.get(field);
    if (!isMap(fieldMap)) {
      fieldMap = doc.createNode({});
      valuesMap.set(field, fieldMap);
    }
    (fieldMap as YAMLMap).flow = false;
    for (const v of fresh) {
      const node = doc.createNode(v.suggestion ?? '');
      if (!v.suggestion) node.comment = ' no close match; fill in';
      (fieldMap as YAMLMap).add(doc.createPair(v.value, node));
    }
  }
  return doc.toString({ nullStr: '~', lineWidth: 0 });
}

/** A commented, editable mapping file: matched columns, unknown columns, and value maps for picklist values that don't match. */
export function mappingYaml(
  fileName: string,
  sobject: string,
  columns: Column[],
  badValues: BadValues,
  describe?: Describe
): string {
  const q = (s: string): string => stringify(s).trim();
  const lines = [
    `# Fetchmint Import Check mapping for ${fileName} -> ${sobject}`,
    '# Use it with: sf import check --mapping <this file> ...',
    '# columns: file column -> field API name. Use Relationship.Field to match a lookup on an external ID',
    '#   (for example Parent.Customer_Number__c). Use ~ to ignore a column.',
    'columns:',
  ];
  const written = new Set<string>();
  for (const c of columns) {
    // YAML keys must be unique; a repeated header can only be mapped once.
    if (written.has(c.header)) continue;
    written.add(c.header);
    let target = '~';
    let note = '';
    if (c.status === 'mapped' && c.field) target = c.matchBy ? `${c.field.relationshipName ?? c.field.name}.${c.matchBy}` : c.field.name;
    if (c.status === 'unknown') note = c.suggestion ? `  # unknown column; did you mean ${c.suggestion}?` : '  # unknown column';
    if (c.status === 'notWritable') note = `  # ${c.field!.name} is read-only`;
    if (c.status === 'duplicate') note = `  # ${c.field!.name} is already mapped from "${c.other!}"`;
    lines.push(`  ${q(c.header)}: ${target}${note}`);
  }
  lines.push('# values: per field, file value -> picklist value. Applied before the checks.', 'values:');
  const entries = Object.entries(badValues).filter(([, v]) => v.length);
  if (!entries.length) lines.push('  {}');
  for (const [field, values] of entries) {
    lines.push(`  ${field}:`);
    for (const v of values) lines.push(v.suggestion ? `    ${q(v.value)}: ${q(v.suggestion)}` : `    ${q(v.value)}: ""  # no close match; fill in`);
  }
  if (describe) lines.push('', ...fieldList(describe));
  return lines.join('\n') + '\n';
}

/** What a lookup column can hold, besides a Salesforce ID. */
function lookupHint(f: Field): string {
  if (f.type !== 'reference' || f.referenceTo.length !== 1 || !f.relationshipName) return '';
  if (f.referenceTo[0] === 'User') return ': username or email';
  if (f.referenceTo[0] === 'RecordType') return ': record type name';
  return `: name, or ${f.relationshipName}.<external ID field>`;
}

/** A commented reference list of every field a column can map to, so a person editing the file can pick one. */
export function fieldList(describe: Describe): string[] {
  const required = new Set(requiredFields(describe).map((f) => f.name));
  const rows = writableFields(describe, 'upsert').map((f) => [f.name, f.label, required.has(f.name) ? 'yes' : '', typeLabel(f) + lookupHint(f)]);
  const head = ['API name', 'Label', 'Required on insert', 'Type'];
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]): string => `#   ${r.map((c, i) => c.padEnd(width[i])).join('  ')}`.trimEnd();
  return [`# Fields of ${describe.name} you can map a column to:`, line(head), ...rows.map(line)];
}
