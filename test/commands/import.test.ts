import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import { stubSfCommandUx } from '@salesforce/sf-plugins-core';
import { parse } from 'yaml';
import ImportCheck from '../../src/commands/import/check.js';
import ImportMapping from '../../src/commands/import/mapping.js';
import { MAX_ISSUES } from '../../src/core/report.js';
import { realEnv } from '../../src/guided/session.js';
import { quoteArg } from '../../src/guided/steps.js';
import { fixtureOrg } from '../helpers/fixture-org.js';
import { accept, no, pick, scripted, silent, yes } from '../helpers/scripted.js';

const DEMO = join(import.meta.dirname, '..', '..', 'demo');

describe('sf import check / mapping', () => {
  const $$ = new TestContext();
  const testOrg = new MockTestOrgData();
  let dir: string;
  let ux: ReturnType<typeof stubSfCommandUx>;
  let opened: string[];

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
    opened = [];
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
      open: async (path) => {
        opened.push(path);
      },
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
    expect(out).to.include(`klanten.clean.csv (${result.cleanRows} rows, including ${result.warnings} with warnings)`);
    expect(out).to.include('Columns not imported');
    expect(out).to.include('Geen veld komt overeen met kolom "Webiste", dus ze wordt genegeerd. Bedoel je Website (Website)?');
    expect(out).not.to.include(testOrg.instanceUrl);
    expect(out).not.to.include('without questions');
    // The next step is printed, never run.
    const csv = join(dir, 'klanten.clean.csv');
    const next = `sf data import bulk --file ${quoteArg(csv)} --sobject Account --target-org ${testOrg.username} --line-ending LF --wait 10`;
    expect(out).to.include(`After review, load the ${result.cleanRows} rows manually. Import Check never runs this command:\n  ${next}`);
    expect(result.nextCommand).to.equal(next);
  });

  it('excludes existing and repeated unique numbers from inserts, but accepts an existing number for upsert', async () => {
    const file = join(dir, 'customers.csv');
    const args = ['--file', file, '--sobject', 'Account', '--target-org', testOrg.username, '--json'];
    writeFileSync(file, 'Name,Klantnummer\nExisting,K-0001\nNew,K-1000\nRepeated,k-1000\n');
    const insert = await ImportCheck.run(args);
    expect(insert.issues.map((i) => [i.row, i.check])).to.deep.equal([[2, 'duplicate.unique'], [4, 'duplicate.key']]);
    expect(readFileSync(insert.cleanFile, 'utf8')).to.equal('Name,Customer_Number__c\nNew,K-1000\n');
    const upsert = await ImportCheck.run([...args, '--operation', 'upsert', '--match-field', 'Customer_Number__c']);
    expect(readFileSync(upsert.cleanFile, 'utf8')).to.equal('Name,Customer_Number__c\nExisting,K-0001\nNew,K-1000\n');
  });

  it('keeps inactive owners and repeated update IDs out of the CSV', async () => {
    const file = join(dir, 'owners.csv');
    const active = '0055g00000Xy7PqAAJ';
    const inactive = '0055g00000Xy7PrAAJ';
    const account = '0015g00000Ab1CdAAJ';
    writeFileSync(file, `Id,OwnerId\n${account},${active}\n0015g00000Ab1CeAAJ,${inactive}\n${account.slice(0, 15)},${active}\n`);
    const result = await ImportCheck.run(['--file', file, '--sobject', 'Account', '--target-org', testOrg.username, '--operation', 'update', '--json']);
    expect(result.issues.map((i) => [i.row, i.check])).to.deep.equal([[3, 'owner.inactive'], [4, 'duplicate.key']]);
    expect(readFileSync(result.cleanFile, 'utf8')).to.equal(`Id,OwnerId\n${account},${active}\n`);
  });

  it('--json: totals as before, plus columns, issues without cell values, and the load command', async () => {
    const result = await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--json']);
    expect(Object.keys(result)).to.include.members(['file', 'sobject', 'operation', 'rows', 'ok', 'warnings', 'errors', 'fixed', 'emptyRows', 'problems', 'checkedFile', 'cleanFile', 'cleanRows']);
    expect(result.columns.find((c) => c.header === 'Webiste')).to.deep.equal({ header: 'Webiste', index: 11, status: 'unknown', suggestion: { name: 'Website', label: 'Website' } });
    expect(result.issueCount).to.equal(result.problems.reduce((n, p) => n + p.count, 0));
    expect(result.issues).to.have.length(Math.min(result.issueCount, MAX_ISSUES));
    expect(result.issuesTruncated).to.equal(result.issueCount > MAX_ISSUES);
    expect(result.nextCommand).to.match(/^sf data import bulk --file .*klanten\.clean\.csv"? --sobject Account /);
    // Spot checks; test/core/report.test.ts checks every cell.
    const json = JSON.stringify(result);
    for (const value of ['Bakkerij Janssens', 'www.', '@example']) expect(json).not.to.include(value);
  });

  it('upsert and update: the load command matches the operation', async () => {
    const upsert = await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--operation', 'upsert', '--match-field', 'customer_number__c', '--json']);
    expect(upsert.nextCommand).to.match(/^sf data upsert bulk --file .* --sobject Account --target-org \S+ --external-id Customer_Number__c --line-ending LF --wait 10$/);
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
      [/^Open klanten\.checked\.xlsx now\?$/, yes],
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
    expect(opened).to.deep.equal([join(dir, 'klanten.checked.xlsx')]);

    // Next round: the saved mapping is offered, and no column needs a question.
    const again = scripted([
      [/Which file/, pick('klanten.xlsx')],
      [/Use the saved mapping klanten\.mapping\.yaml\?/, yes],
      [/Which org/, accept],
      [/Which object/, pick('(Account)')],
      [/What should the import do/, accept],
      [/^Open klanten\.checked\.xlsx now\?$/, no],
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
      [/^Ouvrir klanten\.checked\.xlsx maintenant \?$/, no],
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
      [/^Open klanten\.checked\.xlsx now\?$/, no],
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

  it('sf import mapping --json: the columns and every field a column can map to', async () => {
    const result = await ImportMapping.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--json']);
    expect(result.columns.find((c) => c.header === 'Naam')).to.deep.equal({ header: 'Naam', index: 1, status: 'matched', field: { name: 'Name', label: 'Account Name' } });
    expect(result.columns.find((c) => c.header === 'Webiste')?.suggestion).to.deep.equal({ name: 'Website', label: 'Website' });
    expect(result.fields.find((f) => f.name === 'Name')).to.include({ requiredOnInsert: true });
    expect(result.fields.find((f) => f.name === 'ParentId')?.lookup?.by).to.include('Parent.Customer_Number__c');
    expect(result.updated).to.equal(false);
  });

  it('sf import mapping --set: sets columns without opening the file, and updates an existing one in place', async () => {
    const file = join(dir, 'klanten.xlsx');
    const args = ['--file', file, '--sobject', 'Account', '--target-org', testOrg.username];
    await ImportMapping.run([...args, '--set', 'Webiste=Website']);
    const path = join(dir, 'klanten.mapping.yaml');
    expect((parse(readFileSync(path, 'utf8')) as { columns: Record<string, string> }).columns.Webiste).to.equal('Website');

    // A hand-written comment and value map survive the next --set.
    const edited = readFileSync(path, 'utf8')
      .replace('columns:\n', 'columns:\n  # Klant vroeg om Vestiging te negeren\n')
      .replace('values:\n  {}', 'values:\n  Industry:\n    Bakkerij: Food & Beverage  # afgesproken met klant');
    writeFileSync(path, edited);
    const result = await ImportMapping.run([...args, '--set', 'Vestiging=', '--set', 'webiste = Website']);
    expect(result.updated).to.equal(true);
    const yaml = readFileSync(path, 'utf8');
    expect(yaml).to.include('# Klant vroeg om Vestiging te negeren');
    expect(yaml).to.include('Bakkerij: Food & Beverage # afgesproken met klant');
    expect(yaml).to.include('# Fields of Account you can map a column to:');
    expect((parse(yaml) as { columns: Record<string, string | null> }).columns).to.include({ Vestiging: null, Webiste: 'Website' });
    expect(result.columns.find((c) => c.header === 'Vestiging')?.status).to.equal('ignored');

    for (const [set, error] of [
      ['Nope=Name', 'the file has no column "Nope"'],
      ['Webiste', 'use "Column=Field"'],
      ['Webiste=NotAField__c', 'not a field of Account'],
    ]) {
      try {
        await ImportMapping.run([...args, '--set', set]);
        expect.fail('should throw');
      } catch (e) {
        expect((e as Error).message).to.include(error);
        expect(process.exitCode).to.equal(2);
      }
    }
    // A failed --set leaves the file alone.
    expect(readFileSync(path, 'utf8')).to.equal(yaml);
    // --update alone re-reads the existing file: same columns, nothing lost.
    const again = await ImportMapping.run([...args, '--update', '--json']);
    expect(again.updated).to.equal(true);
    expect(again.fields.length).to.be.greaterThan(10);
    expect(readFileSync(path, 'utf8')).to.equal(yaml);
  });

  it('guided: saving picks into the mapping in use keeps its comments', async () => {
    const path = join(dir, 'klanten.mapping.yaml');
    writeFileSync(path, '# onze afspraken\ncolumns:\n  Vestiging: ~  # niet nodig\nvalues:\n  Industry:\n    Bakkerij: Food & Beverage\n');
    const prompt = scripted([
      [/column "Webiste"/, accept],
      [/^Save this mapping for next time/, yes],
      [/^Open klanten\.checked\.xlsx now\?$/, no],
    ]);
    terminal(prompt);
    await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--mapping', path, '--interactive']);
    expect(prompt.left()).to.equal(0);
    expect(readFileSync(path, 'utf8')).to.equal('# onze afspraken\ncolumns:\n  Vestiging: ~ # niet nodig\n  Webiste: Website\nvalues:\n  Industry:\n    Bakkerij: Food & Beverage\n');
  });

  it('yes/no questions follow --lang', async () => {
    const prompt = scripted([
      [/^In welk veld moet kolom "Webiste"/, accept],
      [/^Deze mapping bewaren/, no],
      [/^klanten\.checked\.xlsx nu openen\?$/, no],
    ]);
    terminal(prompt);
    await ImportCheck.run(['--file', join(dir, 'klanten.xlsx'), '--sobject', 'Account', '--target-org', testOrg.username, '--interactive', '--lang', 'nl']);
    expect(prompt.asked.filter((q) => q.kind === 'confirm').map((q) => q.lang)).to.deep.equal(['nl', 'nl']);
  });

  it('help: file, object and org are not plainly required; the summary says when they are asked', () => {
    for (const cmd of [ImportCheck, ImportMapping]) {
      for (const name of ['file', 'sobject', 'target-org'] as const) {
        expect(cmd.flags[name].required, `${cmd.name} --${name}`).not.to.equal(true);
        expect(cmd.flags[name].summary).to.match(/In a terminal/);
      }
    }
  });
});
