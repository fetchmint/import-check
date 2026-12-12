import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { checkSheet, type Result } from '../../src/core/check.js';
import type { Describe } from '../../src/core/org.js';
import { readSheet, toSheet, type Cell } from '../../src/core/read.js';
import { columnsJson, fieldsJson, issuesJson, lookupTargets } from '../../src/core/report.js';
import { cellText } from '../../src/core/values.js';
import { DEMO, FIXTURES, fixtureOrg, seededRecords } from '../helpers/fixture-org.js';

/** Every string in the org fixtures: labels, picklist values, record type names. These may appear in the JSON. */
function orgStrings(): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.add(v.trim().toLowerCase());
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  for (const dir of ['describe', ...readdirSync(join(FIXTURES, 'picklists')).map((o) => join('picklists', o))]) {
    for (const f of readdirSync(join(FIXTURES, dir))) walk(JSON.parse(readFileSync(join(FIXTURES, dir, f), 'utf8')));
  }
  return out;
}

/** All strings and numbers in a JSON value, as text. */
function leaves(v: unknown): string[] {
  if (typeof v === 'string' || typeof v === 'number') return [String(v)];
  if (Array.isArray(v)) return v.flatMap(leaves);
  if (v && typeof v === 'object') return Object.values(v).flatMap(leaves);
  return [];
}

/**
 * Values from the file (as read, and as converted for loading, like ISO dates and resolved IDs) that show up in the
 * JSON. Headers and org metadata (a cell can hold an allowed picklist value) don't count; nor do numbers of up to three
 * digits, which collide with row numbers and counts.
 */
