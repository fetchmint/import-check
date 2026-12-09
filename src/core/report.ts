import type { Issue, Result } from './check.js';
import { requiredFields, typeLabel, writableFields } from './fields.js';
import type { Column } from './mapping.js';
import { HINTS, fill, type CheckId, type Params, type Severity } from './messages.js';
import type { Describe, Field } from './org.js';

/**
 * The --json view of a check, for scripts and AI agents. It holds column headers, row numbers, field names and org
 * metadata (labels, allowed picklist values), but never a value from the file: messages are written without the
 * cell value, and a fix or suggestion is only included when it comes from the org.
 */

export type FieldRef = { name: string; label: string };

export type ColumnJson = {
  header: string;
  /** 0-based position of the column in the file. */
  index: number;
  status: 'matched' | 'unknown' | 'ignored' | 'notWritable' | 'duplicate';
  /** The field the column goes into (matched), or would go into (notWritable, duplicate). */
  field?: FieldRef;
  /** For a lookup matched on an external ID of the related object: that field, as in `Parent.Customer_Number__c`. */
  matchBy?: string;
  /** For a duplicate: the header of the column that already fills the field. */
  duplicateOf?: string;
  /** For an unknown column: the most likely field. Never applied without a mapping. */
  suggestion?: FieldRef;
};

export type IssueJson = {
  /** Row number as in the file (the header row for column problems). */
  row: number;
  /** Column header; absent for a row problem such as a required field without a column. */
  column?: string;
  /** Field API name. */
  field?: string;
  check: CheckId;
  severity: Severity;
  /** What is wrong, in English, without the value from the file. */
  message: string;
  /** For fixed cells: the value it was changed to, when that value comes from the org (a picklist value, a country). */
  fix?: string;
  /** A suggestion from the org: the allowed picklist value or the field the check thinks is meant. */
  suggestion?: string;
};

export type IssuesJson = { issues: IssueJson[]; issueCount: number; issuesTruncated: boolean };

/** At most this many issues in the JSON; the counts in `problems` always cover all of them. */
export const MAX_ISSUES = 500;

/** Messages without values from the file: only headers, field names, row numbers and org metadata. */
const SAFE: Record<CheckId, string> = {
  'column.unknown': 'No field matches column "{header}", so it is ignored.{hint}',
  'column.notWritable': 'Field {field} cannot be set on {operation}, so this column is ignored.',
  'column.duplicate': 'Column "{other}" already maps to {field}, so this column is ignored.',
  'required.missing': '{field} is required.',
  'type.number': 'The value is not a number.',
  'type.integer': 'The value must be a whole number.',
  'type.tooLarge': 'The number has too many digits: at most {max} before the decimal point.',
  'type.rounded': 'The number has more than {max} decimals; Salesforce will round it.',
  'type.date': 'The value is not a date. Use dd/mm/yyyy.',
  'type.dateImpossible': 'The date does not exist.',
  'type.datetime': 'The value is not a date and time. Use dd/mm/yyyy hh:mm.',
  'type.boolean': 'The value is not yes or no. Use yes/no, ja/nee, oui/non, true/false or 1/0.',
  'type.email': 'The value is not a valid email address.',
  'type.url': 'The value does not look like a web address.',
  'type.tooLong': 'Text is {length} characters; {field} allows at most {max}.',
  'picklist.invalid': 'The value is not an allowed value for {field}.{hint}',
  'picklist.unrestricted': 'The value is not in the {field} picklist. Salesforce will accept it, but it will not appear in the list.',
  'picklist.recordType': 'The value is not allowed for record type {recordType}. Allowed: {allowed}.',
  'picklist.dependent': 'The value is not allowed for the value of {controller} in this row. Allowed: {allowed}.',
  'recordType.unknown': 'The value is not a record type of {object}. Available: {allowed}.',
  'recordType.unavailable': 'The record type is inactive or not available to your user.',
  'lookup.notFound': 'No {object} found with this {by}.',
  'lookup.ambiguous': '{count} records of {object} have this name. Use the ID instead.',
  'lookup.badId': 'The value is not a valid Salesforce ID (wrong checksum).',
  'lookup.wrongObject': 'The value is not the ID of a {object}.',
  'owner.inactive': 'The user is inactive and cannot own records.',
  'duplicate.file': 'Same {field} as row {row}.',
  'duplicate.key': 'Same {field} as row {row}; each record can appear only once.',
  'duplicate.org': 'A {object} with this {field} already exists. Use upsert instead of insert?',
  'update.notFound': 'No {object} with this {field} exists, so it cannot be updated.',
  'country.invalid': 'The value is not a country this org knows.',
  'fix.picklist': 'Changed the value to the allowed picklist value "{to}" (case or spacing).',
  'fix.valueMap': 'Changed the value with the value map of the mapping file.',
  'fix.country': 'Changed the country to {to}.',
  'fix.date': 'Read the date as day/month/year.',
  'fix.serialDate': 'Read an Excel date number as a date.',
  'fix.decimal': 'Read the number with a decimal comma or thousands separators.',
  'fix.multiselect': 'Cleaned up the separators, spacing or case of the multi-select values.',
};

/** Params that hold a value from the file; never passed to a message. */
const FROM_FILE = new Set(['value', 'from', 'to', 'controllerValue', 'candidates']);

const ref = (f: Field): FieldRef => ({ name: f.name, label: f.label });

