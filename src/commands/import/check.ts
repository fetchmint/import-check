import { basename, extname, join, dirname } from 'node:path';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';
import { StateAggregator, type Org } from '@salesforce/core';
import ansis from 'ansis';
import { checkSheet, type Result } from '../../core/check.js';
import { readMappingFile, type Operation } from '../../core/mapping.js';
import { title, type Lang } from '../../core/messages.js';
import { connectionOrg } from '../../core/org.js';
import { stats, writeChecked, writeClean, type Stats } from '../../core/output.js';
import { readSheet } from '../../core/read.js';

export type CheckResult = Stats & { file: string; sobject: string; operation: Operation; checkedFile: string; cleanFile: string; cleanRows: number };

export const orgFlags = {
  file: Flags.file({ char: 'f', summary: 'Excel (.xlsx) or CSV file to check.', required: true, exists: true }),
  sobject: Flags.string({ char: 's', summary: 'API name of the object to import into, for example Account.', required: true }),
  'target-org': Flags.requiredOrg(),
  sheet: Flags.string({ summary: 'Worksheet to read (default: the first one).' }),
};

/** A display name for the org that never shows IDs or URLs: the alias, else the username. */
export async function orgName(org: Org): Promise<string> {
  const username = org.getUsername() ?? '';
  return (await StateAggregator.getInstance()).aliases.resolveAlias(username) ?? username;
}

export const outputPath = (file: string, suffix: string): string => join(dirname(file), basename(file, extname(file)) + suffix);

export default class ImportCheck extends SfCommand<CheckResult> {
  public static readonly summary = 'Check an Excel or CSV file against an org before you import it.';
  public static readonly description =
    'Reads the file, matches its columns to fields, and checks every value against the org: required fields, types, picklists per record type, dependent picklists, lookups, owners and duplicates. Writes <name>.checked.xlsx (problem cells coloured, with comments) and <name>.clean.csv (rows without errors, ready to load). Read-only: nothing is written to the org. Exit code 0 means no errors, 1 means errors were found, 2 means a usage or connection problem.';

  public static readonly examples = [
    '<%= config.bin %> <%= command.id %> --file klanten.xlsx --sobject Account --target-org klant-uat',
    '<%= config.bin %> <%= command.id %> --file contacts.csv --sobject Contact --target-org uat --operation upsert --match-field Customer_Number__c --lang nl',
  ];

  public static readonly flags = {
    ...orgFlags,
    operation: Flags.option({ summary: 'How the file will be loaded.', options: ['insert', 'update', 'upsert'] as const, default: 'insert' })(),
    'match-field': Flags.string({ summary: 'Field that identifies existing records: Id for update, an external ID for upsert.' }),
    mapping: Flags.file({ summary: 'Mapping file from "sf import mapping" (columns and value maps).', exists: true }),
    lang: Flags.option({ summary: 'Language of the messages in the checked file.', options: ['en', 'nl', 'fr'] as const, default: 'en' })(),
  };

  public async run(): Promise<CheckResult> {
    const { flags } = await this.parse(ImportCheck);
    const lang: Lang = flags.lang;
    this.spinner.start(`Reading ${basename(flags.file)}`);
    const sheet = await readSheet(flags.file, flags.sheet);
    const mapping = flags.mapping ? await readMappingFile(flags.mapping) : undefined;
    this.spinner.status = `Checking ${sheet.rows.length} rows against ${flags.sobject}`;
    const result = await checkSheet(sheet, connectionOrg(flags['target-org'].getConnection()), {
      sobject: flags.sobject,
      operation: flags.operation,
      matchField: flags['match-field'],
      mapping,
      log: (msg) => this.debug(msg),
    });
    const checkedFile = outputPath(flags.file, '.checked.xlsx');
    const cleanFile = outputPath(flags.file, '.clean.csv');
    const org = await orgName(flags['target-org']);
    await writeChecked(result, checkedFile, lang, { file: basename(flags.file), org, now: new Date() });
    const cleanRows = await writeClean(result, cleanFile);
    this.spinner.stop();

    const s = stats(result);
    this.printSummary(basename(flags.file), result, s, lang, org, checkedFile, cleanFile, cleanRows);
    if (s.errors > 0) process.exitCode = 1;
    return { file: flags.file, sobject: result.describe.name, operation: flags.operation, ...s, checkedFile, cleanFile, cleanRows };
  }

  /** Usage and connection problems exit with 2; exit code 1 is reserved for "errors found in the file". */
  public async catch(error: Error & { exitCode?: number }): Promise<never> {
    error.exitCode = 2;
    return super.catch(error);
  }

  private printSummary(file: string, result: Result, s: Stats, lang: Lang, org: string, checked: string, clean: string, cleanRows: number): void {
    const num = (n: number): string => String(n).padStart(6);
    this.log(`Checked ${ansis.bold(file)} against ${ansis.bold(result.describe.name)} (${result.operation}) on ${ansis.bold(org)}`);
    this.log('');
    this.log(`  Rows      ${num(s.rows)}`);
    this.log(`  OK        ${ansis.green(num(s.ok))}`);
    this.log(`  Warnings  ${ansis.yellow(num(s.warnings))}`);
    this.log(`  Errors    ${ansis.red(num(s.errors))}`);
    this.log(`  Fixed     ${ansis.cyan(num(s.fixed))} cells`);
    if (s.emptyRows) this.log(`  Empty     ${num(s.emptyRows)} rows skipped`);
    if (s.problems.length) {
      this.log('');
      this.log(ansis.bold('Top problems'));
      const mark = { error: ansis.red('✖'), warning: ansis.yellow('!'), fixed: ansis.cyan('✔') };
      for (const p of s.problems.slice(0, 5)) this.log(`  ${mark[p.severity]} ${String(p.count).padStart(4)}  ${title(p.check, lang)}`);
    }
    this.log('');
    this.log(`Wrote ${checked}`);
    this.log(`      ${clean} (${cleanRows} rows ready to load)`);
  }
}
