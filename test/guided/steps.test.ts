import { mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { toSheet } from '../../src/core/read.js';
import { canPrompt, filterChoices } from '../../src/guided/prompter.js';
import { askRun, rerunLines } from '../../src/guided/session.js';
import {
  commandLine,
  importFiles,
  pickColumns,
  pickFile,
  pickMatchField,
  pickObject,
  pickOrg,
  pickSheet,
  loadCommand,
  quoteArg,
} from '../../src/guided/steps.js';
import { openCommand } from '../../src/guided/open.js';
import { fixtureOrg } from '../helpers/fixture-org.js';
import { accept, pick, scripted, type, yes } from '../helpers/scripted.js';

const folder = (files: string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'import-check-guided-'));
  files.forEach((f, i) => {
    writeFileSync(join(dir, f), 'a,b\n1,2\n');
    // Later in the list = older.
    const t = new Date(Date.UTC(2026, 0, 1) - i * 60_000);
    utimesSync(join(dir, f), t, t);
  });
  return dir;
};

describe('guided mode: questions', () => {
  it('lists .xlsx and .csv files newest first, without our outputs and Excel lock files', () => {
    const dir = folder(['new.csv', 'klanten.xlsx', 'klanten.checked.xlsx', 'klanten.clean.csv', '~$klanten.xlsx', 'notes.txt', 'OLD.CSV']);
    try {
      symlinkSync(join(dir, 'gone.xlsx'), join(dir, 'broken.xlsx'));
    } catch {
      // Windows without symlink rights: the broken-link case can't be set up there.
    }
    expect(importFiles(dir).map((f) => f.slice(dir.length + 1))).to.deep.equal(['new.csv', 'klanten.xlsx', 'OLD.CSV']);
  });

  it('picks a file from the list, the newest preselected', async () => {
    const dir = folder(['new.csv', 'klanten.xlsx']);
    const prompt = scripted([[/Which file/, accept]]);
    expect(await pickFile({ prompt, lang: 'en' }, dir)).to.equal(join(dir, 'new.csv'));
    expect(prompt.asked[0].choices.map((c) => c.name)).to.deep.equal(['new.csv', 'klanten.xlsx', 'Other path…']);
  });

  it('takes a typed path (quotes from Explorer removed) and rejects missing or wrong files', async () => {
    const dir = folder(['a.csv']);
    const other = folder(['b.xlsx', 'c.txt']);
    const prompt = scripted([
      [/Which file/, pick('Other path')],
      [
        /Path to the file/,
        (q): string => {
          expect(q.validate!('nope.xlsx')).to.equal('No file at that path.');
          expect(q.validate!(join(other, 'c.txt'))).to.equal('Use an .xlsx or .csv file.');
          return type(`"${join(other, 'b.xlsx')}"`)(q) as string;
        },
      ],
    ]);
    expect(await pickFile({ prompt, lang: 'en' }, dir)).to.equal(join(other, 'b.xlsx'));
  });

  it('asks for a sheet only when there is more than one, in the language of --lang', async () => {
    expect(await pickSheet({ prompt: scripted([]), lang: 'en' }, ['Klanten'])).to.equal(undefined);
    const prompt = scripted([[/^Welk tabblad\?$/, pick('Leveranciers')]]);
    expect(await pickSheet({ prompt, lang: 'nl' }, ['Klanten', 'Leveranciers'])).to.equal('Leveranciers');
  });

  it('lists orgs with the default first and preselected', async () => {
    const prompt = scripted([[/Which org/, accept]]);
    const orgs = [
      { username: 'a@x.com', alias: 'acme-uat', isDefault: false, expired: false },
      { username: 'me@demo.com', alias: 'demo', isDefault: true, expired: false },
      { username: 'old@scratch.com', isDefault: false, expired: true },
    ];
    expect(await pickOrg({ prompt, lang: 'en' }, orgs)).to.equal('demo');
    expect(prompt.asked[0].choices.map((c) => c.name)).to.deep.equal(['demo (me@demo.com) [default]', 'acme-uat (a@x.com)', 'old@scratch.com [expired]']);
  });

  it('explains how to log in when there are no orgs, and exits 2', async () => {
    try {
      await pickOrg({ prompt: scripted([]), lang: 'en' }, []);
      expect.fail('should throw');
    } catch (e) {
      expect((e as Error).message).to.include('sf org login web --alias <name>');
      expect((e as { exitCode?: number }).exitCode).to.equal(2);
    }
  });

  it('shows objects as "Label (ApiName)" in a list you can type in', async () => {
    const prompt = scripted([[/Which object.*type to search/, pick('(Contact)')]]);
    expect(await pickObject({ prompt, lang: 'en' }, [{ name: 'Account', label: 'Account' }, { name: 'Contact', label: 'Contact' }])).to.equal('Contact');
    const choices = [{ name: 'Account (Account)', value: 1 }, { name: 'Invoice (Invoice__c)', value: 2 }, { name: 'Opportunité (Opportunity)', value: 3 }];
    expect(filterChoices(choices, 'invo').map((c) => c.value)).to.deep.equal([2]);
    expect(filterChoices(choices, 'opportunite').map((c) => c.value)).to.deep.equal([3]);
    expect(filterChoices(choices, 'acc ount').map((c) => c.value)).to.deep.equal([1]);
    expect(filterChoices(choices, '')).to.have.length(3);
  });

  it('offers Id and external IDs as match fields, the one in the file first', async () => {
    const describe = await fixtureOrg().describe('Account');
    const prompt = scripted([[/Which field identifies existing records/, accept]]);
    expect(await pickMatchField({ prompt, lang: 'en' }, describe, ['Klantnummer', 'Naam'], undefined)).to.equal('Customer_Number__c');
    expect(prompt.asked[0].choices.map((c) => c.name)).to.deep.equal(['Klantnummer (Customer_Number__c) — in the file as "Klantnummer"', 'Account ID (Id)']);
  });

  it('asks a field for each unmatched column: suggestion first, skip, lookups on an external ID', async () => {
    const org = fixtureOrg();
    const describe = await org.describe('Contact');
    const sheet = toSheet('Contacten', [
      ['Achternaam', 'Emial', 'Telefoon kantoor', 'Opmerking intern', 'Klant', 'Achternaam'],
      ['Peeters', 'an@peeters.be', '03 123 45 67', null, 'K-0001', 'x'],
      ['Janssens', null, null, 'VIP, bellen in de voormiddag en niet na 16u', 'K-0002', 'y'],
    ]);
    const prompt = scripted([
      [/^Which field should column "Emial" \(for example "an@peeters\.be"\) go into\? \(type to search\)$/, accept],
      [/column "Telefoon kantoor"/, accept],
      [/column "Opmerking intern" \(for example "VIP, bellen in de voorm…"\)/, pick('Skip')],
      [/column "Klant"/, pick('(AccountId)')],
      [/How are the values in "Klant" matched to a Account/, pick('Account.Customer_Number__c')],
    ]);
    const picks = await pickColumns({ prompt, lang: 'en' }, { sheet, describe, operation: 'insert', describeRelated: (o) => org.describe(o) });
    expect(picks).to.deep.equal({ Emial: 'Email', 'Telefoon kantoor': 'Phone', 'Opmerking intern': null, Klant: 'Account.Customer_Number__c' });
    const [emial, phone] = prompt.asked;
    expect(emial.kind).to.equal('search');
    expect(emial.choices[0].name).to.equal('Email (Email) — email(80)  ← suggested');
    expect(emial.choices[0].short).to.equal('Email (Email)');
    expect(emial.choices[1].name).to.equal('Skip this column');
    // Fields already mapped (LastName) or picked before (Email) are not offered again.
    expect(phone.choices.map((c) => c.value)).not.to.include.members(['LastName', 'Email']);
    expect(phone.choices[0].name).to.equal('Business Phone (Phone) — phone(40)  ← suggested');
    expect(prompt.left()).to.equal(0);
  });

  it('puts Skip first when there is no suggestion', async () => {
    const describe = await fixtureOrg().describe('Contact');
    const prompt = scripted([[/Opmerking/, accept]]);
    await pickColumns({ prompt, lang: 'fr' }, { sheet: toSheet('x', [['Opmerking intern'], ['a']]), describe, operation: 'insert', describeRelated: () => fixtureOrg().describe('Account') });
    expect(prompt.asked[0].message).to.equal('Dans quel champ va la colonne « Opmerking intern » (par exemple « a ») ? (tapez pour chercher)');
    expect(prompt.asked[0].choices[0].name).to.equal('Ignorer cette colonne');
  });

  it('asks the operation and match field, then the columns, and merges picks into the mapping', async () => {
    const sheet = toSheet('Klanten', [['Klantnummer', 'Naam', 'Webiste'], ['K-1', 'X', 'x.be']]);
    const prompt = scripted([
      [/What should the import do/, pick('Upsert')],
      [/Which field identifies existing records/, accept],
      [/column "Webiste"/, accept],
    ]);
    const run = await askRun({ prompt, lang: 'en' }, fixtureOrg(), 'Account', sheet, { operation: 'insert', picks: {}, mapping: { values: { Segment__c: { a: 'b' } } } }, { askOperation: true, log: () => {} });
    expect(run).to.deep.equal({
      operation: 'upsert',
      matchField: 'Customer_Number__c',
      picks: { Webiste: 'Website' },
      mapping: { columns: { Webiste: 'Website' }, values: { Segment__c: { a: 'b' } } },
    });
  });

  it('says that update matches on Id', async () => {
    const logs: string[] = [];
    const prompt = scripted([[/What should the import do/, pick('Update')]]);
    const run = await askRun({ prompt, lang: 'en' }, fixtureOrg(), 'Account', toSheet('x', [['Id', 'Naam'], ['001', 'X']]), { operation: 'insert', picks: {} }, { askOperation: true, log: (m) => logs.push(m) });
    expect([run.operation, run.matchField]).to.deep.equal(['update', 'Id']);
    expect(logs[0]).to.match(/Id column/);
  });
});

