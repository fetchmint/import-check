import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import ExcelJS from 'exceljs';
import { parse } from 'yaml';
import { checkSheet } from '../../src/core/check.js';
import { mapColumns, mappingYaml, suggestFields } from '../../src/core/mapping.js';
import type { Describe, Field } from '../../src/core/org.js';
import { writeChecked } from '../../src/core/output.js';
import { toSheet } from '../../src/core/read.js';
import { editDistance } from '../../src/core/values.js';
import { fixtureOrg } from '../helpers/fixture-org.js';

const field = (name: string, label: string, type = 'string', extra: Partial<Field> = {}): Field => ({
  name,
  label,
  type,
  length: 255,
  precision: 0,
  scale: 0,
  digits: 0,
  nillable: true,
  defaultedOnCreate: false,
  createable: true,
  updateable: true,
  externalId: false,
  nameField: false,
  restrictedPicklist: false,
  picklistValues: [],
  referenceTo: [],
  relationshipName: null,
  ...extra,
});

/** The Lead fields a typical Belgian lead export touches. */
const lead: Describe = {
  name: 'Lead',
  label: 'Lead',
  keyPrefix: '00Q',
  recordTypeInfos: [],
  fields: [
    field('Id', 'Lead ID', 'id', { createable: false, updateable: false }),
    field('FirstName', 'First Name'),
    field('LastName', 'Last Name', 'string', { nillable: false }),
    field('Company', 'Company', 'string', { nillable: false }),
    field('Title', 'Title'),
    field('Email', 'Email', 'email'),
    field('Phone', 'Phone', 'phone'),
    field('MobilePhone', 'Mobile Phone', 'phone'),
    field('LeadSource', 'Lead Source', 'picklist'),
    field('Status', 'Status', 'picklist', { defaultedOnCreate: true }),
    field('Industry', 'Industry', 'picklist'),
    field('Rating', 'Rating', 'picklist'),
    field('Website', 'Website', 'url'),
    field('Description', 'Description', 'textarea'),
    field('City', 'City'),
    field('Country', 'Country'),
    field('NumberOfEmployees', 'Employees', 'int'),
    field('AnnualRevenue', 'Annual Revenue', 'currency'),
    field('OwnerId', 'Owner ID', 'reference', { referenceTo: ['User'], relationshipName: 'Owner' }),
    field('CreatedDate', 'Created Date', 'datetime', { createable: false, updateable: false }),
  ],
};

const top = (header: string, d: Describe = lead): string | undefined => suggestFields(header, d, 'insert')[0]?.name;

describe('column suggestions', () => {
  it('counts a swap of two letters as one typo', () => {
    expect(editDistance('emial', 'email')).to.equal(1);
    expect(editDistance('webiste', 'website')).to.equal(1);
    expect(editDistance('abc', 'abc')).to.equal(0);
    expect(editDistance('kitten', 'sitting')).to.equal(3);
  });

  it('suggests Email for "Emial"', () => {
    expect(top('Emial')).to.equal('Email');
    expect(top('E-mial')).to.equal('Email');
  });

  it('suggests through Dutch and French words', () => {
    expect(top('Telefoon kantoor')).to.equal('Phone');
    expect(top('Lead bron')).to.equal('LeadSource');
    expect(top('Source du lead')).to.equal('LeadSource');
    expect(top('Téléphone bureau')).to.equal('Phone');
    expect(top('Jaarlijkse omzet')).to.equal('AnnualRevenue');
  });

  it('finds Business Phone on Contact from "Telefoon kantoor"', async () => {
    const contact = await fixtureOrg().describe('Contact');
    expect(top('Telefoon kantoor', contact)).to.equal('Phone');
    expect(top('Emial', contact)).to.equal('Email');
  });

  it('makes no silly suggestions', () => {
    for (const header of ['Opmerking intern', 'Kleur', 'Nr', 'xyz', 'Totaal', 'Notes', 'Interne code', 'Datum laatste contact', 'Lid']) {
      expect(suggestFields(header, lead, 'insert').map((f) => f.name), header).to.deep.equal([]);
    }
  });

  it('only suggests writable fields that no other column uses', () => {
    expect(top('Created Dat')).to.equal(undefined);
    expect(suggestFields('Emial', lead, 'insert', new Set(['Email']))).to.deep.equal([]);
  });

  it('never maps on a fuzzy match, only suggests', () => {
    const cols = mapColumns(['Emial', 'Telefoon kantoor', 'Lead bron', 'Opmerking intern', 'Email adres'], lead, 'insert', '');
    expect(cols.map((c) => [c.header, c.status, c.suggestion])).to.deep.equal([
      ['Emial', 'unknown', undefined], // Email is already mapped from "Email adres"
      ['Telefoon kantoor', 'unknown', 'Phone (Phone)'],
      ['Lead bron', 'unknown', 'Lead Source (LeadSource)'],
      ['Opmerking intern', 'unknown', undefined],
      ['Email adres', 'mapped', undefined],
    ]);
    expect(mapColumns(['Emial'], lead, 'insert', '')[0].suggestion).to.equal('Email (Email)');
  });
});

