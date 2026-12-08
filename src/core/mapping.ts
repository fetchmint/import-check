import { readFile } from 'node:fs/promises';
import { parse, stringify } from 'yaml';
import type { Describe, Field } from './org.js';
import { closest, norm } from './values.js';
import { FileError } from './read.js';

export type Operation = 'insert' | 'update' | 'upsert';

export type Column = {
  index: number;
  header: string;
  status: 'mapped' | 'unknown' | 'notWritable' | 'duplicate' | 'ignored';
  field?: Field;
  /** For `Relationship.ExternalIdField` columns: the field on the related object to match on. */
  matchBy?: string;
  suggestion?: string;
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

const COMPOUND = new Set(['address', 'location']);

/** Names a column header could use for this field, normalised. */
function namesOf(f: Field): string[] {
  const names = [f.name, f.label];
  if (f.type === 'reference') {
    names.push(f.label.replace(/ ID$/i, ''));
    if (f.relationshipName) names.push(f.relationshipName);
  }
  return names.map(norm);
}

export function isWritable(f: Field, operation: Operation): boolean {
  if (operation === 'insert') return f.createable;
  if (operation === 'update') return f.updateable;
  return f.createable || f.updateable;
}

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
  const fields = describe.fields.filter((f) => !COMPOUND.has(f.type));
  const byName = new Map<string, Field>();
  // Priority: API names, then labels and relationship names, then built-in synonyms.
  for (const f of fields) byName.set(norm(f.name), f);
  for (const f of fields) for (const n of namesOf(f)) if (!byName.has(n)) byName.set(n, f);
  for (const [syn, targets] of Object.entries(SYNONYMS)) {
    const f = targets.map((t) => fields.find((x) => x.name === t)).find(Boolean);
    if (f && !byName.has(syn)) byName.set(syn, f);
  }
  const fileColumns = Object.fromEntries(Object.entries(mappingFile.columns ?? {}).map(([k, v]) => [k.trim(), v]));
  const writable = fields.filter((f) => isWritable(f, operation));
  const suggestions = writable.flatMap((f) => [f.label, f.name]);
  const seen = new Map<string, string>();

  return headers.map((header, index): Column => {
    let target: { field?: Field; matchBy?: string };
    if (Object.hasOwn(fileColumns, header)) {
      const t = fileColumns[header];
      if (t === null || t === '') return { index, header, status: 'ignored' };
      target = resolveTarget(t, describe);
      if (!target.field) throw new FileError(`Mapping file: column "${header}" maps to "${t}", which is not a field of ${describe.name}.`);
    } else {
      target = resolveTarget(header, describe);
      if (!target.field) target = { field: byName.get(norm(header)) };
    }
    const { field, matchBy } = target;
    if (!field) {
      const s = closest(header, suggestions);
      const f = s ? writable.find((x) => x.label === s || x.name === s) : undefined;
      return { index, header, status: 'unknown', suggestion: f ? `${f.label} (${f.name})` : undefined };
    }
    if (field.name !== matchField && !isWritable(field, operation)) return { index, header, status: 'notWritable', field };
    const other = seen.get(field.name);
    if (other !== undefined) return { index, header, status: 'duplicate', field, other };
    seen.set(field.name, header);
    return { index, header, status: 'mapped', field, matchBy };
  });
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

/** A commented, editable mapping file: matched columns, unknown columns, and value maps for picklist values that don't match. */
export function mappingYaml(
  fileName: string,
  sobject: string,
  columns: Column[],
  badValues: Record<string, Array<{ value: string; suggestion?: string }>>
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
  return lines.join('\n') + '\n';
}
