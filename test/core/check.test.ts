import { expect } from 'chai';
import { checkSheet, type Result } from '../../src/core/check.js';
import type { MappingFile } from '../../src/core/mapping.js';
import { toSheet, type Cell } from '../../src/core/read.js';
import { to18 } from '../../src/core/values.js';
import { fixtureOrg } from '../helpers/fixture-org.js';

/** Issues as "row:header:check" (row = spreadsheet line, 1 = header), easy to compare. */
const found = (res: Result): string[] =>
  res.issues.map((i) => `${i.row === undefined ? 1 : res.sheet.rows[i.row].line}:${i.col === undefined ? '-' : res.sheet.headers[i.col]}:${i.check}`).sort();

const run = (grid: Cell[][], sobject: string, extra: Partial<Parameters<typeof checkSheet>[2]> = {}) => {
  const org = fixtureOrg();
  return { org, promise: checkSheet(toSheet('test', grid), org, { sobject, operation: 'insert', ...extra }) };
};

const ACCOUNT_HEADERS = ['Naam', 'Recordtype', 'Segment', 'Regio', 'Provincie', 'Land', 'Moederbedrijf', 'Eigenaar', 'Klantnummer', 'Algemeen e-mailadres'];
const okRow = (name: string, email: string): Cell[] => [name, 'Klant', 'Horeca', 'Vlaanderen', 'Antwerpen', 'Belgium', null, null, null, email];

