import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import ExcelJS from 'exceljs';
import { parse } from 'yaml';
import { checkSheet } from '../../src/core/check.js';
import { mappingYaml } from '../../src/core/mapping.js';
import { stats, writeChecked, writeClean } from '../../src/core/output.js';
import { toSheet } from '../../src/core/read.js';
import { fixtureOrg } from '../helpers/fixture-org.js';

const dir = mkdtempSync(join(tmpdir(), 'import-check-out-'));
const GOLDEN = join(import.meta.dirname, '..', 'fixtures', 'golden', 'checked.nl.json');

const grid = [
  ['Naam', 'Recordtype', 'Segment', 'Regio', 'Provincie', 'Land', 'Moederbedrijf', 'Klant sinds', 'Webiste'],
  ['Bakkerij Goossens', 'Klant', 'Horeca', 'Vlaanderen', 'Antwerpen', 'Belgium', null, new Date(Date.UTC(2021, 4, 1)), 'goossens.be'],
  ['Brouwerij Smets', 'Klant', 'horeca', 'Wallonië', 'Antwerpen', 'België', 'Bakkerij Janssens', '15/03/2019', null],
  ['Garage Lemmens', 'Leverancier', 'Logistiek', 'Brussel', 'Brussel', 'BE', null, '31/02/2024', null],
];

/** What a person sees in the workbook: values, fill colours and comments, per sheet. */
async function snapshot(path: string): Promise<unknown> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  return wb.worksheets.map((ws) => {
    const rows: unknown[] = [];
    ws.eachRow((row, n) => {
      row.eachCell((cell) => {
        const fill = cell.fill?.type === 'pattern' ? cell.fill.fgColor?.argb : undefined;
        const note = typeof cell.note === 'string' ? cell.note : cell.note?.texts?.map((t) => t.text).join('');
        const value = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.value;
        rows.push({ cell: cell.address, value, ...(fill ? { fill } : {}), ...(note ? { note } : {}) });
      });
      return n;
    });
    return { sheet: ws.name, rows };
  });
}

describe('output', () => {
  it('writes the checked workbook exactly as the golden file (Dutch)', async () => {
    const result = await checkSheet(toSheet('Klanten', grid), fixtureOrg(), { sobject: 'Account', operation: 'insert' });
    const path = join(dir, 'klanten.checked.xlsx');
    await writeChecked(result, path, 'nl', { file: 'klanten.xlsx', org: 'demo', now: new Date(2026, 11, 8, 9, 30) });
    const actual = await snapshot(path);
    if (process.env.UPDATE_GOLDEN || !existsSync(GOLDEN)) writeFileSync(GOLDEN, JSON.stringify(actual, null, 2) + '\n');
    expect(actual).to.deep.equal(JSON.parse(readFileSync(GOLDEN, 'utf8')));
  });

  it('writes a clean CSV with API names, fixes and IDs, and only rows without errors', async () => {
    const result = await checkSheet(toSheet('Klanten', grid), fixtureOrg(), { sobject: 'Account', operation: 'insert' });
    const path = join(dir, 'klanten.clean.csv');
    expect(await writeClean(result, path)).to.equal(1);
    expect(readFileSync(path, 'utf8')).to.equal(
      'Name,RecordTypeId,Segment__c,Region__c,Province__c,BillingCountryCode,ParentId,Customer_Since__c\n' +
        'Bakkerij Goossens,0125g000000Kq1AAAS,Horeca,Vlaanderen,Antwerpen,BE,,2021-05-01\n'
    );
    const s = stats(result);
    expect([s.rows, s.ok, s.warnings, s.errors, s.fixed]).to.deep.equal([3, 1, 0, 2, 4]);
    expect(s.problems[0].severity).to.equal('error');
  });

  it('writes a starter mapping file', async () => {
    const result = await checkSheet(toSheet('Klanten', [['Naam', 'Webiste', 'Segment'], ['X', 'x.be', 'Horca']]), fixtureOrg(), { sobject: 'Account', operation: 'insert' });
    const yaml = mappingYaml('klanten.xlsx', 'Account', result.columns, { Segment__c: [{ value: 'Horca', suggestion: 'Horeca' }, { value: '??', suggestion: undefined }] });
    expect(yaml).to.include('  Webiste: ~  # unknown column; did you mean Website (Website)?\n');
    expect(parse(yaml)).to.deep.equal({
      columns: { Naam: 'Name', Webiste: null, Segment: 'Segment__c' },
      values: { Segment__c: { Horca: 'Horeca', '??': '' } },
    });
  });
});
