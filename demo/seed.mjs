// Seeds a Developer Edition org for the demo. Run from the repo root after deploying demo/force-app:
//   node demo/seed.mjs --target-org <alias>
import { randomBytes } from 'node:crypto';
import { connect, fail, failures, quoted, safe, seed } from './connect.mjs';

const conn = await connect('seed.mjs');
const first = async (soql) => (await conn.query(soql)).records[0];

try {
  // 1. Permission set for the running user
  const me = await first(`SELECT Id FROM User WHERE Username = ${quoted([conn.getUsername()])}`);
  const ps = await first("SELECT Id FROM PermissionSet WHERE Name = 'Import_Check_Demo'");
  if (!ps) fail('Permission set Import_Check_Demo not found. Deploy first: cd demo && sf project deploy start --target-org <alias>');
  const assigned = await first(`SELECT Id FROM PermissionSetAssignment WHERE PermissionSetId = '${ps.Id}' AND AssigneeId = '${me.Id}'`);
  if (assigned) console.log('Permission set: already assigned.');
  else {
    await conn.sobject('PermissionSetAssignment').create({ PermissionSetId: ps.Id, AssigneeId: me.Id });
    console.log('Permission set: assigned.');
  }

  // 2. Users, found by Email
  const profiles = (await conn.query("SELECT Id, Name FROM Profile WHERE Name IN ('Standard Platform User', 'Standard User')")).records;
  const profile = profiles.find((p) => p.Name === 'Standard Platform User') ?? profiles.find((p) => p.Name === 'Standard User');
  let created = 0;
  let updated = 0;
  for (const u of seed.users) {
    let user = await first(`SELECT Id, IsActive FROM User WHERE Email = ${quoted([u.Email])} ORDER BY CreatedDate LIMIT 1`);
    if (!user) {
      if (!profile) fail('No Standard Platform User or Standard User profile found.');
      const local = u.Email.split('@')[0];
      const token = randomBytes(3).toString('hex');
      const res = await conn.sobject('User').create({
        FirstName: u.FirstName,
        LastName: u.LastName,
        Email: u.Email,
        Username: `${local}.${token}@import-check-demo.example`,
        Alias: (u.FirstName[0] + u.LastName.replace(/\W/g, '')).slice(0, 8).toLowerCase(),
        CommunityNickname: `${local}.${token}`,
        ProfileId: profile.Id,
        TimeZoneSidKey: 'Europe/Brussels',
        LocaleSidKey: 'nl_BE',
        EmailEncodingKey: 'UTF-8',
        LanguageLocaleKey: 'en_US',
      });
      if (!res.success) fail(`Could not create a user: ${failures([res])}`);
      user = { Id: res.id, IsActive: true };
      created++;
    }
    if (user.IsActive !== u.active) {
      await conn.sobject('User').update({ Id: user.Id, IsActive: u.active });
      updated++;
    }
  }
  console.log(`Users: ${created} created, ${updated} (de)activated, ${seed.users.length - created} already existed.`);

  // 3. Accounts, found by Customer_Number__c
  const numbers = seed.accounts.map((a) => a.Customer_Number__c);
  const existing = new Set(
    (await conn.query(`SELECT Customer_Number__c FROM Account WHERE Customer_Number__c IN (${quoted(numbers)})`)).records.map(
      (r) => r.Customer_Number__c
    )
  );
  const rts = (await conn.query("SELECT Id, DeveloperName FROM RecordType WHERE SobjectType = 'Account' AND IsActive = true")).records;
  const rtId = Object.fromEntries(rts.map((r) => [r.DeveloperName, r.Id]));
  const toCreate = seed.accounts
    .filter((a) => !existing.has(a.Customer_Number__c))
    .map(({ RecordType, ...a }) => {
      if (!rtId[RecordType]) fail(`Record type ${RecordType} not found on Account. Deploy demo/force-app first.`);
      return { ...a, RecordTypeId: rtId[RecordType] };
    });
  const results = toCreate.length ? await conn.sobject('Account').create(toCreate, { allOrNone: false }) : [];
  const ok = results.filter((r) => r.success).length;
  console.log(`Accounts: ${ok} created, ${existing.size} already existed.`);
  if (ok < toCreate.length) fail(`Accounts failed: ${failures(results)}`);
} catch (err) {
  fail(`Seeding failed: ${safe(err.message)}`);
}
