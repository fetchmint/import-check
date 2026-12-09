import { existsSync } from 'node:fs';
import { Org } from '@salesforce/core';
import type { Operation } from '../core/fields.js';
import type { MappingFile } from '../core/mapping.js';
import type { Lang } from '../core/messages.js';
import type { OrgClient } from '../core/org.js';
import { sheetNames, type Sheet } from '../core/read.js';
import { openFile } from './open.js';
import { inquirerPrompter, canPrompt, type Prompter } from './prompter.js';
import { listObjects, listOrgs } from './sf.js';
import {
  commandLine,
  display,
  isXlsx,
  noOrgsError,
  offerMapping,
  pickColumns,
  pickFile,
  pickMatchField,
  pickObject,
  pickOperation,
  pickOrg,
  pickSheet,
  type Ask,
  type ColumnPicks,
  type ObjectEntry,
  type OrgEntry,
} from './steps.js';
import { say } from './texts.js';

/** Everything guided mode touches outside the core checks; tests replace parts of it. */
export type Env = {
  canPrompt: (json: boolean) => boolean;
  prompt: Prompter;
  cwd: () => string;
  listOrgs: () => Promise<OrgEntry[]>;
  listObjects: (org: Org) => Promise<ObjectEntry[]>;
  /** Open a file with the default app (the checked workbook at the end of a guided run). */
  open: (path: string) => Promise<void>;
};

export const realEnv: Env = {
  canPrompt: (json) => canPrompt(json),
  prompt: inquirerPrompter,
  cwd: () => process.cwd(),
  listOrgs,
  listObjects: (org) => listObjects(org.getConnection()),
  open: openFile,
};

export type Given = {
  file?: string;
  sheet?: string;
  sobject?: string;
  org?: Org;
  /** True when the org came from the default target-org rather than --target-org. */
  orgFromDefault: boolean;
  mapping?: string;
};

export type Inputs = { file: string; sheet?: string; sobject: string; org: Org; mapping?: string };

/** The inputs from the flags or, in guided mode, from questions. Without guided mode the flags are complete (required). */
export async function resolveInputs(env: Env, lang: Lang, guided: boolean, given: Given, opts: { offerMapping?: (file: string) => string }): Promise<Inputs> {
  if (!guided) return { file: given.file!, sheet: given.sheet, sobject: given.sobject!, org: given.org!, mapping: given.mapping };
  return askInputs(env, lang, given, opts);
}

/** Ask for whatever the flags left out: file, sheet, saved mapping, org (default preselected), object. */
export async function askInputs(env: Env, lang: Lang, given: Given, opts: { offerMapping?: (file: string) => string }): Promise<Inputs> {
  const ask = { prompt: env.prompt, lang };
  const cwd = env.cwd();
  // Not logged in to any org: say so before asking anything else.
  const orgs = given.org && !given.orgFromDefault ? undefined : await env.listOrgs();
  if (orgs?.length === 0) throw noOrgsError(lang);
  const file = given.file ?? (await pickFile(ask, cwd));
  const sheet = given.sheet ?? (isXlsx(file) ? await pickSheet(ask, await sheetNames(file)) : undefined);
  const mapping = given.mapping ?? (opts.offerMapping ? await offerMapping(ask, opts.offerMapping(file), cwd) : undefined);
  const org = orgs ? await Org.create({ aliasOrUsername: await pickOrg(ask, orgs) }) : given.org!;
  const sobject = given.sobject ?? (await pickObject(ask, await env.listObjects(org)));
  return { file, sheet, sobject, org, mapping };
}

/** How the check runs: operation, match field, and the mapping (a saved one plus the column picks). */
export type Run = { operation: Operation; matchField?: string; mapping?: MappingFile; picks: ColumnPicks; save?: string };

/** Ask for the operation (if not given), the match field for upsert, and a field for every unmatched column. */
export async function askRun(
  ask: Ask,
  org: OrgClient,
  sobject: string,
  sheet: Sheet,
  given: Run,
  opts: { askOperation: boolean; log: (msg: string) => void }
): Promise<Run> {
  const describe = await org.describe(sobject);
  const operation = opts.askOperation ? await pickOperation(ask) : given.operation;
  let matchField = given.matchField;
  if (operation === 'update' && !matchField) {
    opts.log(say('updateOnId', ask.lang));
    matchField = 'Id';
  }
  if (operation === 'upsert' && !matchField) matchField = await pickMatchField(ask, describe, sheet.headers, given.mapping);
  const picks = await pickColumns(ask, {
    sheet,
    describe,
    operation,
    matchField,
    mapping: given.mapping,
    describeRelated: (o) => org.describe(o),
  });
  const mapping = Object.keys(picks).length ? { columns: { ...given.mapping?.columns, ...picks }, values: given.mapping?.values } : given.mapping;
  return { operation, matchField, mapping, picks };
}

/** "Save this mapping?" Returns the path to write, if yes. An existing file is replaced only after a second yes. */
export async function askSave({ prompt, lang }: Ask, mappingFile: string, used: string | undefined, cwd: string): Promise<string | undefined> {
  const file = display(mappingFile, cwd);
  if (!(await prompt.confirm({ message: say('saveMapping', lang, { file }), default: true, lang }))) return undefined;
  if (used !== mappingFile && existsSync(mappingFile) && !(await prompt.confirm({ message: say('replaceMapping', lang, { file }), default: false, lang }))) {
    return undefined;
  }
  return mappingFile;
}

/** What guided mode prints at the end: where the mapping went, and the command line that repeats the run. */
export function rerunLines(lang: Lang, cwd: string, inputs: { file: string; sheet?: string; sobject: string; org: string; mapping?: string }, run: Run): string[] {
  const picked = Object.keys(run.picks).length > 0;
  const mapping = run.save ?? inputs.mapping;
  const lines: string[] = [];
  if (run.save) lines.push(say('savedMapping', lang, { file: display(run.save, cwd) }));
  if (picked && !run.save) lines.push(say('notSaved', lang));
  lines.push(say('rerun', lang));
  const cmd = commandLine('import check', [
    ['file', display(inputs.file, cwd)],
    ['sheet', inputs.sheet],
    ['sobject', inputs.sobject],
    ['target-org', inputs.org],
    ['operation', run.operation === 'insert' ? undefined : run.operation],
    ['match-field', run.operation === 'upsert' ? run.matchField : undefined],
    ['mapping', mapping ? display(mapping, cwd) : undefined],
    ['lang', lang === 'en' ? undefined : lang],
    ['interactive', picked && !run.save],
  ]);
  lines.push(`  ${cmd}`);
  return lines;
}
