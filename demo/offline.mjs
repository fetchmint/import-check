// The same reader, checks and writers as sf import check, with local Salesforce responses.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkSheet } from '../src/core/check.js';
import { stats, writeChecked, writeClean } from '../src/core/output.js';
import { readSheet } from '../src/core/read.js';
import { DEMO, fixtureOrg, seededRecords } from '../test/helpers/fixture-org.js';

const records = seededRecords();
const org = fixtureOrg(records);
const out = join('tmp', 'demo');

async function review(sheet, name, sobject, folder) {
  await mkdir(folder, { recursive: true });
  const result = await checkSheet(sheet, org, { sobject, operation: 'insert' });
  const checked = join(folder, name + '.checked.xlsx');
  const csv = join(folder, name + '.clean.csv');
  await writeChecked(result, checked, 'en', { file: name + '.xlsx', org: 'offline demo', now: new Date() });
  const count = await writeClean(result, csv);
  const { rows, errors, warnings, fixed } = stats(result);
  console.log(`${name}.xlsx → ${sobject}  ·  ${rows} rows`);
  console.log(`  ${errors} rows with errors, ${warnings} with warnings, ${fixed} fixed cells`);
  console.log(`  ${checked}`);
  console.log(`  ${csv}  ·  ${count} rows including warnings\n`);
}

const accounts = await readSheet(join(DEMO, 'klanten.xlsx'));
await review(accounts, 'klanten', 'Account', out);

// Suppose the client confirms Hasselt. Change the in-memory copy only.
const parent = records.Account.find((a) => a.Name === 'Bakkerij Janssens' && a.BillingCity === 'Hasselt');
const tearoom = accounts.rows.find((row) => row.cells[0] === 'K-1022');
tearoom.cells[accounts.headers.indexOf('Moederbedrijf')] = parent.Id;
console.log(`Row ${tearoom.line} · Recheck with the confirmed parent in Hasselt (${parent.Id})`);
await review(accounts, 'klanten', 'Account', join(out, 'rechecked'));

await review(await readSheet(join(DEMO, 'contacten.xlsx')), 'contacten', 'Contact', out);
