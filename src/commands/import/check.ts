import { existsSync } from 'node:fs';
import { basename, extname, join, dirname } from 'node:path';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';
import { SfError, StateAggregator, type Org } from '@salesforce/core';
import ansis from 'ansis';
import { checkSheet, type Result } from '../../core/check.js';
import { readMappingFile, type Operation } from '../../core/mapping.js';
import { message, title, type Lang } from '../../core/messages.js';
import { connectionOrg } from '../../core/org.js';
import { stats, updateMapping, writeChecked, writeClean, writeMapping, type Stats } from '../../core/output.js';
import { columnsJson, issuesJson, type ColumnJson, type IssuesJson } from '../../core/report.js';
import { readSheet } from '../../core/read.js';
import { resolveInputs, askRun, askSave, realEnv, rerunLines, type Env, type Run } from '../../guided/session.js';
import { display, loadCommand } from '../../guided/steps.js';
import { say } from '../../guided/texts.js';

export type CheckResult = Stats &
  IssuesJson & {
    file: string;
    sobject: string;
    operation: Operation;
    checkedFile: string;
    cleanFile: string;
    cleanRows: number;
    columns: ColumnJson[];
    /** The command that loads the clean CSV; absent when no row is clean. The tool never runs it. */
    nextCommand?: string;
  };

/** The flags as parsed without a terminal: file, object and org are required, and a missing one is an error. */
export const orgFlags = {
  file: Flags.file({ char: 'f', summary: 'Excel (.xlsx) or CSV file to check.', required: true, exists: true }),
  sobject: Flags.string({ char: 's', summary: 'API name of the object to import into, for example Account.', required: true }),
  'target-org': Flags.requiredOrg(),
  sheet: Flags.string({ summary: 'Worksheet to read (default: the first one).' }),
};

const ASKED = ' In a terminal it is asked for when missing; otherwise it is required.';

/** In a terminal, file, object and org may be left out: guided mode asks for them. Help shows these. */
export const guidedOrgFlags = {
  ...orgFlags,
  file: Flags.file({ char: 'f', summary: orgFlags.file.summary + ASKED, exists: true }),
  sobject: Flags.string({ char: 's', summary: orgFlags.sobject.summary + ASKED }),
  'target-org': Flags.optionalOrg({
    summary:
      'Username or alias of the org. In a terminal you pick it from a list when this flag is missing; otherwise the default org (target-org config) is used, and without one this flag is required.',
  }),
};

export const interactiveFlag = Flags.boolean({
  summary: 'Ask which field each unmatched column is, even when all flags are given. Only in a terminal.',
});

export const GUIDED_HELP =
  'Run it in a terminal without --file, --sobject or --target-org and it asks for them (guided mode): pick the file, the org and the object from a list, and a field for every column that matches none. It ends with the command line that repeats the run without questions.';

/** A display name for the org that never shows IDs or URLs: the alias, else the username. */
export async function orgName(org: Org): Promise<string> {
  const username = org.getUsername() ?? '';
  return (await StateAggregator.getInstance()).aliases.resolveAlias(username) ?? username;
}

export const outputPath = (file: string, suffix: string): string => join(dirname(file), basename(file, extname(file)) + suffix);

const optionFlags = {
  operation: Flags.option({ summary: 'How the file will be loaded.', options: ['insert', 'update', 'upsert'] as const, default: 'insert' })(),
  'match-field': Flags.string({ summary: 'Field that identifies existing records: Id for update, an external ID for upsert.' }),
  mapping: Flags.file({ summary: 'Mapping file from "sf import mapping" (columns and value maps).', exists: true }),
  lang: Flags.option({ summary: 'Language of the messages in the checked file and of the questions.', options: ['en', 'nl', 'fr'] as const, default: 'en' })(),
  interactive: interactiveFlag,
};
const strictFlags = { ...orgFlags, ...optionFlags };

export default class ImportCheck extends SfCommand<CheckResult> {
  public static readonly summary = 'Check an Excel or CSV file against an org before you import it.';
  public static readonly description =
    'Reads the file, matches its columns to fields, and checks every value against the org: required fields, types, picklists per record type, dependent picklists, lookups, owners and duplicates. Writes <name>.checked.xlsx (problem cells coloured, with comments) and <name>.clean.csv (rows without errors, including warnings). Read-only: nothing is written to the org. Exit code 0 means no errors, 1 means errors were found, 2 means a usage or connection problem.\n\n' +
    GUIDED_HELP;