function leaked(result: Result, json: unknown, metadata: Set<string>): string[] {
  const candidates = new Set<string>();
  const add = (s: string | null): void => {
    const t = (s ?? '').trim();
    if (t.length < 3 || /^\d{1,3}$/.test(t)) return;
    if (metadata.has(t.toLowerCase()) || result.sheet.headers.some((h) => h.trim().toLowerCase() === t.toLowerCase())) return;
    candidates.add(t);
  };
  for (const row of result.sheet.rows) for (const c of row.cells) if (c !== null) add(cellText(c));
  for (const row of result.values) for (const v of row) add(v);
  const text = leaves(json);
  // As a whole word: "Spa" is in "Space" and 3200 in "textarea(32000)", but those aren't the value.
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...candidates].filter((c) => {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escape(c)}($|[^\\p{L}\\p{N}])`, 'iu');
    return text.some((t) => re.test(t));
  });
}

describe('--json report', () => {
  const metadata = orgStrings();

  for (const [file, sobject] of [
    ['klanten.xlsx', 'Account'],
    ['contacten.xlsx', 'Contact'],
  ]) {
    it(`has no cell values from ${file} anywhere`, async () => {
      const result = await checkSheet(await readSheet(join(DEMO, file)), fixtureOrg(seededRecords()), { sobject, operation: 'insert' });
      const json = { columns: columnsJson(result.columns), ...issuesJson(result, Infinity), fields: fieldsJson(result.describe) };
      expect(json.issues.length).to.equal(result.issues.length);
      expect(leaked(result, json, metadata)).to.deep.equal([]);
      // The test itself would catch a leak: the raw issue params do hold file values.
      expect(leaked(result, result.issues, metadata)).not.to.deep.equal([]);
    });
  }

  it('has no cell values for any kind of problem', async () => {
    const headers = ['Naam', 'Recordtype', 'Segment', 'Regio', 'Provincie', 'Land', 'Moederbedrijf', 'Eigenaar', 'Klantnummer', 'Algemeen e-mailadres', 'Omzet', 'Werknemers', 'Klant sinds', 'Website'];
    const grid: Cell[][] = [
      headers,
      ['Case Bvba', 'Klant', 'horeca', 'Vlaanderen', 'Antwerpen', 'BE', null, null, null, null, '1.234,50', 'veel', '31/02/2020', 'geen site'],
      ['Verkeerd Rt Nv', 'Klant', 'Logistiek', 'Vlaanderen', 'Antwerpen', 'België', null, null, null, 'kapot@', 'twaalf', '12,5', 'gisteren', null],
      ['Combinatie Cv', 'Customer', 'KMO', 'Wallonië', 'Antwerpen', 'Belgique', null, null, null, null, null, null, '03/04/2021', null],
      ['Dubbelzinnig Bv', 'Leverancier', 'Logistiek', 'Brussel', 'Brussel', 'Belgium', 'Bakkerij Janssens', 'an.verstraete@example.com', null, null, null, null, 44000, null],
      ['Inactief Bv', 'Klant', 'Retail', 'Vlaanderen', 'Limburg', 'Nederland', 'Groep Vermeulen', 'piet.declercq@example.com', null, null, null, null, null, null],
      ['Bestaat Bv', 'Klant', 'Retail', null, null, 'Narnia', null, null, 'K-0001', null, null, null, null, null],
      [null, 'Onbekend', 'Horca', null, null, null, 'Niemandsland Nv', 'nobody@example.com', 'K-2000', 'Dubbel@example.be', null, null, null, null],
      ['Kopie Bv', 'Klant', 'Retail', null, null, null, null, null, 'K-2000', 'dubbel@example.be', null, null, null, null],
    ];
    const result = await checkSheet(toSheet('test', grid), fixtureOrg(), { sobject: 'Account', operation: 'insert', mapping: { values: { Segment__c: { Logistiek: 'Retail', Horca: 'private mapping value' } } } });
    const json = { columns: columnsJson(result.columns), ...issuesJson(result, Infinity) };
    expect(JSON.stringify(json)).not.to.include('private mapping value');
    expect(new Set(json.issues.map((i) => i.check)).size).to.be.greaterThan(12);
    expect(leaked(result, json, metadata)).to.deep.equal([]);
  });

  it('describes every column: matched, unknown with a suggestion, and lookups on an external ID', async () => {
    const grid: Cell[][] = [
      ['Naam', 'Webiste', 'Moederbedrijf', 'Opmerking', 'CreatedDate', 'Name'],
      ['A', 'a.be', 'K-0001', 'x', null, 'B'],
    ];
    const result = await checkSheet(toSheet('t', grid), fixtureOrg(), {
      sobject: 'Account',
      operation: 'insert',
      mapping: { columns: { Moederbedrijf: 'Parent.Customer_Number__c', Opmerking: null } },
    });
    expect(columnsJson(result.columns)).to.deep.equal([
      { header: 'Naam', index: 0, status: 'matched', field: { name: 'Name', label: 'Account Name' } },
      { header: 'Webiste', index: 1, status: 'unknown', suggestion: { name: 'Website', label: 'Website' } },
      { header: 'Moederbedrijf', index: 2, status: 'matched', field: { name: 'ParentId', label: 'Parent Account ID' }, matchBy: 'Parent.Customer_Number__c' },
      { header: 'Opmerking', index: 3, status: 'ignored' },
      { header: 'CreatedDate', index: 4, status: 'notWritable', field: { name: 'CreatedDate', label: 'Created Date' } },
      { header: 'Name', index: 5, status: 'duplicate', field: { name: 'Name', label: 'Account Name' }, duplicateOf: 'Naam' },
    ]);
  });

  it('lists issues with file row numbers, fixes and suggestions from the org, column problems first', async () => {
    const grid: Cell[][] = [
      ['Naam', 'Segment', 'Land', 'Webiste'],
      ['A', 'horeca', 'BE', 'x'],
      ['B', 'Horca', 'Narnia', 'y'],
    ];
    const { issues, issueCount, issuesTruncated } = issuesJson(await checkSheet(toSheet('t', grid), fixtureOrg(), { sobject: 'Account', operation: 'insert' }));
    expect(issueCount).to.equal(5);
    expect(issuesTruncated).to.equal(false);
    expect(issues).to.deep.equal([
      {
        row: 1,
        column: 'Webiste',
        check: 'column.unknown',
        severity: 'warning',
        message: 'No field matches column "Webiste", so it is ignored. Did you mean Website (Website)?',
        suggestion: 'Website',
      },
      { row: 3, column: 'Segment', field: 'Segment__c', check: 'picklist.invalid', severity: 'error', message: 'The value is not an allowed value for Segment. Did you mean "Horeca"?', suggestion: 'Horeca' },
      { row: 3, column: 'Land', field: 'BillingCountry', check: 'country.invalid', severity: 'error', message: 'The value is not a country this org knows.' },
      { row: 2, column: 'Segment', field: 'Segment__c', check: 'fix.picklist', severity: 'fixed', message: 'Changed the value to the allowed picklist value "Horeca" (case or spacing).', fix: 'Horeca' },
      { row: 2, column: 'Land', field: 'BillingCountry', check: 'fix.country', severity: 'fixed', message: 'Changed the country to Belgium (BE).', fix: 'Belgium (BE)' },
    ]);
  });

  it('caps the list and says so; a required field without a column gets its API name', async () => {
    const grid: Cell[][] = [['First Name'], ...Array.from({ length: 12 }, (_, i) => [`Voornaam${i}`])];
    const result = await checkSheet(toSheet('t', grid), fixtureOrg(), { sobject: 'Contact', operation: 'insert' });
    const { issues, issueCount, issuesTruncated } = issuesJson(result, 5);
    expect(issueCount).to.equal(12);
    expect(issuesTruncated).to.equal(true);
    expect(issues).to.have.length(5);
    expect(issues[0]).to.deep.equal({ row: 2, field: 'LastName', check: 'required.missing', severity: 'error', message: 'Last Name is required.' });
  });

  it('lists the fields a column can map to, with what a lookup can hold', async () => {
    const org = fixtureOrg();
    const describe: Describe = await org.describe('Account');
    expect(lookupTargets(describe)).to.include('Account');
    expect(lookupTargets(describe)).not.to.include('User');
    const fields = fieldsJson(describe, { Account: ['Customer_Number__c'] });
    expect(fields[0]).to.deep.equal({ name: 'Name', label: 'Account Name', type: 'string(255)', requiredOnInsert: true, createable: true, updateable: true });
    expect(fields.find((f) => f.name === 'Customer_Number__c')).to.include({ externalId: true });
    expect(fields.find((f) => f.name === 'ParentId')?.lookup).to.deep.equal({ objects: ['Account'], by: ['Salesforce ID', 'record name', 'Parent.Customer_Number__c'] });
    expect(fields.find((f) => f.name === 'OwnerId')?.lookup).to.deep.equal({ objects: ['User'], by: ['Salesforce ID', 'username', 'email'] });
    expect(fields.some((f) => f.name === 'CreatedDate')).to.equal(false);
  });
});
