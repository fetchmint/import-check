/* eslint-disable no-await-in-loop -- queries run one after another on purpose: gentle on API limits, easy to follow. */
import type { Ctx } from './check.js';
import type { Column, Operation } from './mapping.js';
import type { Describe, OrgClient, SfRecord } from './org.js';
import { FileError } from './read.js';
import { cellText, isValidId, looksLikeId } from './values.js';

const CHUNK = 200;

export const soqlString = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Send at most 200 distinct keys per query for each kind of match. */
async function queryIn(org: OrgClient, select: string, from: string, fields: string[], values: string[]): Promise<SfRecord[]> {
  const out: SfRecord[] = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    const list = values.slice(i, i + CHUNK).map(soqlString).join(', ');
    const where = fields.map((f) => `${f} IN (${list})`).join(' OR ');
    try {
      out.push(...(await org.query(`SELECT ${select} FROM ${from} WHERE ${where}`)));
    } catch (e) {
      // Salesforce errors quote the query, which holds file values: don't pass them on (not even as cause).
      // eslint-disable-next-line preserve-caught-error
      throw new Error(`Salesforce rejected the lookup query on ${from} by ${fields.join('/')} (${(e as Error).name}).`);
    }
  }
  return out;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v));
const lower = (v: unknown): string => str(v).toLowerCase();
const id15 = (id: string): string => id.slice(0, 15);

function groupBy(records: SfRecord[], key: string): Map<string, SfRecord[]> {
  const m = new Map<string, SfRecord[]>();
  for (const r of records) m.set(lower(r[key]), [...(m.get(lower(r[key])) ?? []), r]);
  return m;
}

type Target = { describe: Describe; isUser: boolean; nameField: string; extra?: string };
type Matches = { byId: Map<string, SfRecord>; byKey: Map<string, SfRecord[]>; byEmail: Map<string, SfRecord[]> };

/** Group related records by ID, name or external key before checking individual rows. */
async function fetchMatches(org: OrgClient, t: Target, col: Column, distinct: string[]): Promise<Matches> {
  const name = t.describe.name;
  const prefix = t.describe.keyPrefix;
  const ids = col.matchBy ? [] : distinct.filter((v) => looksLikeId(v) && isValidId(v) && (!prefix || v.startsWith(prefix)));
  const keys = distinct.filter((v) => col.matchBy ?? !looksLikeId(v));
  const m: Matches = { byId: new Map(), byKey: new Map(), byEmail: new Map() };
  if (ids.length) {
    const records = await queryIn(org, t.isUser ? 'Id, IsActive' : 'Id', name, ['Id'], ids);
    m.byId = new Map(records.map((rec) => [id15(rec.Id), rec]));
  }
  if (!keys.length) return m;
  if (col.matchBy) {
    const select = t.isUser ? `Id, IsActive, ${col.matchBy}` : `Id, ${col.matchBy}`;
    m.byKey = groupBy(await queryIn(org, select, name, [col.matchBy], keys), col.matchBy);
  } else if (t.isUser) {
    const users = await queryIn(org, 'Id, Username, Email, Name, IsActive', 'User', ['Username', 'Email'], keys);
    m.byKey = groupBy(users, 'Username');
    m.byEmail = groupBy(users, 'Email');
  } else {
    m.byKey = groupBy(await queryIn(org, ['Id', t.nameField, t.extra].filter(Boolean).join(', '), name, [t.nameField], keys), t.nameField);
  }
  return m;
}

function resolveId({ add, values }: Ctx, t: Target, at: number, m: Matches, r: number, text: string): void {
  const td = t.describe;
  const record = m.byId.get(id15(text));
  if (!isValidId(text)) add('lookup.badId', r, at, { value: text });
  else if (td.keyPrefix && !text.startsWith(td.keyPrefix)) add('lookup.wrongObject', r, at, { value: text, object: td.label });
  else if (!record) add('lookup.notFound', r, at, { object: td.label, by: 'ID', value: text });
  else if (t.isUser && record.IsActive === false) add('owner.inactive', r, at, { value: text });
  else values[r][at] = record.Id;
}

function resolveCell(ctx: Ctx, t: Target, col: Column, m: Matches, r: number, text: string): void {
  const { add, values } = ctx;
  const at = col.index;
  const td = t.describe;
  if (!col.matchBy && looksLikeId(text)) return resolveId(ctx, t, at, m, r, text);
  let found = m.byKey.get(text.toLowerCase()) ?? [];
  if (t.isUser && !found.length) {
    // Several users can share an email; prefer the active one.
    const all = m.byEmail.get(text.toLowerCase()) ?? [];
    const active = all.filter((u) => u.IsActive);
    found = active.length ? active : all.slice(0, 1);
  }
  const by = col.matchBy ?? (t.isUser ? 'username/email' : td.fields.find((f) => f.name === t.nameField)?.label ?? t.nameField);
  if (!found.length) add('lookup.notFound', r, at, { object: td.label, by, value: text });
  else if (found.length > 1) {
    const line = (rec: SfRecord): string => `- ${str(rec[t.isUser ? 'Username' : t.nameField])}${t.extra && rec[t.extra] ? `, ${str(rec[t.extra])}` : ''} (${rec.Id})`;
    add('lookup.ambiguous', r, at, { count: found.length, object: td.label, value: text, candidates: found.map(line).join('\n') });
  } else if (t.isUser && found[0].IsActive === false) add('owner.inactive', r, at, { value: text });
  else values[r][at] = found[0].Id;
}

