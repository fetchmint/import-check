import { severityOf, type CheckId, type Params, type Severity } from './messages.js';
import { MASTER_RECORD_TYPE, type Describe, type Field, type OrgClient, type PicklistValues } from './org.js';
import { mapColumns, type Column, type MappingFile, type Operation } from './mapping.js';
import { FileError, type Cell, type Sheet } from './read.js';
import { cellText, closest, convert, isValidId, norm, type Converted } from './values.js';
import { checkDuplicates, resolveLookups } from './lookups.js';

export type Issue = {
  check: CheckId;
  severity: Severity;
  /** Index into sheet.rows; undefined for header-level issues. */
  row?: number;
  /** Column index; undefined for row-level issues. */
  col?: number;
  params: Params;
};

export type Options = {
  sobject: string;
  operation: Operation;
  matchField?: string;
  mapping?: MappingFile;
  log?: (msg: string) => void;
};

export type Result = {
  sheet: Sheet;
  describe: Describe;
  columns: Column[];
  operation: Operation;
  matchField?: string;
  issues: Issue[];
  /** Per row, per column: the value to load (lookups resolved to IDs), or null. */
  values: Array<Array<string | null>>;
  rowStatus: Array<'ok' | 'warning' | 'error'>;
  /** Allowed picklist values per field, for the default record type. */
  allowed: Record<string, string[]>;
  required: Set<string>;
};

/** The context checks get: everything is already loaded, so checks are pure and synchronous. */
export type Ctx = {
  sheet: Sheet;
  describe: Describe;
  columns: Column[];
  values: Array<Array<string | null>>;
  add: (check: CheckId, row: number | undefined, col: number | undefined, params?: Params) => void;
};

const COUNTRY_ALIASES: Record<string, string[]> = {
  BE: ['belgie', 'belgique', 'belgien', 'belgium', 'belgica'],
  NL: ['nederland', 'paysbas', 'niederlande', 'netherlands', 'holland'],
  FR: ['frankrijk', 'france', 'frankreich'],
  DE: ['duitsland', 'allemagne', 'deutschland', 'germany'],
  LU: ['luxemburg', 'luxembourg'],
  GB: ['verenigdkoninkrijk', 'royaumeuni', 'uk', 'grootbrittannie', 'engeland', 'unitedkingdom'],
  US: ['verenigdestaten', 'etatsunis', 'usa', 'unitedstates'],
  ES: ['spanje', 'espagne', 'espana', 'spain'],
  IT: ['italie', 'italia', 'italy'],
  CH: ['zwitserland', 'suisse', 'schweiz', 'switzerland'],
};

const ws = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

export async function checkSheet(sheet: Sheet, org: OrgClient, opts: Options): Promise<Result> {
  const log = opts.log ?? ((): void => {});
  const { operation } = opts;
  const describe = await org.describe(opts.sobject);
  const matchDef = matchFieldOf(describe, opts);
  const columns = mapColumns(sheet.headers, describe, operation, matchDef?.name ?? '', opts.mapping);
  log(`mapped columns: ${columns.flatMap((c) => (c.status === 'mapped' && c.field ? [c.field.name] : [])).join(', ')}`);
  const matchCol = matchDef && columns.find((c) => c.status === 'mapped' && c.field?.name === matchDef.name);
  if (matchDef && operation !== 'insert' && !matchCol) {
    throw new FileError(`No column maps to the match field ${matchDef.name}. Add one, or map it in a mapping file.`);
  }

  const issues: Issue[] = [];
  const add: Ctx['add'] = (check, row, col, params = {}) => issues.push({ check, severity: severityOf(check), row, col, params });
  const values = sheet.rows.map((r) => r.cells.map((): string | null => null));
  const ctx: Ctx = { sheet, describe, columns, values, add };

  addColumnIssues(ctx, operation);
  const defaultRt = defaultRecordType(describe);
  const rowRt = resolveRecordTypes(ctx).map((rt) => rt ?? defaultRt);
  const picklists = await loadPicklists(org, describe.name, new Set([defaultRt, ...rowRt]), log);
  log(`loaded picklist values for ${Object.keys(picklists).length} record type(s)`);

  checkCells(ctx, rowRt, picklists, opts.mapping?.values ?? {});
  await resolveLookups(ctx, org, log);
  const exists = await checkDuplicates(ctx, org, operation, matchCol, log);
  checkRequired(ctx, operation, matchCol, exists);

  const rowStatus = sheet.rows.map((_, r) => {
    const sev = new Set(issues.filter((i) => i.row === r).map((i) => i.severity));
    return sev.has('error') ? 'error' : sev.has('warning') ? 'warning' : 'ok';
  });
  return {
    sheet,
    describe,
    columns,
    operation,
    matchField: matchDef?.name,
    issues,
    values,
    rowStatus,
    allowed: allowedByField(describe, columns, picklists[defaultRt]),
    required: new Set(requiredFields(describe).map((f) => f.name)),
  };
}

