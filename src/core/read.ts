import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';

export type Cell = string | number | boolean | Date | null;

export type Row = { line: number; cells: Cell[] };

export type Sheet = {
  name: string;
  headers: string[];
  headerLine: number;
  rows: Row[];
  /** Line numbers of empty rows between data rows (skipped). */
  emptyRows: number[];
};

export class FileError extends Error {}

export async function readSheet(path: string, sheetName?: string): Promise<Sheet> {
  const ext = extname(path).toLowerCase();
  if (ext === '.xlsx') return readXlsx(path, sheetName);
  if (ext === '.csv' || ext === '.txt') return toSheet('csv', parseCsv(await readFile(path)));
  throw new FileError(`Unsupported file type "${ext}". Use .xlsx or .csv (save .xls files as .xlsx first).`);
}

/** Worksheet names of an .xlsx file, in workbook order; none for a CSV. */
export async function sheetNames(path: string): Promise<string[]> {
  if (extname(path).toLowerCase() !== '.xlsx') return [];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  return wb.worksheets.map((w) => w.name);
}

async function readXlsx(path: string, sheetName?: string): Promise<Sheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = sheetName ? wb.getWorksheet(sheetName) : wb.worksheets[0];
  if (!ws) {
    const names = wb.worksheets.map((w) => w.name).join(', ');
    throw new FileError(sheetName ? `Sheet "${sheetName}" not found. Sheets: ${names}.` : 'The workbook has no sheets.');
  }
  const grid: Cell[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = xlsxValue(cell);
    });
    grid[rowNumber - 1] = Array.from(cells, (c) => c ?? null);
  });
  return toSheet(ws.name, Array.from(grid, (r) => r ?? []));
}

function xlsxValue(cell: ExcelJS.Cell): Cell {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    // Percent-formatted cells hold 0.125 for 12.5 %; keep what the user sees.
    return cell.numFmt?.includes('%') ? `${+(v * 100).toPrecision(12)}%` : v;
  }
  if (typeof v === 'string') return v;
  if ('richText' in v) return v.richText.map((t) => t.text).join('');
  if ('result' in v) return v.result instanceof Date || (v.result !== undefined && typeof v.result !== 'object') ? v.result : null;
  if ('text' in v) return typeof v.text === 'string' ? v.text : null;
  if ('error' in v) return v.error;
  return null;
}

/** Decode UTF-8 (with or without BOM), falling back to Windows-1252, then parse with the detected delimiter. */
export function parseCsv(buf: Buffer): Cell[][] {
  const text = decode(buf);
  // Look at the first lines together, so a title row like "Export, december" doesn't decide.
  const delimiter = detectDelimiter(text.split(/\r?\n/).slice(0, 10).join('\n'));
  // eslint-disable-next-line camelcase -- csv-parse option names
  const records: string[][] = parse(text, { delimiter, relax_column_count: true, relax_quotes: true });
  return records.map((r) => r.map((c) => (c.trim() === '' ? null : c)));
}

export function decode(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export function detectDelimiter(lines: string): string {
  const unquoted = lines.replace(/"[^"]*"/g, '');
  const counts = [';', ',', '\t'].map((d) => [d, unquoted.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

const isEmpty = (c: Cell): boolean => c === null || (typeof c === 'string' && c.trim() === '');

/** Find the header row (skipping title rows above it), then split data rows from empty ones. */
export function toSheet(name: string, grid: Cell[][]): Sheet {
  const filled = grid.map((r) => r.filter((c) => !isEmpty(c)).length);
  const max = Math.max(0, ...filled.slice(0, 20));
  const headerIdx = filled.findIndex((n, i) => i < 20 && n >= Math.max(1, Math.ceil(max * 0.6)) && grid[i].every((c) => isEmpty(c) || typeof c === 'string'));
  if (max === 0 || headerIdx < 0) throw new FileError('No header row found: the file looks empty.');

  let lastData = grid.length - 1;
  while (lastData > headerIdx && grid[lastData].every(isEmpty)) lastData--;

  const width = Math.max(...grid.slice(headerIdx, lastData + 1).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => {
    const h = grid[headerIdx][i];
    return isEmpty(h) ? `(${columnLetter(i)})` : String(h).trim();
  });

  const rows: Row[] = [];
  const emptyRows: number[] = [];
  for (let i = headerIdx + 1; i <= lastData; i++) {
    const r = grid[i] ?? [];
    if (r.every(isEmpty)) emptyRows.push(i + 1);
    else rows.push({ line: i + 1, cells: Array.from({ length: width }, (_, c) => (isEmpty(r[c] ?? null) ? null : r[c])) });
  }

  // Drop trailing columns that have neither a header nor data.
  let keep = width;
  while (keep > 0 && headers[keep - 1].startsWith('(') && rows.every((r) => r.cells[keep - 1] === null)) keep--;
  return {
    name,
    headers: headers.slice(0, keep),
    headerLine: headerIdx + 1,
    rows: rows.map((r) => ({ ...r, cells: r.cells.slice(0, keep) })),
    emptyRows,
  };
}

export function columnLetter(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
