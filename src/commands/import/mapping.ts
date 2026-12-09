import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';
import { parse } from 'yaml';
import { SfError } from '@salesforce/core';
import { checkSheet, type Result } from '../../core/check.js';
import { updateMappingYaml, type MappingFile } from '../../core/mapping.js';
import { connectionOrg, type OrgClient } from '../../core/org.js';
import { badPicklistValues, writeMapping } from '../../core/output.js';
import { FileError, readSheet, type Sheet } from '../../core/read.js';
import { columnsJson, fieldsJson, lookupTargets, type ColumnJson, type FieldJson } from '../../core/report.js';
import { resolveInputs, realEnv, type Env } from '../../guided/session.js';
import { commandLine, display, pickColumns, type ColumnPicks } from '../../guided/steps.js';
import { say } from '../../guided/texts.js';
import { GUIDED_HELP, guidedError, guidedOrgFlags, interactiveFlag, orgFlags, orgName, outputPath } from './check.js';

export type MappingResult = {
  mappingFile: string;
  mapped: number;
  unknown: number;
  /** Updated an existing mapping file (with --set) instead of writing a new one. */
  updated: boolean;
  sobject: string;
  columns: ColumnJson[];
  /** Every field a column can be mapped to. */
  fields: FieldJson[];
};

const setFlag = Flags.string({
  summary:
    'Set the field of a column, as "Column=Field" (Relationship.Field for a lookup on an external ID; nothing after = skips the column). Repeat for more columns. Updates an existing mapping file in place, keeping its comments and value maps.',
  multiple: true,
});

const updateFlag = Flags.boolean({
  summary: 'If the mapping file exists, update it in place (keeping comments and value maps, adding new value maps) instead of refusing. Implied by --set.',
});

export default class ImportMapping extends SfCommand<MappingResult> {
  public static readonly summary = 'Write a starter mapping file for an import file.';
  public static readonly description =
    'Matches the columns of the file to fields of the object and writes <name>.mapping.yaml: the matched columns, the unknown ones (with suggestions), a value map for picklist values that are not allowed, and a list of all fields you can map to. Edit it and pass it to "sf import check --mapping" in the next round. With --set, sets columns without opening the file; with --set or --update, an existing mapping file is updated in place instead of refused.\n\n' +
    GUIDED_HELP;

  public static readonly examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --file klanten.xlsx --sobject Account --target-org klant-uat',
    '<%= config.bin %> <%= command.id %> --file leads.csv --sobject Lead --target-org klant-uat --set "Emial=Email" --set "Opmerking intern="',
  ];

  /** As help shows them; without a terminal, run() parses the strict versions (file, object and org required). */
  public static readonly flags = { ...guidedOrgFlags, interactive: interactiveFlag, set: setFlag, update: updateFlag };

  /** Replaced in tests. */
  public static env: Env = realEnv;

  public async run(): Promise<MappingResult> {
    const env = ImportMapping.env;
    const interactive = env.canPrompt(this.jsonEnabled());
    const { flags, metadata } = await this.parse({
      flags: interactive ? ImportMapping.flags : { ...orgFlags, interactive: interactiveFlag, set: setFlag, update: updateFlag },
      baseFlags: ImportMapping.baseFlags,
      enableJsonFlag: true,
      strict: true,
    });
    if (flags.interactive && !interactive) this.warn('--interactive needs a terminal, so no questions are asked.');
    const guided = interactive && (!flags.file || !flags.sobject || !flags['target-org']);
    const ask = { prompt: env.prompt, lang: 'en' as const };
    const cwd = env.cwd();
    const given = { ...flags, org: flags['target-org'], orgFromDefault: Boolean(metadata.flags['target-org']?.setFromDefault) };
    const inputs = await resolveInputs(env, 'en', guided, given, {});
    const { file, sheet: sheetName, sobject, org } = inputs;

    const mappingFile = outputPath(file, '.mapping.yaml');
    const sets = flags.set ?? [];
    // With --set or --update, an existing file is updated in place; otherwise it is only replaced after a yes in a terminal.
    const update = (sets.length > 0 || Boolean(flags.update)) && existsSync(mappingFile);
    if (!update) await refuseExisting(env, interactive, mappingFile, cwd);
    const sheet = await readSheet(file, sheetName);
    const client = connectionOrg(org.getConnection());
    let picks: ColumnPicks = parseSets(sets, sheet);
    if (guided || (interactive && flags.interactive)) {
      const describe = await client.describe(sobject);
      const asked = await pickColumns(ask, { sheet, describe, operation: 'insert', mapping: { columns: picks }, describeRelated: (o) => client.describe(o) });
      picks = { ...picks, ...asked };
    }

    const result = await saveMapping(client, { sheet, sobject, picks, mappingFile, fileName: basename(file), update });
    const mapped = result.columns.filter((c) => c.status === 'mapped').length;
    const unknown = result.columns.filter((c) => c.status === 'unknown').length;
    this.log(`Matched ${mapped} of ${result.columns.length} columns${unknown ? `; ${unknown} unknown` : ''}.`);
    this.log(`${update ? 'Updated' : 'Wrote'} ${mappingFile}`);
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
    return {
      mappingFile,
      mapped,
      unknown,
      updated: update,
      sobject: result.describe.name,
      columns: columnsJson(result.columns),
      fields: fieldsJson(result.describe, this.jsonEnabled() ? await relatedExternalIds(client, lookupTargets(result.describe)) : {}),
    };
  }

  public async catch(error: Error & { exitCode?: number }): Promise<never> {
    return super.catch(guidedError(error, 'en'));
  }
}