describe('guided mode: the command line at the end', () => {
  it('quotes arguments so they paste into bash and PowerShell', () => {
    expect(quoteArg('klanten.xlsx')).to.equal('klanten.xlsx');
    expect(quoteArg('C:\\Data\\klanten.xlsx')).to.equal('C:\\Data\\klanten.xlsx');
    expect(quoteArg('Klanten 2026.xlsx')).to.equal('"Klanten 2026.xlsx"');
    expect(quoteArg('a$b.csv')).to.equal("'a$b.csv'");
    expect(commandLine('import check', [['file', 'a b.csv'], ['operation', undefined], ['interactive', true], ['x', false]])).to.equal('sf import check --file "a b.csv" --interactive');
  });

  it('repeats the run: saved mapping, operation, match field and language', () => {
    const cwd = '/data';
    const inputs = { file: '/data/klanten.xlsx', sobject: 'Account', org: 'demo' };
    const saved = rerunLines('en', cwd, inputs, { operation: 'upsert', matchField: 'Customer_Number__c', picks: { a: 'b' }, save: '/data/klanten.mapping.yaml' });
    expect(saved).to.deep.equal([
      'Saved the mapping to klanten.mapping.yaml',
      'To run this check again without questions:',
      '  sf import check --file klanten.xlsx --sobject Account --target-org demo --operation upsert --match-field Customer_Number__c --mapping klanten.mapping.yaml',
    ]);
    const notSaved = rerunLines('nl', cwd, { ...inputs, file: '/elders/k.csv', sheet: 'Blad 2' }, { operation: 'insert', picks: { a: null } });
    expect(notSaved.at(-1)).to.equal('  sf import check --file /elders/k.csv --sheet "Blad 2" --sobject Account --target-org demo --lang nl --interactive');
    expect(notSaved[0]).to.match(/^Je kolomkeuzes zijn niet bewaard/);
  });
});

