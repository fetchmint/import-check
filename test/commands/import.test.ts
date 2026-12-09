import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import { stubSfCommandUx } from '@salesforce/sf-plugins-core';
import { parse } from 'yaml';
import ImportCheck from '../../src/commands/import/check.js';
import ImportMapping from '../../src/commands/import/mapping.js';
import { realEnv } from '../../src/guided/session.js';
import { fixtureOrg } from '../helpers/fixture-org.js';
import { accept, no, pick, scripted, silent, yes } from '../helpers/scripted.js';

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
    // As in a pipeline: no terminal, so nothing may be asked.
    ImportCheck.env = ImportMapping.env = { ...realEnv, canPrompt: () => false, prompt: silent, cwd: () => dir };
  });

  afterEach(() => {
    $$.restore();
    process.exitCode = undefined;
    ImportCheck.env = ImportMapping.env = realEnv;
  });

  const output = (): string => ux.log.getCalls().flatMap((c) => c.args).join('\n');

  /** A terminal session: the user is logged in to the test org (default) and answers from a script. */
  const terminal = (prompt: ReturnType<typeof scripted>): void => {
    ImportCheck.env = ImportMapping.env = {
      canPrompt: () => true,
      prompt,
      cwd: () => dir,
      listOrgs: async () => [{ username: testOrg.username, isDefault: true, expired: false }],
      listObjects: async () => [
        { name: 'Account', label: 'Account' },
        { name: 'Contact', label: 'Contact' },
      ],
    };
  };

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
    expect(out).to.include('Columns not imported');
    expect(out).to.include('Geen veld komt overeen met kolom "Webiste", dus ze wordt genegeerd. Bedoel je Website (Website)?');
    expect(out).not.to.include(testOrg.instanceUrl);
    expect(out).not.to.include('without questions');
  });

  it('never asks without a terminal: a missing flag is an error with exit code 2', async () => {
    try {
      await ImportCheck.run(['--sobject', 'Account', '--target-org', testOrg.username]);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('Missing required flag file');
      expect(process.exitCode).to.equal(2);
    }
  });

  it('guided: asks for the file, org, object, operation and unmatched columns, saves the mapping, prints the command line', async () => {
    const prompt = scripted([
      [/Which file/, pick('klanten.xlsx')],
      [/Which org/, accept],
      [/Which object/, pick('(Account)')],
      [/What should the import do/, accept],
      [/column "Webiste" \(for example "www\./, accept],
      [/Save this mapping for next time \(as klanten\.mapping\.yaml\)/, yes],
    ]);
    terminal(prompt);
    const result = await ImportCheck.run([]);
    expect(prompt.left()).to.equal(0);
    expect(result.rows).to.equal(300);
    expect(process.exitCode).to.equal(1);
    const yaml = readFileSync(join(dir, 'klanten.mapping.yaml'), 'utf8');
    expect((parse(yaml) as { columns: Record<string, string> }).columns).to.include({ Naam: 'Name', Webiste: 'Website' });
    expect(yaml).to.include('# Fields of Account you can map a column to:');
    const out = output();
    expect(out).to.include('Saved the mapping to klanten.mapping.yaml');
    expect(out).to.include('Wrote klanten.checked.xlsx');
    expect(out).to.include(`  sf import check --file klanten.xlsx --sobject Account --target-org ${testOrg.username} --mapping klanten.mapping.yaml`);
    expect(out).not.to.include('Did you mean Website');

    // Next round: the saved mapping is offered, and no column needs a question.
    const again = scripted([
      [/Which file/, pick('klanten.xlsx')],
      [/Use the saved mapping klanten\.mapping\.yaml\?/, yes],
      [/Which org/, accept],
      [/Which object/, pick('(Account)')],
      [/What should the import do/, accept],
    ]);
    terminal(again);
    ux.log.resetHistory();
    await ImportCheck.run([]);
    expect(again.left()).to.equal(0);
    expect(output()).to.include('--mapping klanten.mapping.yaml');
  });

  it('--interactive asks only about the columns, even with all flags given', async () => {
    const prompt = scripted([
      [/^Dans quel champ va la colonne « Webiste »/, pick('Ignorer cette colonne')],
      [/^Enregistrer ce mapping/, no],
    ]);
    terminal(prompt);
    await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--interactive', '--lang', 'fr']);
    expect(prompt.left()).to.equal(0);
    expect(existsSync(join(dir, 'klanten.mapping.yaml'))).to.equal(false);
    const out = output();
    expect(out).not.to.include('Webiste');
    expect(out).to.include('Vos choix de colonnes ne sont pas enregistrés');
    expect(out).to.include(`sf import check --file klanten.xlsx --sobject Account --target-org ${testOrg.username} --lang fr --interactive`);
  });

  it('guided: not logged in to any org says how to log in before asking anything, and exits 2', async () => {
    terminal(silent);
    ImportCheck.env = { ...ImportCheck.env, listOrgs: async () => [] };
    try {
      await ImportCheck.run([]);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('sf org login web --alias <name>');
      expect(process.exitCode).to.equal(2);
    }
  });

  it('guided: does not ask what the flags already say', async () => {
    const prompt = scripted([
      [/Which file/, pick('klanten.xlsx')],
      [/Which org/, accept],
      [/column "Webiste"/, pick('Skip')],
      [/Save this mapping/, no],
    ]);
    terminal(prompt);
    const result = await ImportCheck.run(['--sobject', 'Account', '--operation', 'upsert', '--match-field', 'Customer_Number__c']);
    expect(prompt.left()).to.equal(0);
    expect(result.operation).to.equal('upsert');
    expect(output()).to.include('--operation upsert --match-field Customer_Number__c --interactive');
  });

  it('with all flags in a terminal, asks nothing', async () => {
    terminal(silent);
    await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username]);
    expect(output()).not.to.include('without questions');
  });

  it('sf import mapping: guided, with the same column picker', async () => {
    const prompt = scripted([
      [/Which file/, pick('klanten.xlsx')],
      [/Which org/, accept],
      [/Which object/, pick('(Account)')],
      [/column "Webiste"/, accept],
    ]);
    terminal(prompt);
    const result = await ImportMapping.run([]);
    expect(prompt.left()).to.equal(0);
    expect(result.unknown).to.equal(0);
    const yaml = readFileSync(result.mappingFile, 'utf8');
    expect((parse(yaml) as { columns: Record<string, string> }).columns.Webiste).to.equal('Website');
    expect(yaml).to.match(/^# {3}Website {2,}Website {2,}url\(255\)$/m);
    expect(output()).to.include(`sf import check --file klanten.xlsx --sobject Account --target-org ${testOrg.username} --mapping klanten.mapping.yaml`);

    // Replacing an existing mapping file needs a yes; no means the same error as without a terminal.
    terminal(scripted([[/klanten\.mapping\.yaml already exists\. Replace it\?/, no]]));
    try {
      await ImportMapping.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username]);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('already exists');
      expect(process.exitCode).to.equal(2);
    }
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
    expect(readFileSync(result.mappingFile, 'utf8')).to.include('Webiste: ~  # unknown column; did you mean Website (Website)?');
    expect(readFileSync(result.mappingFile, 'utf8')).to.include('# Fields of Account you can map a column to:');
    try {
      await ImportMapping.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username]);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('already exists');
      expect(process.exitCode).to.equal(2);
    }
  });
});
