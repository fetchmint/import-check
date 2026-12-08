import { expect } from 'chai';
import type { Field } from '../../src/core/org.js';
import { closest, convert, isValidId, parseNumber, to18 } from '../../src/core/values.js';

const field = (type: string, extra: Partial<Field> = {}): Field => ({
  name: 'X__c',
  label: 'X',
  type,
  length: 0,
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

describe('values', () => {
  describe('numbers', () => {
    it('reads Belgian and API formats', () => {
      expect(parseNumber('1.250.000,50')).to.deep.equal({ canonical: '1250000.50', converted: true });
      expect(parseNumber('12,5')).to.deep.equal({ canonical: '12.5', converted: true });
      expect(parseNumber('€ 845.000')).to.deep.equal({ canonical: '845000', converted: true });
      expect(parseNumber('1,250,000.75')).to.deep.equal({ canonical: '1250000.75', converted: true });
      expect(parseNumber('12.5')).to.deep.equal({ canonical: '12.5', converted: false });
      expect(parseNumber(42)).to.deep.equal({ canonical: '42', converted: false });
      expect(parseNumber('twaalf')).to.equal(undefined);
      expect(parseNumber(0.1 + 0.2)).to.deep.equal({ canonical: '0.3', converted: false });
    });

    it('marks decimal-comma conversions as fixed', () => {
      expect(convert('1.250,50', field('currency', { precision: 18, scale: 2 }))).to.deep.equal({
        value: '1250.5',
        finding: { check: 'fix.decimal', params: { from: '1.250,50', to: '1250.5' } },
      });
      expect(convert(1250.5, field('currency', { precision: 18, scale: 2 }))).to.deep.equal({ value: '1250.5', finding: undefined });
    });

    it('checks precision, scale and integers', () => {
      expect(convert(123_456, field('currency', { precision: 5, scale: 2 })).finding?.check).to.equal('type.tooLarge');
      expect(convert('1,234', field('double', { precision: 18, scale: 2 })).finding?.check).to.equal('type.rounded');
      expect(convert('3,5', field('int', { digits: 9 })).finding?.check).to.equal('type.integer');
      expect(convert('abc', field('double', { precision: 18 })).finding?.check).to.equal('type.number');
    });

    it('reads percentages', () => {
      expect(convert('12,5%', field('percent', { precision: 5, scale: 2 })).value).to.equal('12.5');
      expect(convert('12.5%', field('percent', { precision: 5, scale: 2 })).value).to.equal('12.5');
    });
  });

  describe('dates', () => {
    const date = field('date');
    it('converts dd/mm/yyyy, dd-mm-yyyy and dd.mm.yyyy as fixes', () => {
      for (const s of ['03/04/2025', '3-4-2025', '03.04.2025']) {
        const out = convert(s, date);
        expect(out.value).to.equal('2025-04-03');
        expect(out.finding?.check).to.equal('fix.date');
      }
    });
    it('accepts ISO dates and Excel date cells silently', () => {
      expect(convert('2025-04-03', date)).to.deep.equal({ value: '2025-04-03', finding: undefined });
      expect(convert(new Date(Date.UTC(2025, 3, 3)), date)).to.deep.equal({ value: '2025-04-03', finding: undefined });
    });
    it('converts Excel serial numbers', () => {
      const out = convert(45_750, date);
      expect(out.value).to.equal('2025-04-03');
      expect(out.finding?.check).to.equal('fix.serialDate');
    });
    it('rejects impossible and unreadable dates', () => {
      expect(convert('31/02/2024', date).finding?.check).to.equal('type.dateImpossible');
      expect(convert('2024-13-01', date).finding?.check).to.equal('type.dateImpossible');
      expect(convert('29/02/2024', date).value).to.equal('2024-02-29');
      expect(convert('morgen', date).finding?.check).to.equal('type.date');
    });
    it('reads two-digit years as the most recent past century', () => {
      expect(convert('12/05/67', date).value).to.equal('1967-05-12');
      expect(convert('12/05/24', date).value).to.equal('2024-05-12');
    });
    it('reads datetimes', () => {
      expect(convert('2025-04-03T10:00:00Z', field('datetime'))).to.deep.equal({ value: '2025-04-03T10:00:00Z', finding: undefined });
      const out = convert('03/04/2025 14:30', field('datetime'));
      expect(out.value).to.equal(new Date(2025, 3, 3, 14, 30).toISOString());
      expect(convert('03/04/2025 25:00', field('datetime')).finding?.check).to.equal('type.datetime');
    });
  });

  it('reads booleans in three languages', () => {
    const b = field('boolean');
    for (const t of ['ja', 'Oui', 'yes', '1', 'x', 'TRUE', true]) expect(convert(t, b).value).to.equal('true');
    for (const f of ['nee', 'non', 'no', '0', 'false']) expect(convert(f, b).value).to.equal('false');
    expect(convert('misschien', b).finding?.check).to.equal('type.boolean');
  });

  it('checks email, url and text length', () => {
    expect(convert('jan@example.be', field('email', { length: 80 })).finding).to.equal(undefined);
    expect(convert('jan@example', field('email', { length: 80 })).finding?.check).to.equal('type.email');
    expect(convert('jan @example.be', field('email', { length: 80 })).finding?.check).to.equal('type.email');
    expect(convert('www.example.be', field('url', { length: 255 })).finding).to.equal(undefined);
    expect(convert('geen website', field('url', { length: 255 })).finding?.check).to.equal('type.url');
    expect(convert('x'.repeat(81), field('string', { length: 80 })).finding?.check).to.equal('type.tooLong');
  });

  it('validates Salesforce ID checksums', () => {
    const id = to18('001000000000001');
    expect(isValidId(id)).to.equal(true);
    expect(isValidId('001000000000001')).to.equal(true);
    expect(isValidId(id.slice(0, 15) + 'ZZZ')).to.equal(false);
    expect(to18('001Dn00000AbCdE')).to.equal('001Dn00000AbCdEIAV');
  });

  it('suggests close matches only', () => {
    expect(closest('Webiste', ['Website', 'Phone'])).to.equal('Website');
    expect(closest('Opmerkingen', ['Website', 'Phone'])).to.equal(undefined);
  });
});