describe('mapping file field list', () => {
  it('lists every writable field with label, type and whether it is required', async () => {
    const describe = await fixtureOrg().describe('Account');
    const cols = mapColumns(['Naam', 'Webiste'], describe, 'insert', '');
    const yaml = mappingYaml('klanten.xlsx', 'Account', cols, {}, describe);
    const list = yaml.slice(yaml.indexOf('# Fields of Account'));
    expect(list).to.match(/^# {3}API name {2,}Label {2,}Required on insert {2,}Type$/m);
    expect(list).to.match(/^# {3}Name {2,}Account Name {2,}yes {2,}string\(255\)$/m);
    expect(list).to.match(/^# {3}ParentId {2,}Parent Account ID {22,}Lookup\(Account\): name, or Parent\.<external ID field>$/m);
    expect(list).to.match(/^# {3}OwnerId {2,}Owner ID {22,}Lookup\(User\): username or email$/m);
    expect(list).to.match(/^# {3}Customer_Number__c {2,}Klantnummer {22,}string\(20\)$/m);
    expect(list).not.to.match(/CreatedDate|^#\s+BillingAddress\b/m);
    // The list is all comments: the YAML itself is unchanged.
    expect(parse(yaml)).to.deep.equal({ columns: { Naam: 'Name', Webiste: null }, values: {} });
    expect(yaml).to.include('  Webiste: ~  # unknown column; did you mean Website (Website)?\n');
  });
});

describe('Fields tab', () => {
  it('lists the mapped columns first, then the other fields you can fill', async () => {
    const sheet = toSheet('Klanten', [
      ['Naam', 'Segment', 'Land'],
      ['Bakkerij Goossens', 'Horeca', 'BE'],
    ]);
    const result = await checkSheet(sheet, fixtureOrg(), { sobject: 'Account', operation: 'insert' });
    const path = join(mkdtempSync(join(tmpdir(), 'import-check-fields-')), 'k.checked.xlsx');
    await writeChecked(result, path, 'en', { file: 'k.xlsx', org: 'demo', now: new Date(2026, 11, 8) });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path);
    const rows: string[][] = [];
    wb.getWorksheet('Fields')!.eachRow({ includeEmpty: true }, (r) => rows.push((r.values as Array<string | number | null>).slice(1).map((v) => String(v ?? ''))));
    expect(rows[0]).to.deep.equal(['Column', 'Field', 'Label', 'Type', 'Required', 'Allowed values']);
    expect(rows.slice(1, 4).map((r) => [r[0], r[1]])).to.deep.equal([
      ['Naam', 'Name'],
      ['Segment', 'Segment__c'],
      ['Land', 'BillingCountry'],
    ]);
    expect(rows[5][0]).to.match(/^Other fields you can fill/);
    const others = rows.slice(6).map((r) => r[1]);
    expect(others).to.include.members(['Website', 'ParentId', 'Customer_Number__c', 'OwnerId']);
    expect(others).not.to.include.members(['Name', 'Segment__c', 'BillingCountry', 'BillingCountryCode', 'CreatedDate']);
    expect(rows.slice(6).every((r) => r[0] === '')).to.equal(true);
  });
});