  public static readonly examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --file klanten.xlsx --sobject Account --target-org klant-uat',
    '<%= config.bin %> <%= command.id %> --file contacts.csv --sobject Contact --target-org uat --operation upsert --match-field Customer_Number__c --lang nl',
  ];

  /** As help shows them; without a terminal, run() parses the strict versions (file, object and org required). */
  public static readonly flags = { ...guidedOrgFlags, ...optionFlags };

  /** Replaced in tests. */
  public static env: Env = realEnv;

  private lang: Lang = 'en';

  public async run(): Promise<CheckResult> {
    const env = ImportCheck.env;
    const interactive = env.canPrompt(this.jsonEnabled());
    // Without a terminal, parse exactly as before: missing flags are errors (exit 2), nothing is asked.
    const { flags, metadata } = await this.parse({
      flags: interactive ? ImportCheck.flags : strictFlags,
      baseFlags: ImportCheck.baseFlags,
      enableJsonFlag: true,
      strict: true,
    });
    const lang: Lang = flags.lang;
    this.lang = lang;
    if (flags.interactive && !interactive) this.warn('--interactive needs a terminal, so no questions are asked.');

    const guided = interactive && (!flags.file || !flags.sobject || !flags['target-org']);
    const cwd = env.cwd();
    const given = { ...flags, org: flags['target-org'], orgFromDefault: Boolean(metadata.flags['target-org']?.setFromDefault) };
    const inputs = await resolveInputs(env, lang, guided, given, { offerMapping: (f) => outputPath(f, '.mapping.yaml') });
    const { file, sobject, org } = inputs;
    const client = connectionOrg(org.getConnection());

    this.spinner.start(`Reading ${basename(file)}`);
    const sheet = await readSheet(file, inputs.sheet);
    const base = inputs.mapping ? await readMappingFile(inputs.mapping) : undefined;

    const checking = `Checking ${sheet.rows.length} rows against ${sobject}`;
    let run: Run = { operation: flags.operation, matchField: flags['match-field'], mapping: base, picks: {} };
    const picker = guided || (interactive && flags.interactive);
    if (picker) {
      this.spinner.stop();
      run = await askRun({ prompt: env.prompt, lang }, client, sobject, sheet, run, {
        askOperation: guided && Boolean(metadata.flags.operation?.setFromDefault),
        log: (msg) => this.log(msg),
      });
      if (Object.keys(run.picks).length) run.save = await askSave({ prompt: env.prompt, lang }, outputPath(file, '.mapping.yaml'), inputs.mapping, cwd);
      this.spinner.start(checking);
    } else {
      this.spinner.status = checking;
    }
    const { operation, matchField, mapping } = run;

    const result = await checkSheet(sheet, client, { sobject, operation, matchField, mapping, log: (msg) => this.debug(msg) });
    const checkedFile = outputPath(file, '.checked.xlsx');
    const cleanFile = outputPath(file, '.clean.csv');
    const name = await orgName(org);
    await writeChecked(result, checkedFile, lang, { file: basename(file), org: name, now: new Date() });
    const cleanRows = await writeClean(result, cleanFile);
    if (run.save) await saveMapping(result, run, inputs.mapping, basename(file));
    this.spinner.stop();

    const s = stats(result);
    // Guided mode resolved the file to a full path; show paths the way the user sees the folder.
    const shown = (path: string): string => (guided ? display(path, cwd) : path);
    this.printSummary(basename(file), result, s, lang, name, shown(checkedFile), shown(cleanFile), cleanRows);
    const nextCommand = this.printNext(result, shown(cleanFile), name, cleanRows);
    if (picker) {
      this.log('');
      for (const line of rerunLines(lang, cwd, { ...inputs, sobject: result.describe.name, org: name }, run)) this.log(line);
      await this.offerOpen(env, lang, checkedFile, display(checkedFile, cwd));
    }
    if (s.errors > 0) process.exitCode = 1;
    return {
      file,
      sobject: result.describe.name,
      operation,
      ...s,
      checkedFile,
      cleanFile,
      cleanRows,
      columns: columnsJson(result.columns),
      ...issuesJson(result),
      ...(nextCommand ? { nextCommand } : {}),
    };
  }

  /** Usage and connection problems exit with 2; exit code 1 is reserved for "errors found in the file". */
  public async catch(error: Error & { exitCode?: number }): Promise<never> {
    return super.catch(guidedError(error, this.lang));
  }

  /** End of a run with questions: offer to open the checked workbook with the default app. */
  private async offerOpen(env: Env, lang: Lang, path: string, shown: string): Promise<void> {
    this.log('');
    if (!(await env.prompt.confirm({ message: say('openChecked', lang, { file: shown }), default: true, lang }))) return;
    await env.open(path).catch(() => this.warn(say('cantOpen', lang, { file: shown })));
  }

  /** The command that loads the clean CSV, printed (never run); undefined when no row is clean. */
  private printNext(result: Result, cleanFile: string, org: string, cleanRows: number): string | undefined {
    if (!cleanRows) return undefined;
    const command = loadCommand({ operation: result.operation, sobject: result.describe.name, file: cleanFile, org, matchField: result.matchField });
    this.log('');
    this.log(`After review, load the ${cleanRows} rows manually. Import Check never runs this command:`);
    this.log(`  ${command}`);
    return command;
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
    const columns = result.issues.filter((i) => i.row === undefined && i.col !== undefined);
    if (columns.length) {
      this.log('');
      this.log(ansis.bold('Columns not imported'));
      for (const i of columns.slice(0, 10)) this.log(`  ${ansis.yellow('●')} ${message(i.check, lang, i.params)}`);
      if (columns.length > 10) this.log(`  … ${columns.length - 10} more`);
    }
    if (s.problems.length) {
      this.log('');
      this.log(ansis.bold('Top problems'));
      const mark = { error: ansis.red('●'), warning: ansis.yellow('●'), fixed: ansis.cyan('●') };
      for (const p of s.problems.slice(0, 5)) this.log(`  ${mark[p.severity]} ${String(p.count).padStart(4)}  ${title(p.check, lang)}`);
    }
    this.log('');
    this.log(`Wrote ${checked}`);
    this.log(`      ${clean} (${cleanRows} rows, including ${s.warnings} with warnings)`);
  }
}

/** Save the column picks: in place (keeping comments) when it is the mapping file in use, else as a new file. */
async function saveMapping(result: Result, run: Run, used: string | undefined, fileName: string): Promise<void> {
  if (run.save === used && existsSync(run.save!)) await updateMapping(result, run.save!, run.picks);
  else await writeMapping(result, run.save!, fileName, run.mapping?.values);
}

/** Exit code 2 for every failure; Ctrl+C during a question just says "Cancelled." */
export function guidedError(error: Error & { exitCode?: number }, lang: Lang): Error & { exitCode?: number } {
  const e: Error & { exitCode?: number } = error.name === 'ExitPromptError' ? new SfError(say('cancelled', lang), 'Cancelled') : error;
  e.exitCode = 2;
  return e;
}
