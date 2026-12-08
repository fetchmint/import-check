import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { checkSheet } from '../src/core/check.js';
import type { SfRecord } from '../src/core/org.js';
import { readSheet } from '../src/core/read.js';
import { to18 } from '../src/core/values.js';
import { fixtureOrg } from './helpers/fixture-org.js';

const DEMO = join(import.meta.dirname, '..', 'demo');

type Seed = {
  users: Array<{ FirstName: string; LastName: string; Email: string; active: boolean }>;
  accounts: Array<Record<string, string> & { RecordType: string }>;
};

/** The org as demo/seed.mjs leaves it, with made-up IDs. */
function seededRecords(): Record<string, SfRecord[]> {
  const seed = JSON.parse(readFileSync(join(DEMO, 'seed-data.json'), 'utf8')) as Seed;
  const id = (prefix: string, n: number): string => to18(`${prefix}000000${String(n).padStart(6, '0')}`);
  return {
    Account: seed.accounts.map(({ RecordType, ...a }, n) => ({ ...a, Id: id('001', n + 1) })),
    User: seed.users.map((u, n) => ({ Id: id('005', n + 1), Username: `${u.Email}.demo`, Email: u.Email, Name: `${u.FirstName} ${u.LastName}`, IsActive: u.active })),
  };
}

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