describe('guided mode: when to ask', () => {
  const tty = { stdin: { isTTY: true }, stdout: { isTTY: true } };
  it('asks only in a terminal, without --json, outside CI', () => {
    expect(canPrompt(false, tty, {})).to.equal(true);
    expect(canPrompt(true, tty, {})).to.equal(false);
    expect(canPrompt(false, { stdin: {}, stdout: { isTTY: true } }, {})).to.equal(false);
    expect(canPrompt(false, { stdin: { isTTY: true }, stdout: {} }, {})).to.equal(false);
    expect(canPrompt(false, tty, { CI: 'true' })).to.equal(false);
    expect(canPrompt(false, tty, { GITHUB_ACTIONS: 'true' })).to.equal(false);
    expect(canPrompt(false, tty, { CI: 'false' })).to.equal(true);
  });

  it('pastes back the answer the script gave (helper sanity check)', async () => {
    const prompt = scripted([[/x/, yes]]);
    expect(await prompt.confirm({ message: 'x' })).to.equal(true);
  });

  it('prints the bulk load command that matches the operation', () => {
    const base = { sobject: 'Account', file: 'klanten.clean.csv', org: 'klant uat' };
    expect(loadCommand({ ...base, operation: 'insert' })).to.equal(
      'sf data import bulk --file klanten.clean.csv --sobject Account --target-org "klant uat" --line-ending LF --wait 10'
    );
    expect(loadCommand({ ...base, operation: 'update', matchField: 'Id' })).to.equal(
      'sf data update bulk --file klanten.clean.csv --sobject Account --target-org "klant uat" --line-ending LF --wait 10'
    );
    expect(loadCommand({ ...base, operation: 'upsert', matchField: 'Customer_Number__c' })).to.equal(
      'sf data upsert bulk --file klanten.clean.csv --sobject Account --target-org "klant uat" --external-id Customer_Number__c --line-ending LF --wait 10'
    );
  });

  it('opens files with the default app of each OS', () => {
    expect(openCommand('/tmp/a b.xlsx', 'darwin')).to.deep.equal(['open', ['/tmp/a b.xlsx']]);
    expect(openCommand('C:\\data\\a b.xlsx', 'win32')).to.deep.equal(['explorer.exe', ['C:\\data\\a b.xlsx']]);
    expect(openCommand('/tmp/a.xlsx', 'linux')).to.deep.equal(['xdg-open', ['/tmp/a.xlsx']]);
  });
});
