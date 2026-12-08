// Removes what seed.mjs created. Run from the repo root:
//   node demo/unseed.mjs --target-org <alias>
import { connect, fail, failures, quoted, safe, seed } from './connect.mjs';

const conn = await connect('unseed.mjs');

try {
  const numbers = seed.accounts.map((a) => a.Customer_Number__c);
  const ids = (await conn.query(`SELECT Id FROM Account WHERE Customer_Number__c IN (${quoted(numbers)})`)).records.map((r) => r.Id);
  const deleted = ids.length ? await conn.sobject('Account').destroy(ids, { allOrNone: false }) : [];
  const ok = deleted.filter((r) => r.success).length;
  console.log(`Accounts: ${ok} deleted.`);
  if (ok < ids.length) console.error(`Accounts not deleted: ${failures(deleted)}`);

  const emails = seed.users.map((u) => u.Email);
  const users = (await conn.query(`SELECT Id FROM User WHERE Email IN (${quoted(emails)}) AND IsActive = true`)).records;
  const deactivated = users.length
    ? await conn.sobject('User').update(users.map((u) => ({ Id: u.Id, IsActive: false })), { allOrNone: false })
    : [];
  console.log(`Users: ${deactivated.filter((r) => r.success).length} deactivated. Salesforce does not allow deleting users.`);
} catch (err) {
  fail(`Unseeding failed: ${safe(err.message)}`);
}
