import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { checkSheet } from '../src/core/check.js';
import { readSheet } from '../src/core/read.js';
import { fixtureOrg, seededRecords } from './helpers/fixture-org.js';

const DEMO = join(import.meta.dirname, '..', 'demo');

function expected(file: string): string[] {
  return readFileSync(join(DEMO, 'EXPECTED.md'), 'utf8')
    .split('\n')
    .filter((l) => l.startsWith(`| ${file} |`))
    .map((l) => l.split('|').map((c) => c.trim()))
    .map(([, , row, column, check]) => `${row}:${column}:${check}`)
    .sort();
}

describe('demo files (fixture org)', () => {
  for (const [file, sobject] of [
    ['klanten.xlsx', 'Account'],
    ['contacten.xlsx', 'Contact'],
  ]) {
    it(`finds exactly the planted problems in ${file}`, async () => {
      const sheet = await readSheet(join(DEMO, file));
      const res = await checkSheet(sheet, fixtureOrg(seededRecords()), { sobject, operation: 'insert' });
      const found = res.issues.map((i) => `${i.row === undefined ? sheet.headerLine : sheet.rows[i.row].line}:${i.col === undefined ? '-' : sheet.headers[i.col]}:${i.check}`).sort();
      expect(found).to.deep.equal(expected(file));
    });
  }
});
