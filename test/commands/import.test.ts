import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import { stubSfCommandUx } from '@salesforce/sf-plugins-core';
import { parse } from 'yaml';
import ImportCheck from '../../src/commands/import/check.js';
import ImportMapping from '../../src/commands/import/mapping.js';
import { fixtureOrg } from '../helpers/fixture-org.js';

const DEMO = join(import.meta.dirname, '..', '..', 'demo');

describe('sf import check / mapping', () => {
  const $$ = new TestContext();
  const testOrg = new MockTestOrgData();
  let dir: string;
  let ux: ReturnType<typeof stubSfCommandUx>;

  beforeEach(async () => {
    await $$.stubAuths(testOrg);
    ux = stubSfCommandUx($$.SANDBOX);
    const org = fixtureOrg();
    // The command only calls describe, the UI API picklist endpoint and query; answer them from fixtures.
    $$.fakeConnectionRequest = async (request) => {
      const url = decodeURIComponent(typeof request === 'string' ? request : String((request as { url: string }).url));
      const describe = /\/sobjects\/(\w+)\/describe/.exec(url);
      if (describe) return (org.describe(describe[1]));
      const ui = /object-info\/(\w+)\/picklist-values\/(\w+)/.exec(url);
      if (ui) return { picklistFieldValues: await org.picklistValues(ui[1], ui[2]) };
      const soql = /\/query\?q=(.+)$/.exec(url);
      if (soql) return { records: await org.query(soql[1]), done: true, totalSize: 0 } as never;
      throw new Error(`Unexpected request ${url}`);
    };
    dir = mkdtempSync(join(tmpdir(), 'import-check-cmd-'));
    copyFileSync(join(DEMO, 'klanten.xlsx'), join(dir, 'klanten.xlsx'));
    process.exitCode = undefined;
  });

  afterEach(() => {
    $$.restore();
    process.exitCode = undefined;
  });

  it('checks a file, writes both outputs and exits 1 when there are errors', async () => {
    const result = await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--lang', 'nl']);
    expect(process.exitCode).to.equal(1);
    expect(result.rows).to.equal(300);
    expect(result.errors).to.be.greaterThan(0);
    expect(existsSync(join(dir, 'klanten.checked.xlsx'))).to.equal(true);
    expect(readFileSync(join(dir, 'klanten.clean.csv'), 'utf8').split('\n')[0]).to.match(/^Customer_Number__c,Name,RecordTypeId,/);
    const out = ux.log.getCalls().flatMap((c) => c.args).join('\n');
    expect(out).to.include('Top problems');
    expect(out).to.include('klanten.clean.csv');
    expect(out).not.to.include(testOrg.instanceUrl);
  });

  it('exits 2 on usage problems', async () => {
    try {
      await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--operation', 'upsert']);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('--match-field');
      expect(process.exitCode).to.equal(2);
    }
  });

  it('writes a mapping file and refuses to overwrite it', async () => {
    const result = await ImportMapping.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username]);
    const yaml = parse(readFileSync(result.mappingFile, 'utf8')) as { columns: Record<string, string | null> };
    expect(yaml.columns.Naam).to.equal('Name');
    expect(yaml.columns.Webiste).to.equal(null);
    try {
      await ImportMapping.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username]);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('already exists');
      expect(process.exitCode).to.equal(2);
    }
  });
});
