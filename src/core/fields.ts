import type { Describe, Field } from './org.js';

export type Operation = 'insert' | 'update' | 'upsert';

/** Address and geolocation compounds can't be loaded as such; their parts (BillingStreet, ...) can. */
const COMPOUND = new Set(['address', 'location']);

export const importable = (f: Field): boolean => !COMPOUND.has(f.type);

export function isWritable(f: Field, operation: Operation): boolean {
  if (operation === 'insert') return f.createable;
  if (operation === 'update') return f.updateable;
  return f.createable || f.updateable;
}

/** Fields that must be filled on insert: not nillable and no default (checkboxes always default to false). */
export function requiredFields(describe: Describe): Field[] {
  return describe.fields.filter((f) => f.createable && !f.nillable && !f.defaultedOnCreate && f.type !== 'boolean');
}

/** Fields a column can be mapped to for this operation: required ones first, then by label. */
export function writableFields(describe: Describe, operation: Operation): Field[] {
  const required = new Set(requiredFields(describe).map((f) => f.name));
  return describe.fields
    .filter((f) => importable(f) && isWritable(f, operation))
    .sort((a, b) => Number(required.has(b.name)) - Number(required.has(a.name)) || a.label.localeCompare(b.label));
}

/** A short type description, like Salesforce Setup shows it: "string(255)", "Lookup(Account)", "currency(18,2)". */
export function typeLabel(f: Field): string {
  if (f.type === 'reference') return `Lookup(${f.referenceTo.join(', ')})`;
  if (['string', 'textarea', 'email', 'url', 'phone'].includes(f.type)) return `${f.type}(${f.length})`;
  if (['double', 'currency', 'percent'].includes(f.type)) return `${f.type}(${f.precision},${f.scale})`;
  return f.type;
}
