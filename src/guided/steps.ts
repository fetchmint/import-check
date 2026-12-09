import { existsSync, readdirSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { SfError } from '@salesforce/core';
import type { Lang } from '../core/messages.js';
import type { Describe, Field } from '../core/org.js';
import { typeLabel, writableFields, type Operation } from '../core/fields.js';
import { fieldTitle, mapColumns, suggestFields, type MappingFile } from '../core/mapping.js';
import type { Sheet } from '../core/read.js';
import { cellText } from '../core/values.js';
import type { Choice, Prompter } from './prompter.js';
import { say } from './texts.js';

export type OrgEntry = { username: string; alias?: string; isDefault: boolean; expired: boolean };
export type ObjectEntry = { name: string; label: string };
export type Ask = { prompt: Prompter; lang: Lang };

const IMPORTABLE = /\.(xlsx|csv)$/i;
/** Our own outputs and Excel's lock files are never the file to check. */
const OURS = /(\.checked\.xlsx|\.clean\.csv)$/i;

/** .xlsx and .csv files in a folder, newest first. */
export function importFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((n) => IMPORTABLE.test(n) && !OURS.test(n) && !n.startsWith('~$'))
    .flatMap((n) => {
      // Skip what can't be read as a file (broken links, folders named like a file).
      const stat = statSync(join(dir, n), { throwIfNoEntry: false });
      return stat?.isFile() ? [{ path: join(dir, n), time: stat.mtimeMs }] : [];
    })
    .sort((a, b) => b.time - a.time)
    .map((f) => f.path);
}

/** Paths pasted from Explorer or Finder often come quoted. */
const unquote = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, '$2');

export async function pickFile({ prompt, lang }: Ask, cwd: string): Promise<string> {
  const files = importFiles(cwd);
  if (files.length) {
    const choices: Array<Choice<string>> = [...files.map((f) => ({ name: relative(cwd, f), value: f })), { name: say('otherPath', lang), value: '' }];
    const picked = await prompt.select({ message: say('pickFile', lang), choices, default: files[0] });
    if (picked) return picked;
  }
  const typed = await prompt.input({
    message: say('typePath', lang),
    validate: (s) => {
      const path = resolve(cwd, unquote(s));
      if (!existsSync(path) || !statSync(path).isFile()) return say('fileNotFound', lang);
      return IMPORTABLE.test(path) ? true : say('fileType', lang);
    },
  });
  return resolve(cwd, unquote(typed));
}

export async function pickSheet({ prompt, lang }: Ask, names: string[]): Promise<string | undefined> {
  if (names.length < 2) return undefined;
  return prompt.select({ message: say('pickSheet', lang), choices: names.map((n) => ({ name: n, value: n })), default: names[0] });
}

/** If the file has a saved mapping next to it, offer to use it. */
export async function offerMapping({ prompt, lang }: Ask, mappingFile: string, cwd: string): Promise<string | undefined> {
  if (!existsSync(mappingFile)) return undefined;
  return (await prompt.confirm({ message: say('useMapping', lang, { file: display(mappingFile, cwd) }), default: true, lang })) ? mappingFile : undefined;
}

export const noOrgsError = (lang: Lang): SfError => new SfError(say('noOrgs', lang), 'NoOrgsError', undefined, 2);

export async function pickOrg({ prompt, lang }: Ask, orgs: OrgEntry[]): Promise<string> {
  if (!orgs.length) throw noOrgsError(lang);
  const sorted = [...orgs].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.alias ?? a.username).localeCompare(b.alias ?? b.username));
  const choices = sorted.map((o) => {
    const tags = [o.isDefault ? say('defaultOrg', lang) : '', o.expired ? say('expired', lang) : ''].filter(Boolean);
    return { name: (o.alias ? `${o.alias} (${o.username})` : o.username) + (tags.length ? ` [${tags.join(', ')}]` : ''), value: o.alias ?? o.username };
  });
  return prompt.select({ message: say('pickOrg', lang), choices, default: choices[0].value });
}

export async function pickObject({ prompt, lang }: Ask, objects: ObjectEntry[]): Promise<string> {
  const choices = objects.map((o) => ({ name: `${o.label} (${o.name})`, value: o.name }));
  return prompt.search({ message: say('pickObject', lang), choices });
}

export async function pickOperation({ prompt, lang }: Ask): Promise<Operation> {
  return prompt.select<Operation>({
    message: say('pickOperation', lang),
    choices: (['insert', 'update', 'upsert'] as const).map((op) => ({ name: say(op, lang), value: op })),
    default: 'insert',
  });
}

/** Id and the external ID fields; the ones a column already maps to come first. */
export async function pickMatchField({ prompt, lang }: Ask, describe: Describe, headers: string[], mapping: MappingFile | undefined): Promise<string> {
  const inFile = new Map<string, string>();
  for (const c of mapColumns(headers, describe, 'upsert', '', mapping)) if (c.status === 'mapped' && c.field) inFile.set(c.field.name, c.header);
  const keys = describe.fields
    .filter((f) => f.externalId || f.name === 'Id')
    .sort((a, b) => Number(inFile.has(b.name)) - Number(inFile.has(a.name)) || Number(b.name !== 'Id') - Number(a.name !== 'Id'));
  const choices = keys.map((f) => {
    const header = inFile.get(f.name);
    return { name: fieldTitle(f) + (header === undefined ? '' : ` — ${say('inFile', lang, { header })}`), value: f.name };
  });
  return prompt.search({ message: say('pickMatch', lang), choices });
}

