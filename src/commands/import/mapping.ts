import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { SfCommand } from '@salesforce/sf-plugins-core';
import { SfError } from '@salesforce/core';
import { checkSheet } from '../../core/check.js';
import { connectionOrg } from '../../core/org.js';
import { writeMapping } from '../../core/output.js';
import { readSheet } from '../../core/read.js';
import { resolveInputs, realEnv, type Env } from '../../guided/session.js';
import { commandLine, display, pickColumns, type ColumnPicks } from '../../guided/steps.js';
import { say } from '../../guided/texts.js';
import { GUIDED_HELP, guidedError, guidedOrgFlags, interactiveFlag, orgFlags, orgName, outputPath } from './check.js';

export type MappingResult = { mappingFile: string; mapped: number; unknown: number };

export default class ImportMapping extends SfCommand<MappingResult> {
  public static readonly summary = 'Write a starter mapping file for an import file.';
  public static readonly description =
    'Matches the columns of the file to fields of the object and writes <name>.mapping.yaml: the matched columns, the unknown ones (with suggestions), a value map for picklist values that are not allowed, and a list of all fields you can map to. Edit it and pass it to "sf import check --mapping" in the next round.\n\n' +
    GUIDED_HELP;

  public static readonly examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --file klanten.xlsx --sobject Account --target-org klant-uat',
  ];

  public static readonly flags = { ...orgFlags, interactive: interactiveFlag };

  /** Replaced in tests. */
  public static env: Env = realEnv;

  public async run(): Promise<MappingResult> {
    const env = ImportMapping.env;
    const interactive = env.canPrompt(this.jsonEnabled());
    const { flags, metadata } = interactive
      ? await this.parse({ flags: { ...ImportMapping.flags, ...guidedOrgFlags }, baseFlags: ImportMapping.baseFlags, enableJsonFlag: true, strict: true })
      : await this.parse(ImportMapping);
    if (flags.interactive && !interactive) this.warn('--interactive needs a terminal, so no questions are asked.');
    const guided = interactive && (!flags.file || !flags.sobject || !flags['target-org']);
    const ask = { prompt: env.prompt, lang: 'en' as const };
    const cwd = env.cwd();
    const given = { ...flags, org: flags['target-org'], orgFromDefault: Boolean(metadata.flags['target-org']?.setFromDefault) };
    const inputs = await resolveInputs(env, 'en', guided, given, {});
    const { file, sheet: sheetName, sobject, org } = inputs;

    const mappingFile = outputPath(file, '.mapping.yaml');
    if (existsSync(mappingFile)) {
      const replace = interactive && (await env.prompt.confirm({ message: say('replaceMapping', 'en', { file: display(mappingFile, cwd) }), default: false }));
      if (!replace) throw new SfError(`${mappingFile} already exists. Delete or rename it first, so your edits are not overwritten.`);
    }
    const sheet = await readSheet(file, sheetName);
    const client = connectionOrg(org.getConnection());
    let picks: ColumnPicks = {};
    if (guided || (interactive && flags.interactive)) {
      const describe = await client.describe(sobject);
      picks = await pickColumns(ask, { sheet, describe, operation: 'insert', describeRelated: (o) => client.describe(o) });
    }
    const mapping = Object.keys(picks).length ? { columns: picks } : undefined;
    const result = await checkSheet(sheet, client, { sobject, operation: 'insert', mapping });
    await writeMapping(result, mappingFile, basename(file));

    const mapped = result.columns.filter((c) => c.status === 'mapped').length;
    const unknown = result.columns.filter((c) => c.status === 'unknown').length;
    this.log(`Matched ${mapped} of ${result.columns.length} columns${unknown ? `; ${unknown} unknown` : ''}.`);
    this.log(`Wrote ${mappingFile}`);
    if (guided || Object.keys(picks).length) {
      this.log('');
      this.log('Check the file with this mapping:');
      this.log(
        '  ' +
          commandLine('import check', [
            ['file', display(file, cwd)],
            ['sheet', sheetName],
            ['sobject', result.describe.name],
            ['target-org', await orgName(org)],
            ['mapping', display(mappingFile, cwd)],
          ])
      );
    }
    return { mappingFile, mapped, unknown };
  }

  public async catch(error: Error & { exitCode?: number }): Promise<never> {
    return super.catch(guidedError(error, 'en'));
  }
}
