import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Describe, OrgClient, PicklistValues, SfRecord } from '../../src/core/org.js';

export const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'org');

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
      const m = /^SELECT .+? FROM (\w+) WHERE (.+)$/.exec(soql);
      if (!m) throw new Error(`Unsupported SOQL in fixture org: ${soql}`);
      const conditions = m[2].split(/ OR (?=\w+ IN \()/).map((c) => {
        const [, field, list] = /^(\w+) IN \((.*)\)$/.exec(c)!;
        const values = [...list.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((v) => v[1].replace(/\\(.)/g, '$1'));
        return { field, values: new Set(values.map((v) => (field === 'Id' ? v.slice(0, 15) : v.toLowerCase()))) };
      });
      return (records[m[1]] ?? []).filter((r) =>
        conditions.some(({ field, values }) => {
          const v = typeof r[field] === 'string' ? r[field] : '';
          return values.has(field === 'Id' ? v.slice(0, 15) : v.toLowerCase());
        })
      );
    },
  };
}