const sampleOf = (sheet: Sheet, index: number): string | undefined => {
  const cell = sheet.rows.map((r) => r.cells[index]).find((c) => c !== null && c !== undefined);
  if (cell === undefined) return undefined;
  const text = cellText(cell);
  return text.length > 24 ? text.slice(0, 23) + '…' : text;
};

export type ColumnPicks = Record<string, string | null>;

/**
 * For every column that matches no field: a searchable list of fields, best suggestions first, plus "Skip this
 * column". For a lookup, optionally match on an external ID of the related object. Returns mapping-file targets.
 */
export async function pickColumns(
  { prompt, lang }: Ask,
  args: {
    sheet: Sheet;
    describe: Describe;
    operation: Operation;
    matchField?: string;
    mapping?: MappingFile;
    describeRelated: (sobject: string) => Promise<Describe>;
  }
): Promise<ColumnPicks> {
  const { sheet, describe, operation, mapping } = args;
  const columns = mapColumns(sheet.headers, describe, operation, args.matchField ?? '', mapping);
  const used = new Set(columns.flatMap((c) => (c.status === 'mapped' && c.field ? [c.field.name] : [])));
  const writable = writableFields(describe, operation);
  const picks: ColumnPicks = {};
  for (const c of columns) {
    // A repeated header can only be mapped once (mapping-file keys are unique).
    if (c.status !== 'unknown' || Object.hasOwn(picks, c.header)) continue;
    const suggestions = suggestFields(c.header, describe, operation, used).slice(0, 3);
    const choice = (f: Field, tag = ''): Choice<string | null> => ({ name: `${fieldTitle(f)} — ${typeLabel(f)}${tag}`, value: f.name, short: fieldTitle(f) });
    const choices: Array<Choice<string | null>> = [
      ...suggestions.map((f) => choice(f, `  ← ${say('suggested', lang)}`)),
      { name: say('skip', lang), value: null },
      ...writable.filter((f) => !used.has(f.name) && !suggestions.includes(f)).map((f) => choice(f)),
    ];
    const value = sampleOf(sheet, c.index);
    const sample = value === undefined ? '' : say('sample', lang, { value });
    // eslint-disable-next-line no-await-in-loop -- one question at a time
    const picked = await prompt.search({ message: say('pickField', lang, { header: c.header, sample }), choices });
    if (picked === null) {
      picks[c.header] = null;
      continue;
    }
    const field = describe.fields.find((f) => f.name === picked)!;
    used.add(field.name);
    // eslint-disable-next-line no-await-in-loop -- one question at a time
    picks[c.header] = await pickMatchBy({ prompt, lang }, field, c.header, args.describeRelated);
  }
  return picks;
}

/** For a lookup to an object with external IDs: match on ID/name (the default) or on one of those external IDs. */
async function pickMatchBy({ prompt, lang }: Ask, field: Field, header: string, describeRelated: (sobject: string) => Promise<Describe>): Promise<string> {
  const [target] = field.referenceTo;
  // Owners are matched by username or email, record types by name; polymorphic lookups by ID.
  if (field.type !== 'reference' || field.referenceTo.length !== 1 || !field.relationshipName || ['User', 'RecordType'].includes(target)) return field.name;
  const related = await describeRelated(target);
  const keys = related.fields.filter((f) => f.externalId);
  if (!keys.length) return field.name;
  return prompt.select({
    message: say('pickMatchBy', lang, { header, object: related.label }),
    choices: [
      { name: say('byIdOrName', lang), value: field.name },
      ...keys.map((k) => ({ name: `${fieldTitle(k)}  →  ${field.relationshipName!}.${k.name}`, value: `${field.relationshipName!}.${k.name}` })),
    ],
    default: field.name,
  });
}

/** A path as the user would type it: relative to the folder they're in, when it's inside it. */
export function display(path: string, cwd: string): string {
  const rel = relative(cwd, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path;
}

/** Quote an argument so it pastes into bash, zsh, PowerShell and cmd alike. */
export function quoteArg(s: string): string {
  if (/^[\w@%+=:,./\\-]+$/.test(s)) return s;
  return /["$`]/.test(s) ? `'${s.replace(/'/g, "''")}'` : `"${s}"`;
}

/** The exact command line that repeats a run without questions. */
export function commandLine(command: string, flags: Array<[string, string | boolean | undefined]>): string {
  const parts = ['sf', command];
  for (const [name, value] of flags) {
    if (value === undefined || value === false) continue;
    parts.push(`--${name}`);
    if (value !== true) parts.push(quoteArg(value));
  }
  return parts.join(' ');
}

/**
 * The Salesforce CLI command that loads a clean CSV with Bulk API 2.0. The clean CSV always uses LF line endings,
 * so --line-ending LF is passed (the CLI assumes CRLF on Windows).
 */
export function loadCommand(args: { operation: Operation; sobject: string; file: string; org: string; matchField?: string }): string {
  const verb = { insert: 'data import bulk', update: 'data update bulk', upsert: 'data upsert bulk' }[args.operation];
  return commandLine(verb, [
    ['file', args.file],
    ['sobject', args.sobject],
    ['target-org', args.org],
    ['external-id', args.operation === 'upsert' ? args.matchField : undefined],
    ['line-ending', 'LF'],
    ['wait', '10'],
  ]);
}

export const isXlsx = (file: string): boolean => extname(file).toLowerCase() === '.xlsx';
