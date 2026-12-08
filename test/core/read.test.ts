import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import ExcelJS from 'exceljs';
import { decode, detectDelimiter, readSheet } from '../../src/core/read.js';

const dir = mkdtempSync(join(tmpdir(), 'import-check-read-'));

describe('read', () => {
  it('detects the delimiter', () => {
    expect(detectDelimiter('Naam;Gemeente;Omzet')).to.equal(';');
    expect(detectDelimiter('Name,City,"Revenue; total"')).to.equal(',');
    expect(detectDelimiter('Name')).to.equal(',');
    expect(detectDelimiter('Export klanten, december 2024\nNaam;Gemeente;Omzet\nA;B;1')).to.equal(';');
  });

  it('decodes UTF-8 with BOM, UTF-8 and Windows-1252', () => {
    expect(decode(Buffer.from('\ufeffBelgië', 'utf8'))).to.equal('België');
    expect(decode(Buffer.from('Liège', 'utf8'))).to.equal('Liège');
    expect(decode(Buffer.from([0x4c, 0x69, 0xe8, 0x67, 0x65, 0x20, 0x80]))).to.equal('Liège €');
  });

  it('reads a Belgian CSV: semicolons, Windows-1252, a title row and empty rows', async () => {
    const text = 'Export klanten 2025;;\r\nNaam;Gemeente;Omzet\r\nBakkerij Peeters;Liège;"1.250,50"\r\n;;\r\nSlagerij Janssens;Gent;12\r\n;;\r\n';
    const file = join(dir, 'klanten.csv');
    writeFileSync(file, Buffer.from(text, 'latin1'));
    const sheet = await readSheet(file);
    expect(sheet.headers).to.deep.equal(['Naam', 'Gemeente', 'Omzet']);
    expect(sheet.headerLine).to.equal(2);
    expect(sheet.rows.map((r) => r.line)).to.deep.equal([3, 5]);
    expect(sheet.rows[0].cells).to.deep.equal(['Bakkerij Peeters', 'Liège', '1.250,50']);
    expect(sheet.emptyRows).to.deep.equal([4]);
  });

  it('reads xlsx cells: dates, numbers, percentages, rich text and formulas', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Leeg');
    const ws = wb.addWorksheet('Klanten');
    ws.addRow(['Naam', 'Klant sinds', 'Korting', 'Totaal']);
    ws.addRow([{ richText: [{ text: 'Bakkerij ' }, { text: 'Peeters' }] }, new Date(Date.UTC(2024, 0, 31)), 0.125, { formula: 'B2*2', result: 84 }]);
    ws.getCell('C2').numFmt = '0.0%';
    const file = join(dir, 'klanten.xlsx');
    await wb.xlsx.writeFile(file);
    const sheet = await readSheet(file, 'Klanten');
    expect(sheet.rows[0].cells).to.deep.equal(['Bakkerij Peeters', new Date(Date.UTC(2024, 0, 31)), '12.5%', 84]);
    try {
      await readSheet(file, 'Nope');
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('Sheets: Leeg, Klanten');
    }
  });

  it('rejects unsupported files', async () => {
    const file = join(dir, 'old.xls');
    writeFileSync(file, 'x');
    try {
      await readSheet(file);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('save .xls files as .xlsx');
    }
  });
});
