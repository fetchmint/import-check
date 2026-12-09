import { AuthInfo, ConfigAggregator, OrgConfigProperties, type Connection } from '@salesforce/core';
import type { ObjectEntry, OrgEntry } from './steps.js';

/** The orgs the user is logged in to, from the Salesforce CLI's own auth files (nothing is sent anywhere). */
export async function listOrgs(): Promise<OrgEntry[]> {
  const config = await ConfigAggregator.create();
  const target = config.getPropertyValue<string>(OrgConfigProperties.TARGET_ORG);
  const auths = await AuthInfo.listAllAuthorizations((a) => !a.error);
  return auths.map((a) => {
    const alias = a.aliases?.[0];
    return { username: a.username, alias, isDefault: target !== undefined && (target === a.username || target === alias), expired: a.isExpired === true };
  });
}

/** Changes, shares, history and feeds are createable but never what a consultant imports. */
const NOISE = /(Share|History|Feed|ChangeEvent|__e|__mdt|__x)$/;

/** Objects the user can create or update records in, by label. */
export async function listObjects(conn: Connection): Promise<ObjectEntry[]> {
  const { sobjects } = await conn.describeGlobal();
  return sobjects
    .filter((o) => (o.createable || o.updateable) && !o.deprecatedAndHidden && !o.customSetting && !NOISE.test(o.name))
    .map((o) => ({ name: o.name, label: o.label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