/** Validate --operation and --match-field against the object, and return the match field. */
function matchFieldOf(describe: Describe, { operation, matchField = operation === 'update' ? 'Id' : undefined }: Options): Field | undefined {
  if (operation === 'upsert' && !matchField) throw new FileError('Upsert needs --match-field (an external ID field or Id).');
  if (operation === 'update' && matchField !== 'Id') throw new FileError('Update matches on Id. Use --operation upsert to match on an external ID.');
  if (!matchField) return undefined;
  const field = describe.fields.find((f) => f.name.toLowerCase() === matchField.toLowerCase());
  if (!field) throw new FileError(`--match-field ${matchField} is not a field of ${describe.name}.`);
  if (operation === 'upsert' && field.name !== 'Id' && !field.externalId) {
    throw new FileError(`${field.name} is not an external ID field, so it can't be used to upsert.`);
  }
  return field;
}

function addColumnIssues({ columns, add }: Ctx, operation: Operation): void {
  for (const c of columns) {
    if (c.status === 'unknown') add('column.unknown', undefined, c.index, { header: c.header, ...(c.suggestion ? { suggestion: c.suggestion } : {}) });
    if (c.status === 'notWritable') add('column.notWritable', undefined, c.index, { field: c.field!.name, operation });
    if (c.status === 'duplicate') add('column.duplicate', undefined, c.index, { field: c.field!.name, other: c.other! });
  }
}

async function loadPicklists(org: OrgClient, sobject: string, recordTypes: Set<string>, log: (msg: string) => void): Promise<Record<string, PicklistValues>> {
  const entries = await Promise.all(
    [...recordTypes].map(async (rt) => {
      // UI API doesn't support every object; then fall back to describe (no record type or dependency info).
      const pv = await org.picklistValues(sobject, rt).catch((e: Error): PicklistValues => {
        log(`UI API picklist values unavailable for ${sobject} ${rt} (${e.name}); using describe, without record type or dependency checks`);
        return {};
      });
      return [rt, pv] as const;
    })
  );
  return Object.fromEntries(entries);
}

/** Allowed values per mapped field, for the Fields tab: picklist values, record type names, country names. */
function allowedByField(describe: Describe, columns: Column[], pv: PicklistValues | undefined): Record<string, string[]> {
  const allowed: Record<string, string[]> = {};
  for (const c of columns) {
    const f = c.field;
    if (c.status !== 'mapped' || !f) continue;
    const country = countryCodeField(describe, f);
    if (f.type === 'picklist' || f.type === 'multipicklist') allowed[f.name] = allowedValues(f, pv);
    else if (f.name === 'RecordTypeId') allowed[f.name] = describe.recordTypeInfos.filter((i) => !i.master && i.active && i.available).map((i) => i.name);
    else if (country) allowed[f.name] = country.picklistValues.filter((v) => v.active).map((v) => v.label);
  }
  return allowed;
}

export function defaultRecordType(describe: Describe): string {
  const infos = describe.recordTypeInfos ?? [];
  return (infos.find((i) => i.defaultRecordTypeMapping && i.available && i.active) ?? infos.find((i) => i.master))?.recordTypeId ?? MASTER_RECORD_TYPE;
}

