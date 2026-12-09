import { readFile, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { stringify } from 'csv-stringify/sync';
import { countryCodeField, type Issue, type Result } from './check.js';
import { label, message, title, type CheckId, type Lang, type Severity } from './messages.js';
import type { Field } from './org.js';
import { mappingYaml, updateMappingYaml, type BadValues } from './mapping.js';
export type { BadValues } from './mapping.js';
import { typeLabel, writableFields } from './fields.js';

export type Problem = { check: CheckId; severity: Severity; count: number };

export type Stats = {
  rows: number;
  ok: number;
  warnings: number;
  errors: number;
  fixed: number;
  emptyRows: number;
  problems: Problem[];
};

const RANK: Record<Severity, number> = { error: 0, warning: 1, fixed: 2 };

export function stats(result: Result): Stats {
  const counts = new Map<CheckId, Problem>();
  for (const i of result.issues) {
    const p = counts.get(i.check) ?? { check: i.check, severity: i.severity, count: 0 };
    p.count++;
    counts.set(i.check, p);
  }
  const count = (s: string): number => result.rowStatus.filter((x) => x === s).length;
  return {
    rows: result.sheet.rows.length,
    ok: count('ok'),
    warnings: count('warning'),
    errors: count('error'),
    fixed: result.issues.filter((i) => i.severity === 'fixed').length,
    emptyRows: result.sheet.emptyRows.length,
    problems: [...counts.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count),
  };
}

const FILL: Record<Severity | 'ok', string> = { error: 'FFFFC7CE', warning: 'FFFFEB9C', fixed: 'FFDDEBF7', ok: 'FFC6EFCE' };
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const worst = (issues: Issue[]): Severity => issues.map((i) => i.severity).sort((a, b) => RANK[a] - RANK[b])[0];

export type ReportInfo = { file: string; org: string; now: Date };

/** The annotated workbook: Data (original layout + Status + Issues, coloured cells with comments), Summary, Fields. */
export async function writeChecked(result: Result, path: string, lang: Lang, info: ReportInfo): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fetchmint Import Check';
  wb.created = info.now;
  wb.modified = info.now;
  const { sheet, columns, issues } = result;
  const OFFSET = 2; // Status and Issues come first, so the client can filter on them.

  const data = wb.addWorksheet(label('data', lang), { views: [{ state: 'frozen', ySplit: 1, xSplit: OFFSET }] });
  data.addRow([label('status', lang), label('issues', lang), ...sheet.headers]);
  data.getRow(1).font = { bold: true };
  const byCell = new Map<string, Issue[]>();
  const byRow = new Map<number, Issue[]>();
  for (const i of issues) {
    const key = `${i.row ?? 'h'}:${i.col ?? '-'}`;
    byCell.set(key, [...(byCell.get(key) ?? []), i]);
    if (i.row !== undefined) byRow.set(i.row, [...(byRow.get(i.row) ?? []), i]);
  }
  const annotate = (cell: ExcelJS.Cell, list: Issue[]): void => {
    cell.fill = fill(FILL[worst(list)]);
    cell.note = list.map((i) => message(i.check, lang, i.params)).join('\n\n');
  };
  columns.forEach((c) => {
    const list = byCell.get(`h:${c.index}`);
    if (list) annotate(data.getRow(1).getCell(c.index + 1 + OFFSET), list);
  });

  sheet.rows.forEach((row, r) => {
    const status = result.rowStatus[r];
    const rowIssues = byRow.get(r) ?? [];
    const summary = [...new Set(rowIssues.map((i) => (i.col === undefined ? `${title(i.check, lang)}: ${i.params.field}` : `${sheet.headers[i.col]}: ${title(i.check, lang)}`)))];
    const xr = data.addRow([label(status, lang), summary.join('; '), ...row.cells]);
    xr.getCell(1).fill = fill(FILL[status]);
    row.cells.forEach((v, c) => {
      const cell = xr.getCell(c + 1 + OFFSET);
      if (v instanceof Date) cell.numFmt = 'dd/mm/yyyy';
      const list = byCell.get(`${r}:${c}`);
      if (list) annotate(cell, list);
    });
  });
  data.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.headers.length + OFFSET } };
  data.getColumn(1).width = 14;
  data.getColumn(2).width = 48;
  sheet.headers.forEach((h, i) => {
    const longest = Math.max(h.length, ...sheet.rows.slice(0, 200).map((r) => (r.cells[i] instanceof Date ? 10 : String(r.cells[i] ?? '').length)));
    data.getColumn(i + 1 + OFFSET).width = Math.min(40, Math.max(10, longest + 2));
  });

  writeSummary(wb.addWorksheet(label('summary', lang)), result, lang, info);
  writeFields(wb.addWorksheet(label('fields', lang)), result, lang);
  await wb.xlsx.writeFile(path);
}