/**
 * Resolve every lookup column to IDs: by Salesforce ID (checksum and key prefix checked), by external ID
 * (`Parent.Customer_Number__c` columns), by username or email for owners, or else by record name.
 */
export async function resolveLookups(ctx: Ctx, org: OrgClient, log: (msg: string) => void): Promise<void> {
  const { columns, sheet } = ctx;
  const lookupCols = columns.filter((c) => c.status === 'mapped' && c.field?.type === 'reference' && c.field.name !== 'RecordTypeId');
  for (const col of lookupCols) {
    const field = col.field!;
    const isUser = field.referenceTo[0] === 'User' || field.name === 'OwnerId';
    const describe = await org.describe(isUser ? 'User' : field.referenceTo[0]);
    if (col.matchBy) {
      // Use the field name as Salesforce spells it: query results are keyed by it.
      const matchField = describe.fields.find((f) => f.name.toLowerCase() === col.matchBy!.toLowerCase());
      if (!matchField) throw new FileError(`Column "${col.header}": ${col.matchBy} is not a field of ${describe.name}.`);
      col.matchBy = matchField.name;
    }
    const t: Target = {
      describe,
      isUser,
      nameField: describe.fields.find((f) => f.nameField)?.name ?? 'Name',
      extra: ['BillingCity', 'MailingCity'].find((f) => describe.fields.some((x) => x.name === f)),
    };
    const texts = new Map<number, string>();
    sheet.rows.forEach((row, r) => {
      const v = cellText(row.cells[col.index]);
      if (v) texts.set(r, v);
    });
    const distinct = [...new Set(texts.values())];
    const m = await fetchMatches(org, t, col, distinct);
    log(`lookup ${field.name} -> ${describe.name}: ${distinct.length} distinct values`);
    for (const [r, text] of texts) resolveCell(ctx, t, col, m, r, text);
  }
}

/**
 * Repeated match keys and unique external IDs on insert are errors. Other repeated emails are warnings.
 * Return whether each row matches an existing record so upsert can apply the right required fields.
 */
export async function checkDuplicates(
  ctx: Ctx,
  org: OrgClient,
  operation: Operation,
  matchCol: Column | undefined,
  log: (msg: string) => void
): Promise<boolean[]> {
  const { describe, columns, sheet, values, add } = ctx;
  const exists = sheet.rows.map(() => false);
  const key = (col: Column, value: string): string => {
    if (col.field?.type === 'id') return id15(value);
    return col.field?.caseSensitive ? value : value.toLowerCase();
  };
  const uniqueInsert = (col: Column): boolean => operation === 'insert' && Boolean(col.field?.externalId && col.field.unique);

  const fileKeys = columns.filter((c) => c.status === 'mapped' && (c === matchCol || uniqueInsert(c) || c.field?.type === 'email'));
  for (const col of fileKeys) {
    const first = new Map<string, number>();
    sheet.rows.forEach((row, r) => {
      const k = key(col, values[r][col.index] ?? '');
      if (!k) return;
      const prev = first.get(k);
      if (prev === undefined) first.set(k, r);
      else add(col === matchCol || uniqueInsert(col) ? 'duplicate.key' : 'duplicate.file', r, col.index, { field: col.header, row: sheet.rows[prev].line });
    });
  }

  const orgKeys = columns.filter((c) => c.status === 'mapped' && (c === matchCol || (operation === 'insert' && c.field?.externalId)));
  for (const col of orgKeys) {
    const name = col.field!.name;
    const distinct = [...new Set(sheet.rows.map((_, r) => values[r][col.index]).filter((v): v is string => !!v))];
    if (!distinct.length) continue;
    const found = await queryIn(org, name === 'Id' ? 'Id' : `Id, ${name}`, describe.name, [name], distinct);
    const keys = new Set(found.map((rec) => key(col, str(rec[name]))));
    log(`existing ${describe.name} by ${name}: ${found.length} of ${distinct.length}`);
    sheet.rows.forEach((_, r) => {
      const v = values[r][col.index];
      if (!v) return;
      const hit = keys.has(key(col, v));
      if (col === matchCol) exists[r] = hit;
      if (hit && operation === 'insert') add(uniqueInsert(col) ? 'duplicate.unique' : 'duplicate.org', r, col.index, { object: describe.label, field: col.field!.label, value: v });
      if (!hit && operation === 'update') add('update.notFound', r, col.index, { object: describe.label, field: col.field!.label, value: v });
    });
  }
  return exists;
}
