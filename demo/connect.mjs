// Shared by seed.mjs and unseed.mjs: connect to the org and refuse anything but a Developer Edition.
import { readFileSync } from 'node:fs';
import { Org } from '@salesforce/core';

export const seed = JSON.parse(readFileSync(new URL('seed-data.json', import.meta.url), 'utf8'));

// Never print Ids, URLs or tokens.
export const safe = (msg) =>
  String(msg)
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b\w*![\w.]+/g, '<token>')
    .replace(/\b(?=[a-zA-Z0-9]*\d)[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?\b/g, '<id>');

export function fail(msg) {
  console.error(safe(msg));
  process.exit(1);
}

export async function connect(script) {
  const i = process.argv.indexOf('--target-org');
  const alias = i > 0 ? process.argv[i + 1] : undefined;
  if (!alias) fail(`Usage: node demo/${script} --target-org <alias>`);
  const conn = (await Org.create({ aliasOrUsername: alias })).getConnection();
  const [org] = (await conn.query('SELECT OrganizationType, IsSandbox FROM Organization')).records;
  if (org.OrganizationType !== 'Developer Edition' || org.IsSandbox) {
    fail(`Refusing to run: this is a ${org.OrganizationType} org${org.IsSandbox ? ' (sandbox)' : ''}, not a Developer Edition.`);
  }
  return conn;
}

export const quoted = (values) => values.map((v) => `'${v.replace(/'/g, "\\'")}'`).join(', ');

/** Count failed results by status code. */
export function failures(results) {
  const counts = {};
  for (const r of results.filter((x) => !x.success)) {
    const code = r.errors?.[0]?.statusCode ?? r.errors?.[0]?.errorCode ?? 'UNKNOWN';
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return Object.entries(counts).map(([code, n]) => `${n} x ${code}`).join(', ');
}