export function columnsJson(columns: Column[]): ColumnJson[] {
  return columns.map((c) => {
    const status = c.status === 'mapped' ? 'matched' : c.status;
    return {
      header: c.header,
      index: c.index,
      status,
      ...(c.field ? { field: ref(c.field) } : {}),
      ...(c.matchBy ? { matchBy: `${c.field?.relationshipName ?? c.field?.name ?? ''}.${c.matchBy}` } : {}),
      ...(c.status === 'duplicate' && c.other !== undefined ? { duplicateOf: c.other } : {}),
      ...(c.suggested ? { suggestion: ref(c.suggested) } : {}),
    };
  });
}

/** The fix to show for a fixed cell, only when the new value comes from the org. */
function orgFix(i: Issue, field: Field | undefined): string | undefined {
  const to = i.params.to === undefined ? undefined : String(i.params.to);
  if (i.check === 'fix.picklist' || i.check === 'fix.country') return to;
  // A value map writes what the mapping file says; for a picklist that is one of the org's values.
  if (i.check === 'fix.valueMap' && (field?.type === 'picklist' || field?.type === 'multipicklist')) return to;
  return undefined;
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, fixed: 2 };

/** One entry per problem cell or row, column problems first, then errors, warnings and fixes, capped at `max`. */
export function issuesJson(result: Result, max = MAX_ISSUES): IssuesJson {
  const { sheet, columns, describe } = result;
  const required = requiredFields(describe);
  const sorted = [...result.issues].sort(
    (a, b) =>
      Number(a.row !== undefined) - Number(b.row !== undefined) ||
      RANK[a.severity] - RANK[b.severity] ||
      (a.row ?? -1) - (b.row ?? -1) ||
      (a.col ?? -1) - (b.col ?? -1)
  );
  const issues = sorted.slice(0, max).map((i): IssueJson => {
    const col = i.col === undefined ? undefined : columns[i.col];
    // A required field without a column only has its label; find the API name.
    const field = col?.field ?? (i.check === 'required.missing' ? required.find((f) => f.label === i.params.field) : undefined);
    const params: Params = Object.fromEntries(Object.entries(i.params).filter(([k]) => !FROM_FILE.has(k)));
    let suggestion: string | undefined;
    if (i.check === 'column.unknown' && col?.suggested) suggestion = col.suggested.name;
    if (i.check === 'picklist.invalid' && i.params.suggestion !== undefined) suggestion = String(i.params.suggestion);
    const fix = orgFix(i, field);
    if (fix !== undefined) params.to = fix;
    const hint = suggestion === undefined ? '' : fill(HINTS.didYouMean.en, { suggestion: i.check === 'column.unknown' ? String(i.params.suggestion) : `"${suggestion}"` });
    return {
      row: i.row === undefined ? sheet.headerLine : sheet.rows[i.row].line,
      ...(col ? { column: col.header } : {}),
      ...(field ? { field: field.name } : {}),
      check: i.check,
      severity: i.severity,
      message: fill(SAFE[i.check], { ...params, hint }),
      ...(fix !== undefined ? { fix } : {}),
      ...(suggestion !== undefined ? { suggestion } : {}),
    };
  });
  return { issues, issueCount: result.issues.length, issuesTruncated: result.issues.length > max };
}

export type FieldJson = {
  name: string;
  label: string;
  /** As Salesforce Setup shows it: "string(255)", "Lookup(Account)", "picklist". */
  type: string;
  requiredOnInsert: boolean;
  createable: boolean;
  updateable: boolean;
  externalId?: true;
  /** For lookups: the related objects, and what a column can hold to find the related record. */
  lookup?: { objects: string[]; by: string[] };
};

/**
 * Every field a column can be mapped to (insert or update), required ones first. `relatedExternalIds` lists the
 * external ID fields of related objects, so a lookup can be matched as `Relationship.Field`.
 */
export function fieldsJson(describe: Describe, relatedExternalIds: Record<string, string[]> = {}): FieldJson[] {
  const required = new Set(requiredFields(describe).map((f) => f.name));
  return writableFields(describe, 'upsert').map((f) => ({
    name: f.name,
    label: f.label,
    type: typeLabel(f),
    requiredOnInsert: required.has(f.name),
    createable: f.createable,
    updateable: f.updateable,
    ...(f.externalId ? { externalId: true as const } : {}),
    ...(f.type === 'reference' ? { lookup: { objects: f.referenceTo, by: lookupBy(f, relatedExternalIds) } } : {}),
  }));
}

/** What a lookup column can hold, in the words of a mapping file target. */
function lookupBy(f: Field, relatedExternalIds: Record<string, string[]>): string[] {
  const [target] = f.referenceTo;
  if (f.referenceTo.length !== 1 || !f.relationshipName) return ['Salesforce ID'];
  if (target === 'User') return ['Salesforce ID', 'username', 'email'];
  if (target === 'RecordType') return ['Salesforce ID', 'record type name or developer name'];
  return ['Salesforce ID', 'record name', ...(relatedExternalIds[target] ?? []).map((x) => `${f.relationshipName!}.${x}`)];
}

/** Related objects whose external IDs are worth listing: single-object lookups, except users and record types. */
export function lookupTargets(describe: Describe): string[] {
  const targets = writableFields(describe, 'upsert')
    .filter((f) => f.type === 'reference' && f.referenceTo.length === 1 && f.relationshipName && !['User', 'RecordType'].includes(f.referenceTo[0]))
    .map((f) => f.referenceTo[0]);
  return [...new Set(targets)];
}