/** Record type per row from the record type column (by ID, DeveloperName or Name), or undefined for the default. */
function resolveRecordTypes(ctx: Ctx): Array<string | undefined> {
  const { describe, columns, sheet, values, add } = ctx;
  const col = columns.find((c) => c.status === 'mapped' && c.field?.name === 'RecordTypeId');
  if (!col) return sheet.rows.map(() => undefined);
  const infos = describe.recordTypeInfos.filter((i) => !i.master);
  const usable = infos.filter((i) => i.active && i.available);
  return sheet.rows.map((row, r) => {
    const text = cellText(row.cells[col.index]);
    if (!text) return undefined;
    const t = text.toLowerCase();
    const info = infos.find((i) => i.recordTypeId.slice(0, 15).toLowerCase() === t.slice(0, 15) || i.developerName.toLowerCase() === t || i.name.toLowerCase() === t);
    if (!info) {
      add('recordType.unknown', r, col.index, { value: text, object: describe.label, allowed: usable.map((i) => i.name).join(', ') });
      return undefined;
    }
    if (!info.active || !info.available) {
      add('recordType.unavailable', r, col.index, { value: text });
      return undefined;
    }
    values[r][col.index] = info.recordTypeId;
    return info.recordTypeId;
  });
}

function allowedValues(field: Field, pv: PicklistValues | undefined): string[] {
  const ui = pv?.[field.name];
  return ui ? ui.values.map((v) => v.value) : field.picklistValues.filter((v) => v.active).map((v) => v.value);
}

/** The ...CountryCode picklist for a ...Country text field, when State and Country Picklists are on. */
export function countryCodeField(describe: Describe, field: Field): Field | undefined {
  if (!field.name.endsWith('Country')) return undefined;
  return describe.fields.find((f) => f.name === `${field.name}Code` && f.type === 'picklist');
}

/** Convert one non-empty cell: picklists (per record type), countries, IDs, or simple types. */
function convertCell(describe: Describe, field: Field, raw: Cell, pv: PicklistValues | undefined, recordType: string): Converted {
  const text = cellText(raw);
  const country = countryCodeField(describe, field);
  // Picklists get the untrimmed text: stray spaces are a mismatch to fix and mark.
  if (field.type === 'picklist' || field.type === 'multipicklist') return checkPicklist(typeof raw === 'string' ? raw : text, field, allowedValues(field, pv), recordType);
  if (country) return checkCountry(text, country);
  if (field.type === 'id') return isValidId(text) ? { value: text } : { value: null, finding: { check: 'lookup.badId', params: { value: text } } };
  return convert(raw, field);
}

/** Type, picklist, record-type picklist, dependent picklist and country checks, per cell. */
function checkCells(ctx: Ctx, rowRt: string[], picklists: Record<string, PicklistValues>, valueMaps: Record<string, Record<string, string>>): void {
  const { describe, columns, sheet, values, add } = ctx;
  const rtName = new Map(describe.recordTypeInfos.map((i) => [i.recordTypeId, i.name]));
  const maps = new Map(Object.entries(valueMaps).map(([f, m]) => [f.toLowerCase(), new Map(Object.entries(m ?? {}).map(([k, v]) => [ws(k), String(v)]))]));
  const mapped = columns.filter((c) => c.status === 'mapped' && c.field && c.field.type !== 'reference');

  sheet.rows.forEach((row, r) => {
    const pv = picklists[rowRt[r]];
    const byField = new Map<string, { col: number; value: string }>();
    for (const c of mapped) {
      const field = c.field!;
      const original = row.cells[c.index];
      if (original === null) continue;
      const mappedTo = maps.get(field.name.toLowerCase())?.get(ws(cellText(original)));
      if (mappedTo !== undefined) add('fix.valueMap', r, c.index, { from: cellText(original), to: mappedTo });
      const out = convertCell(describe, field, mappedTo ?? original, pv, rtName.get(rowRt[r]) ?? '');
      // A value-map fix already explains the change; don't stack a second fix on the same cell.
      if (out.finding && !(mappedTo !== undefined && severityOf(out.finding.check) === 'fixed')) add(out.finding.check, r, c.index, out.finding.params);
      values[r][c.index] = out.value;
      if (out.value !== null) byField.set(field.name, { col: c.index, value: out.value });
    }
    checkDependencies(ctx, r, byField, pv);
  });
}

