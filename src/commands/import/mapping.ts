import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { SfCommand } from '@salesforce/sf-plugins-core';
import { SfError } from '@salesforce/core';
import { checkSheet } from '../../core/check.js';
import { mappingYaml } from '../../core/mapping.js';
import { connectionOrg } from '../../core/org.js';
import { readSheet } from '../../core/read.js';
import { orgFlags, outputPath } from './check.js';

export type MappingResult = { mappingFile: string; mapped: number; unknown: number };

export default class ImportMapping extends SfCommand<MappingResult> {
  public static readonly summary = 'Write a starter mapping file for an import file.';
  public static readonly description =
    'Matches the columns of the file to fields of the object and writes <name>.mapping.yaml: the matched columns, the unknown ones (with suggestions), and a value map for picklist values that are not allowed. Edit it and pass it to "sf import check --mapping" in the next round.';

  public static readonly examples = ['<%= config.bin %> <%= command.id %> --file klanten.xlsx --sobject Account --target-org klant-uat'];

  public static readonly flags = orgFlags;

  public async run(): Promise<MappingResult> {
    const { flags } = await this.parse(ImportMapping);
    const mappingFile = outputPath(flags.file, '.mapping.yaml');
    if (existsSync(mappingFile)) throw new SfError(`${mappingFile} already exists. Delete or rename it first, so your edits are not overwritten.`);
    const sheet = await readSheet(flags.file, flags.sheet);
    const result = await checkSheet(sheet, connectionOrg(flags['target-org'].getConnection()), { sobject: flags.sobject, operation: 'insert' });

    const bad: Record<string, Array<{ value: string; suggestion?: string }>> = {};
    for (const i of result.issues) {
      if (i.check !== 'picklist.invalid' || i.col === undefined) continue;
      const field = result.columns[i.col].field!.name;
      const list = (bad[field] ??= []);
      if (!list.some((v) => v.value === i.params.value)) list.push({ value: String(i.params.value), suggestion: i.params.suggestion as string | undefined });
    }
    await writeFile(mappingFile, mappingYaml(basename(flags.file), result.describe.name, result.columns, bad));
    const mapped = result.columns.filter((c) => c.status === 'mapped').length;
    const unknown = result.columns.filter((c) => c.status === 'unknown').length;
    this.log(`Matched ${mapped} of ${result.columns.length} columns${unknown ? `; ${unknown} unknown` : ''}.`);
    this.log(`Wrote ${mappingFile}`);
    return { mappingFile, mapped, unknown };
  }

  public async catch(error: Error & { exitCode?: number }): Promise<never> {
    error.exitCode = 2;
    return super.catch(error);
  }
}
