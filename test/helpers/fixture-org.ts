import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Describe, OrgClient, PicklistValues, SfRecord } from '../../src/core/org.js';
import { to18 } from '../../src/core/values.js';

export const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'org');
export const DEMO = join(import.meta.dirname, '..', '..', 'demo');

const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/**
 * An OrgClient backed by recorded describe and UI API JSON, with a tiny evaluator for the only
 * SOQL shape the tool sends: SELECT fields FROM Object WHERE Field IN (...) [OR Field IN (...)].
 */
export function fixtureOrg(records: Record<string, SfRecord[]> = json(join(FIXTURES, 'records.json'))): OrgClient & { queries: string[] } {
  const queries: string[] = [];
  return {
    queries,
    describe: async (sobject) => json<Describe>(join(FIXTURES, 'describe', `${sobject}.json`)),
    picklistValues: async (sobject, rt) => json<Record<string, PicklistValues[string]>>(join(FIXTURES, 'picklists', sobject, `${rt}.json`)),
    query: async (soql) => {
      queries.push(soql);
      const m = /^SELECT (.+?) FROM (\w+) WHERE (.+)$/.exec(soql);
      if (!m) throw new Error(`Unsupported SOQL in fixture org: ${soql}`);
      const fields = m[1].split(', ');
      const conditions = m[3].split(/ OR (?=\w+ IN \()/).map((c) => {
        const [, field, list] = /^(\w+) IN \((.*)\)$/.exec(c)!;
        const values = [...list.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((v) => v[1].replace(/\\(.)/g, '$1'));
        return { field, values: new Set(values.map((v) => (field === 'Id' ? v.slice(0, 15) : v.toLowerCase()))) };
      });
      const matches = (records[m[2]] ?? []).filter((r) =>
        conditions.some(({ field, values }) => {
          const v = typeof r[field] === 'string' ? r[field] : '';
          return values.has(field === 'Id' ? v.slice(0, 15) : v.toLowerCase());
        })
      );
      return matches.map((r) => Object.fromEntries(fields.map((f) => [f, r[f]])) as SfRecord);
    },
  };
}

type Seed = {
  users: Array<{ FirstName: string; LastName: string; Email: string; active: boolean }>;
  accounts: Array<Record<string, string> & { RecordType: string }>;
};

/** The org as demo/seed.mjs leaves it, with made-up IDs. */
export function seededRecords(): Record<string, SfRecord[]> {
  const seed = JSON.parse(readFileSync(join(DEMO, 'seed-data.json'), 'utf8')) as Seed;
  const id = (prefix: string, n: number): string => to18(`${prefix}000000${String(n).padStart(6, '0')}`);
  return {
    Account: seed.accounts.map((a, n) => ({ ...a, Id: id('001', n + 1) })),
    User: seed.users.map((u, n) => ({ Id: id('005', n + 1), Username: `${u.Email}.demo`, Email: u.Email, Name: `${u.FirstName} ${u.LastName}`, IsActive: u.active })),
  };
}
