import type { Connection } from '@salesforce/core';

/** The subset of describe metadata the checks use. */
export type Field = {
  name: string;
  label: string;
  type: string;
  length: number;
  precision: number;
  scale: number;
  digits: number;
  nillable: boolean;
  defaultedOnCreate: boolean;
  createable: boolean;
  updateable: boolean;
  externalId: boolean;
  unique?: boolean;
  caseSensitive?: boolean;
  nameField: boolean;
  restrictedPicklist: boolean;
  dependentPicklist?: boolean;
  controllerName?: string | null;
  picklistValues: Array<{ value: string; label: string; active: boolean }>;
  referenceTo: string[];
  relationshipName: string | null;
};

export type RecordTypeInfo = {
  name: string;
  developerName: string;
  recordTypeId: string;
  active: boolean;
  available: boolean;
  master: boolean;
  defaultRecordTypeMapping: boolean;
};

export type Describe = {
  name: string;
  label: string;
  keyPrefix: string | null;
  fields: Field[];
  recordTypeInfos: RecordTypeInfo[];
};

/** UI API picklist values for one record type, keyed by field API name. */
export type PicklistValues = Record<
  string,
  {
    controllerValues: Record<string, number>;
    values: Array<{ value: string; label: string; validFor: number[] }>;
  }
>;

export type SfRecord = Record<string, unknown> & { Id: string };

/** Everything the tool reads from an org. All calls are read-only. */
export type OrgClient = {
  describe(sobject: string): Promise<Describe>;
  picklistValues(sobject: string, recordTypeId: string): Promise<PicklistValues>;
  query(soql: string): Promise<SfRecord[]>;
};

export const MASTER_RECORD_TYPE = '012000000000000AAA';

export function connectionOrg(conn: Connection): OrgClient {
  return {
    describe: async (sobject): Promise<Describe> => (await conn.describe(sobject)) as unknown as Describe,
    picklistValues: async (sobject, recordTypeId): Promise<PicklistValues> => {
      const res = await conn.request<{ picklistFieldValues: PicklistValues }>(
        `/services/data/v${conn.getApiVersion()}/ui-api/object-info/${sobject}/picklist-values/${recordTypeId}`
      );
      return res.picklistFieldValues;
    },
    query: async (soql): Promise<SfRecord[]> => {
      const res = await conn.query<SfRecord>(soql, { autoFetch: true, maxFetch: 100_000 });
      return res.records;
    },
  };
}