function writeSummary(ws: ExcelJS.Worksheet, result: Result, lang: Lang, info: ReportInfo): void {
  const s = stats(result);
  ws.columns = [{ width: 34 }, { width: 16 }, { width: 10 }];
  ws.addRow(['Fetchmint Import Check']).font = { bold: true, size: 14 };
  const pad = (n: number): string => String(n).padStart(2, '0');
  const when = `${info.now.getFullYear()}-${pad(info.now.getMonth() + 1)}-${pad(info.now.getDate())} ${pad(info.now.getHours())}:${pad(info.now.getMinutes())}`;
  for (const [k, v] of [
    ['file', info.file],
    ['object', `${result.describe.label} (${result.describe.name})`],
    ['operation', result.operation + (result.matchField ? ` (${result.matchField})` : '')],
    ['org', info.org],
    ['checkedAt', when],
  ] as const) {
    ws.addRow([label(k, lang), v]);
  }
  ws.addRow([]);
  const counts: Array<[Parameters<typeof label>[0], number, string?]> = [
    ['rows', s.rows],
    ['rowsOk', s.ok, FILL.ok],
    ['rowsWarning', s.warnings, FILL.warning],
    ['rowsError', s.errors, FILL.error],
    ['cellsFixed', s.fixed, FILL.fixed],
    ['emptyRows', s.emptyRows],
  ];
  for (const [k, n, color] of counts) {
    const r = ws.addRow([label(k, lang), n]);
    if (color) r.getCell(2).fill = fill(color);
  }
  ws.addRow([]);
  ws.addRow([label('problems', lang)]).font = { bold: true };
  ws.addRow([label('check', lang), label('severity', lang), label('count', lang)]).font = { bold: true };
  for (const p of s.problems) {
    const r = ws.addRow([title(p.check, lang), label(p.severity, lang), p.count]);
    r.getCell(2).fill = fill(FILL[p.severity]);
  }
  ws.addRow([]);
  ws.addRow([label('notChecked', lang)]).font = { italic: true };
}

/** Fields tab: the mapped columns first, then every other field the file could fill, as a reference list. */
function writeFields(ws: ExcelJS.Worksheet, result: Result, lang: Lang): void {
  ws.columns = [{ width: 24 }, { width: 24 }, { width: 24 }, { width: 18 }, { width: 10 }, { width: 80 }];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.addRow(['column', 'field', 'label', 'type', 'required', 'allowed'].map((k) => label(k as Parameters<typeof label>[0], lang))).font = { bold: true };
  const row = (column: string, f: Field, name = f.name): void => {
    ws.addRow([column, name, f.label, typeLabel(f), result.required.has(f.name) ? label('yes', lang) : '', result.allowed[f.name]?.join(', ') ?? '']);
  };
  const mapped = new Set<string>();
  for (const c of result.columns) {
    if (c.status !== 'mapped' || !c.field) continue;
    mapped.add(c.field.name);
    row(c.header, c.field, c.matchBy ? `${c.field.name} (${c.matchBy})` : c.field.name);
  }
  // A mapped country column is loaded into its ...CountryCode field, so that one isn't "other".
  const others = writableFields(result.describe, result.operation).filter((f) => !mapped.has(f.name) && !mapped.has(f.name.replace(/Code$/, '')));
  if (!others.length) return;
  ws.addRow([]);
  ws.addRow([label('otherFields', lang)]).font = { bold: true, italic: true };
  for (const f of others) row('', f);
}

/** UTF-8, comma-separated, API-name headers, fixes applied, lookups as IDs, only rows without errors. */
export async function writeClean(result: Result, path: string): Promise<number> {
  const cols = result.columns.filter((c) => c.status === 'mapped');
  // Countries are loaded as ISO codes into the ...CountryCode field (see checkCountry).
  const records = [cols.map((c) => (countryCodeField(result.describe, c.field!) ? `${c.field!.name}Code` : c.field!.name))];
  result.sheet.rows.forEach((_, r) => {
    if (result.rowStatus[r] !== 'error') records.push(cols.map((c) => result.values[r][c.index] ?? ''));
  });
  await writeFile(path, stringify(records));
  return records.length - 1;
}

/** Picklist values the check rejected, per field, with the closest allowed value: the start of a value map. */
export function badPicklistValues(result: Result): BadValues {
  const bad: BadValues = {};
  for (const i of result.issues) {
    if (i.check !== 'picklist.invalid' || i.col === undefined) continue;
    const field = result.columns[i.col].field!.name;
    const list = (bad[field] ??= []);
    if (!list.some((v) => v.value === i.params.value)) list.push({ value: String(i.params.value), suggestion: i.params.suggestion as string | undefined });
  }
  return bad;
}

/** Write a mapping file for this result, keeping the value maps of a mapping that was used. */
export async function writeMapping(result: Result, path: string, fileName: string, values: Record<string, Record<string, string>> = {}): Promise<void> {
  const bad = badPicklistValues(result);
  for (const [field, map] of Object.entries(values)) {
    const list = (bad[field] ??= []);
    for (const [value, to] of Object.entries(map)) if (!list.some((v) => v.value === value)) list.push({ value, suggestion: to || undefined });
  }
  await writeFile(path, mappingYaml(fileName, result.describe.name, result.columns, bad, result.describe));
}

/** Save column picks into a mapping file that already exists, keeping its comments and value maps; add new value maps. */
export async function updateMapping(result: Result, path: string, picks: Record<string, string | null>): Promise<void> {
  await writeFile(path, updateMappingYaml(await readFile(path, 'utf8'), picks, badPicklistValues(result)));
}