/** Dependent picklists: the dependent value must be valid for the controlling value (UI API validFor indexes). */
function checkDependencies({ describe, values, add }: Ctx, r: number, byField: Map<string, { col: number; value: string }>, pv: PicklistValues | undefined): void {
  for (const [name, dep] of byField) {
    const field = describe.fields.find((f) => f.name === name)!;
    const ui = pv?.[name];
    const ctrl = field.controllerName && field.type === 'picklist' ? byField.get(field.controllerName) : undefined;
    const idx = ctrl ? ui?.controllerValues[ctrl.value] : undefined;
    if (!ui || !ctrl || idx === undefined) continue;
    const okValues = ui.values.filter((v) => v.validFor.includes(idx)).map((v) => v.value);
    if (okValues.includes(dep.value)) continue;
    const ctrlField = describe.fields.find((f) => f.name === field.controllerName);
    add('picklist.dependent', r, dep.col, { value: dep.value, controller: ctrlField?.label ?? ctrl.value, controllerValue: ctrl.value, allowed: okValues.join(', ') });
    values[r][dep.col] = null;
  }
}

export function checkPicklist(text: string, field: Field, allowed: string[], recordType: string): Converted {
  if (field.type === 'multipicklist') {
    const parts = text.split(';').map((p) => p.trim()).filter(Boolean);
    const out: string[] = [];
    for (const p of parts) {
      const one = checkPicklist(p, { ...field, type: 'picklist' }, allowed, recordType);
      // An error or warning on one value is the finding for the cell; fixes are summed up below.
      if (one.value === null || one.finding?.check === 'picklist.unrestricted') return { value: one.value === null ? null : text, finding: one.finding };
      out.push(one.value);
    }
    const value = out.join(';');
    return value === text ? { value } : { value, finding: { check: 'fix.multiselect', params: { from: text, to: value } } };
  }
  if (allowed.includes(text)) return { value: text };
  const fixed = allowed.find((v) => ws(v) === ws(text));
  if (fixed) return { value: fixed, finding: { check: 'fix.picklist', params: { from: text, to: fixed } } };
  const all = field.picklistValues.filter((v) => v.active).map((v) => v.value);
  const elsewhere = all.find((v) => ws(v) === ws(text));
  if (elsewhere && field.restrictedPicklist) return { value: null, finding: { check: 'picklist.recordType', params: { value: text, recordType, allowed: allowed.join(', ') } } };
  if (!field.restrictedPicklist) return { value: text, finding: { check: 'picklist.unrestricted', params: { value: text, field: field.label } } };
  const suggestion = closest(text, allowed);
  return { value: null, finding: { check: 'picklist.invalid', params: { value: text, field: field.label, ...(suggestion ? { suggestion } : {}) } } };
}

/**
 * With State and Country Picklists on, a country must be one the org knows. The value to load is the ISO code
 * (written to the ...CountryCode field), so it doesn't depend on the user's language. Anything but the exact
 * label (codes, Dutch/French/German names, other spellings) is fixed and marked.
 */
export function checkCountry(text: string, codeField: Field): Converted {
  const countries = codeField.picklistValues.filter((v) => v.active);
  const exact = countries.find((v) => v.label === text);
  if (exact) return { value: exact.value };
  const p = norm(text);
  const hit =
    countries.find((v) => norm(v.label) === p || norm(v.value) === p) ??
    countries.find((v) => COUNTRY_ALIASES[v.value]?.includes(p));
  if (hit) return { value: hit.value, finding: { check: 'fix.country', params: { from: text, to: `${hit.label} (${hit.value})` } } };
  return { value: null, finding: { check: 'country.invalid', params: { value: text } } };
}

export function requiredFields(describe: Describe): Field[] {
  return describe.fields.filter((f) => f.createable && !f.nillable && !f.defaultedOnCreate && f.type !== 'boolean');
}

/** Required fields on insert (and on upsert for rows that will be inserted); the match field on update/upsert. */
function checkRequired(ctx: Ctx, operation: Operation, matchCol: Column | undefined, exists: boolean[]): void {
  const { describe, columns, sheet, add, values } = ctx;
  const required = requiredFields(describe);
  const colOf = new Map(columns.filter((c) => c.status === 'mapped').map((c) => [c.field!.name, c]));
  sheet.rows.forEach((row, r) => {
    const empty = (col: Column): boolean => row.cells[col.index] === null;
    if (matchCol && operation !== 'insert' && empty(matchCol)) add('required.missing', r, matchCol.index, { field: matchCol.field!.label });
    if (operation === 'update' || (operation === 'upsert' && exists[r])) return;
    for (const f of required) {
      const col = colOf.get(f.name);
      if (!col) add('required.missing', r, undefined, { field: f.label });
      else if (empty(col) && values[r][col.index] === null) add('required.missing', r, col.index, { field: f.label });
    }
  });
}
