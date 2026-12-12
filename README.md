# Fetchmint Import Check

A Salesforce CLI plugin that checks Excel and CSV files before import. The client gets a workbook that explains what to fix. The consultant gets a separate CSV to review. **The check never writes to Salesforce.**

Bakkerijgroep De Smet, a fictional Belgian bakery group, wants to move 300 accounts and 500 contacts into Salesforce. Its finance team knows the customers by name. How can they check that each shop ends up under the right parent company?

![Row 23 has three possible parent accounts. The workbook lists their cities and IDs. After the client confirms Hasselt, the next CSV includes the tearoom.](media/demo.gif)

[Watch the 26-second walkthrough](media/demo.mp4) · [Read the cell comment](media/checked.png) · [Run it offline](#run-it-offline) · [Install the plugin](#use-the-salesforce-cli)

## Which bakery owns the tearoom?

Row 23 of [klanten.xlsx](demo/klanten.xlsx) lists **Bakkerij Janssens** as the parent of **Tearoom Lemmens**. Three accounts have that name. Picking the first would put the shop under Gent, even if its sales belong to Hasselt.

1. **Check the export.** The first run leaves 17 rows with errors out of the CSV. Five customer numbers are already in use and must be unique. The tearoom has an ambiguous parent.
2. **Ask the client.** Cell `S23` of the checked workbook lists the three matches in Gent, Hasselt and Brugge. The client can identify the right branch without looking up Salesforce IDs.
3. **Check again.** Suppose the client confirms Hasselt. Replace the name in the source with that account’s ID. The CSV grows from **283 to 284 rows**, now including customer `K-1022` with the correct `ParentId`.

The walkthrough shows selected columns, cell comments and terminal output from the offline demo. The records and IDs are fictional. The CSV still includes three rows with duplicate email warnings. The consultant reviews those and the skipped column `Webiste` before deciding what to load.

## How the check works

![The CLI reads a local file, asks Salesforce for field rules and matching records, then writes a checked workbook and CSV locally.](media/architecture.svg)

The TypeScript plugin uses the Salesforce CLI’s authenticated connection. The [org adapter](src/core/org.ts) exposes three read operations. The [offline adapter](test/helpers/fixture-org.ts) answers the same calls from local data.

| Decision | How it affects the import |
| --- | --- |
| Keep the source values visible | The [workbook](src/core/output.ts) shows the original `96.500,00` in row 2. A blue cell note explains why the CSV contains `96500`. Red cells need correction, amber cells need review. |
| Ask before guessing | The [column matcher](src/core/mapping.ts) recognises `Naam` as `Name`. It suggests `Website` for `Webiste` and leaves it out until someone approves a mapping. Save that choice in YAML for the next export. |
| Look up records in batches | The [resolver](src/core/lookups.ts) groups distinct keys by field and match method, then queries up to 200 values at a time. Repeated names share the same query results. |
| Separate checking from loading | The [checker](src/core/check.ts) applies insert, update or upsert rules. The CLI prints a matching bulk command when the CSV has rows. A person decides whether to run it. |

## Run it offline

From a clone, use Node.js 22 or 24 and npm. No Salesforce CLI, credentials or org are needed for this path.

```sh
npm ci
npm run demo
```

Open `tmp/demo/klanten.checked.xlsx` and inspect the comment on **Data → S23**. The **Summary** tab counts rows and fixes. **Fields** lists mapped fields first, then other writable fields. Compare `tmp/demo/klanten.clean.csv` with `tmp/demo/rechecked/klanten.clean.csv` and look for `K-1022`.

The [demo script](demo/offline.mjs) changes only an in-memory copy for the second run. It also checks [contacten.xlsx](demo/contacten.xlsx), where 5 of 500 rows have errors. Each run replaces the demo reports.

## Use the Salesforce CLI

For the version shown here, run `sf plugins link .` after `npm ci` in the clone. For the [latest packaged release](https://github.com/fetchmint/import-check/releases/latest), use the install command below. **Version 0.1.1 predates the stricter checks for unique external IDs and inactive owners supplied by ID.** Its CSV can include those rows.

```sh
sf plugins install https://github.com/fetchmint/import-check/releases/latest/download/import-check.tgz
```

With the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli) connected to your org, run `sf import check` in the folder containing the export. Follow the prompts or supply the details yourself. Here `klant-uat` is the org alias and `nl` requests a Dutch workbook.

```sh
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat --lang nl
```

The command replaces `klanten.checked.xlsx` and `klanten.clean.csv` next to the input. Check the **Columns not imported** section before sharing the results. For scripts, `--json` returns the report without prompting. Exit codes are `0` for no row errors, `1` for row errors and `2` for a failed run.

[Installation, mapping and JSON reference](docs/usage.md) · [Optional agent instructions](skills/import-check/SKILL.md)

## Verify the behaviour

```sh
npm run build
npm run lint
npm test
```

The [demo test](test/demo.test.ts) compares both original exports with [69 expected findings](demo/EXPECTED.md) by row, column and check. These include corrections and a header warning. The [command tests](test/commands/import.test.ts) read the CSV after insert, update and upsert. They cover inactive owners, repeated 15- and 18-character forms of the same ID, and the difference between inserting an existing customer number and updating it.

The [workbook test](test/core/output.test.ts) checks Dutch comments, values and colours against a saved example. The [report tests](test/core/report.test.ts) search the JSON for original and converted cell values.

## Before a live migration

- **Review what leaves the machine.** The file stays local. Queries send lookup and match values, including names and emails, to the selected org. Workbook comments can contain candidate IDs and locations. Check them before sharing. Treat the CSV and mapping file as client data too.
- **Confirm local conventions.** Slash dates use day/month/year. The parser reads `845.000` as `845000` and flags the conversion. The checker holds the sheet and results in memory.
- **Allow for Salesforce rules.** If the UI API cannot supply picklist values, the checker falls back to object metadata and loses record-type and dependency checks. Validation rules, flows, triggers and duplicate rules run on save. Test a representative load in a sandbox before a production import.

[MIT licence](LICENSE) · [Report an issue](https://github.com/fetchmint/import-check/issues) · [Fetchmint](https://github.com/fetchmint)

Salesforce is a trademark of Salesforce, Inc. This project is not affiliated with or endorsed by Salesforce.