describe('checkSheet', () => {
  it('maps Dutch headers by label and synonym, and flags unknown and read-only columns', async () => {
    const res = await run([[...ACCOUNT_HEADERS, 'Webiste', 'CreatedDate'], [...okRow('Nieuw', 'a@example.be'), 'x.be', null]], 'Account').promise;
    expect(res.columns.map((c) => c.field?.name ?? c.status)).to.deep.equal([
      'Name', 'RecordTypeId', 'Segment__c', 'Region__c', 'Province__c', 'BillingCountry', 'ParentId', 'OwnerId', 'Customer_Number__c', 'General_Email__c', 'unknown', 'CreatedDate',
    ]);
    expect(found(res)).to.deep.equal(['1:CreatedDate:column.notWritable', '1:Webiste:column.unknown']);
    expect(res.issues.find((i) => i.check === 'column.unknown')?.params.suggestion).to.equal('Website (Website)');
    expect(res.rowStatus).to.deep.equal(['ok']);
  });

  it('finds every Account problem, with one query per lookup field', async () => {
    const { org, promise } = run(
      [
        ACCOUNT_HEADERS,
        okRow('Goed', 'a@example.be'),
        ['Case', 'Klant', 'horeca', 'Vlaanderen', 'Antwerpen', 'BE', null, null, null, null],
        ['Verkeerd RT', 'Klant', 'Logistiek', 'Vlaanderen', 'Antwerpen', 'België', null, null, null, null],
        ['Combinatie', 'Customer', 'KMO', 'Wallonië', 'Antwerpen', 'Belgique', null, null, null, null],
        ['Dubbelzinnig', 'Leverancier', 'Logistiek', 'Brussel', 'Brussel', 'Belgium', 'Bakkerij Janssens', 'an.verstraete@example.com', null, null],
        ['Inactief', 'Klant', 'Retail', 'Vlaanderen', 'Limburg', 'Nederland', 'Groep Vermeulen', 'piet.declercq@example.com', null, null],
        ['Bestaat', 'Klant', 'Retail', null, null, 'Narnia', null, null, 'K-0001', null],
        [null, 'Onbekend', 'Horca', null, null, null, 'Niemand', 'nobody@example.com', 'K-2000', 'A@example.be'],
      ],
      'Account'
    );
    const res = await promise;
    expect(found(res)).to.deep.equal([
      '3:Land:fix.country',
      '3:Segment:fix.picklist',
      '4:Land:fix.country',
      '4:Segment:picklist.recordType',
      '5:Land:fix.country',
      '5:Provincie:picklist.dependent',
      '6:Moederbedrijf:lookup.ambiguous',
      '7:Eigenaar:owner.inactive',
      '7:Land:fix.country',
      '8:Klantnummer:duplicate.unique',
      '8:Land:country.invalid',
      '9:Algemeen e-mailadres:duplicate.file',
      '9:Eigenaar:lookup.notFound',
      '9:Moederbedrijf:lookup.notFound',
      '9:Naam:required.missing',
      '9:Recordtype:recordType.unknown',
      '9:Segment:picklist.invalid',
    ]);
    expect(res.rowStatus).to.deep.equal(['ok', 'ok', 'error', 'error', 'error', 'error', 'error', 'error']);
    expect(org.queries).to.have.length(3);
    const ambiguous = res.issues.find((i) => i.check === 'lookup.ambiguous')!;
    expect(ambiguous.params.count).to.equal(3);
    expect(ambiguous.params.candidates).to.include('Bakkerij Janssens, Hasselt (0015g00000Ab1CgAAJ)');
    expect(res.issues.find((i) => i.check === 'picklist.invalid')?.params.suggestion).to.equal('Horeca');
    // Fixed values and resolved IDs are what gets loaded.
    expect(res.values[1].slice(0, 6)).to.deep.equal(['Case', '0125g000000Kq1AAAS', 'Horeca', 'Vlaanderen', 'Antwerpen', 'BE']);
    expect(res.values[5][6]).to.equal('0015g00000Ab1CdAAJ');
  });

  it('resolves lookups by ID and checks checksums and key prefixes', async () => {
    const account = '0015g00000Ab1CdAAJ';
    const user = '0055g00000Xy7PqAAJ';
    const res = await run(
      [
        ['Last Name', 'Account', 'Email'],
        ['Peeters', account, 'jan@example.be'],
        ['Janssens', account.slice(0, 15), 'jan@example'],
        ['Maes', account.slice(0, 15) + 'XXX', null],
        ['Claes', user, null],
        ['Wouters', to18('001000000000999'), null],
      ],
      'Contact'
    ).promise;
    expect(found(res)).to.deep.equal(['3:Email:type.email', '4:Account:lookup.badId', '5:Account:lookup.wrongObject', '6:Account:lookup.notFound']);
    expect(res.values[1][1]).to.equal(account);
    expect(res.values[1][1]).to.equal(res.values[0][1]);
  });

  it('reports a required field without a column on every row', async () => {
    const res = await run([['First Name'], ['Jan'], ['An']], 'Contact').promise;
    expect(found(res)).to.deep.equal(['2:-:required.missing', '3:-:required.missing']);
  });

  it('upserts on an external ID: lookups by external ID, multi-select, booleans, percentages', async () => {
    const res = await run(
      [
        ['Invoice Number', 'Account__r.Customer_Number__c', 'Channels', 'Paid', 'Discount', 'Amount', 'Invoice Date', 'Status'],
        ['F-1', 'K-0001', 'email; Post', 'ja', '12,5%', '1.250,50', '03/04/2025', 'Draft'],
        ['F-2', 'K-9999', 'Fax', 'misschien', '1000%', 'veel', '31/02/2025', 'Open'],
        ['F-1', null, 'Portal', 'nee', null, null, null, null],
      ],
      'Invoice__c',
      { operation: 'upsert', matchField: 'Invoice_Number__c' }
    ).promise;
    expect(found(res)).to.deep.equal([
      '2:Amount:fix.decimal',
      '2:Channels:fix.multiselect',
      '2:Discount:fix.decimal',
      '2:Invoice Date:fix.date',
      '3:Account__r.Customer_Number__c:lookup.notFound',
      '3:Amount:type.number',
      '3:Channels:picklist.invalid',
      '3:Discount:type.tooLarge',
      '3:Invoice Date:type.dateImpossible',
      '3:Paid:type.boolean',
      '3:Status:picklist.invalid',
      '4:Invoice Number:duplicate.key',
      '4:Account__r.Customer_Number__c:required.missing',
    ].sort());
    expect(res.values[0]).to.deep.equal(['F-1', '0015g00000Ab1CdAAJ', 'Email;Post', 'true', '12.5', '1250.5', '2025-04-03', 'Draft']);
  });

  it('update needs existing IDs', async () => {
    const res = await run([['Id', 'Name'], ['0015g00000Ab1CdAAJ', 'Groep Vermeulen BV'], [to18('001000000000777'), 'Weg'], [null, 'Leeg']], 'Account', { operation: 'update' }).promise;
    expect(found(res)).to.deep.equal(['3:Id:update.notFound', '4:Id:required.missing']);
  });

  it('rejects impossible option combinations as usage errors', async () => {
    for (const opts of [{ operation: 'upsert' as const }, { operation: 'upsert' as const, matchField: 'Name' }, { operation: 'update' as const, matchField: 'Name' }]) {
      try {
        await run([['Name'], ['x']], 'Account', opts).promise;
        expect.fail('should throw');
      } catch (e) {
        expect((e as Error).message).to.match(/match|external ID|Update/);
      }
    }
  });

  it('handles the cases a fresh-eyes review caught', async () => {
    const res = await run(
      [
        ['Name', 'Owner.Email', 'Parent.customer_number__c', 'Land'],
        ['A', 'piet.declercq@example.com', 'K-0001', 'Belgium'],
      ],
      'Account'
    ).promise;
    expect(found(res)).to.deep.equal(['2:Owner.Email:owner.inactive']);
    expect(res.values[0].slice(2)).to.deep.equal(['0015g00000Ab1CdAAJ', 'BE']);
  });

  it('applies the mapping file: columns, ignored columns and value maps first', async () => {
    const mapping: MappingFile = {
      columns: { Bedrijf: 'Name', Notities: null, Klantnr: 'Parent.Customer_Number__c' },
      values: { Segment__c: { 'Horeca/Café': 'Horeca' } },
    };
    const res = await run([['Bedrijf', 'Notities', 'Segment', 'Klantnr'], ['Nieuw', 'vrij', 'horeca/café', 'K-0002']], 'Account', { mapping }).promise;
    expect(found(res)).to.deep.equal(['2:Segment:fix.valueMap']);
    expect(res.values[0]).to.deep.equal(['Nieuw', null, 'Horeca', '0015g00000Ab1CeAAJ']);
  });
});