/** An existing mapping file is only replaced after a yes in a terminal; otherwise it's an error. */
async function refuseExisting(env: Env, interactive: boolean, mappingFile: string, cwd: string): Promise<void> {
  if (!existsSync(mappingFile)) return;
  const replace = interactive && (await env.prompt.confirm({ message: say('replaceMapping', 'en', { file: display(mappingFile, cwd) }), default: false }));
  if (!replace) throw new SfError(`${mappingFile} already exists. Delete or rename it first, so your edits are not overwritten.`);
}

/**
 * Check the columns with the picks and write the mapping file: a new one, or the existing one updated in place. The
 * check also validates the picks: a column set to something that isn't a field is an error (exit 2), before writing.
 */
async function saveMapping(
  client: OrgClient,
  a: { sheet: Sheet; sobject: string; picks: ColumnPicks; mappingFile: string; fileName: string; update: boolean }
): Promise<Result> {
  if (!a.update) {
    const result = await checkSheet(a.sheet, client, { sobject: a.sobject, operation: 'insert', mapping: Object.keys(a.picks).length ? { columns: a.picks } : undefined });
    await writeMapping(result, a.mappingFile, a.fileName);
    return result;
  }
  const text = updateMappingYaml(await readFile(a.mappingFile, 'utf8'), a.picks);
  const result = await checkSheet(a.sheet, client, { sobject: a.sobject, operation: 'insert', mapping: parse(text) as MappingFile });
  await writeFile(a.mappingFile, updateMappingYaml(text, {}, badPicklistValues(result)));
  return result;
}

/** "Column=Field" pairs from --set; the column must be in the file. An empty field skips the column. */
export function parseSets(sets: string[], sheet: Sheet): ColumnPicks {
  const picks: ColumnPicks = {};
  for (const set of sets) {
    const at = set.lastIndexOf('=');
    if (at < 1) throw new FileError(`--set "${set}": use "Column=Field", for example --set "Emial=Email".`);
    const column = set.slice(0, at).trim();
    const field = set.slice(at + 1).trim();
    const header = sheet.headers.find((h) => h.trim() === column) ?? sheet.headers.find((h) => h.trim().toLowerCase() === column.toLowerCase());
    if (header === undefined) throw new FileError(`--set "${set}": the file has no column "${column}".`);
    picks[header] = field === '' || field === '~' ? null : field;
  }
  return picks;
}

/** External ID fields of related objects, for the lookup targets in --json. An object that can't be described is left out. */
async function relatedExternalIds(client: OrgClient, objects: string[]): Promise<Record<string, string[]>> {
  const entries = await Promise.all(
    objects.map(async (o) => {
      const d = await client.describe(o).catch(() => undefined);
      return [o, d ? d.fields.filter((f) => f.externalId).map((f) => f.name) : []] as const;
    })
  );
  return Object.fromEntries(entries);
}
