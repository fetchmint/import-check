---
name: import-check
description: Check a client's Excel or CSV file against a Salesforce org before import with Fetchmint Import Check (sf import check). Use when asked to check, validate, or prepare an .xlsx or .csv file for a Salesforce import, map its columns to fields, or explain the problems to the client. Works only from JSON output to avoid sharing raw data rows, and never writes to the org.
---

# Fetchmint Import Check

`sf import check` reads the file locally, checks every value against the org (read-only), and writes
`<name>.checked.xlsx` (problem cells colored, with comments, for the client) and `<name>.clean.csv`
(rows without errors) next to the file; for `leads.csv`, that is `leads.checked.xlsx` and `leads.clean.csv`.
Each run overwrites both files, so the files on disk always reflect the latest run. With `--json`, it prints
a summary containing headers, row numbers, field names, and org metadata, with no cell values.

## Rules

- **Never open the client's data.** Do not read, `cat`, `head`, `grep`, preview, convert, or script over the
  client file, `<name>.checked.xlsx`, `<name>.clean.csv`, or `<name>.mapping.yaml` (its `values:` section
  quotes values from the file). Work only from `--json` output. Change mappings with
  `sf import mapping --set`, never by editing the file.
- **Never load data or change the org.** Do not run `sf data import/update/upsert/delete`,
  `sf project deploy`, Apex, or any other tool that writes. Show the human `nextCommand` from the JSON so
  they can run it themselves. Import Check itself only reads the org.
- **Always pass `--json`.** This suppresses all interactive prompts.
- **Ask the human on judgment calls.** Confirm which org, which object, insert/update/upsert, and any column
  mapping that is not obvious.

## 1. Prerequisites

```sh
sf --version     # Salesforce CLI installed?
sf plugins       # lists @fetchmint/import-check?
sf org list --json
```

- No `sf`: ask the human to install the Salesforce CLI from https://developer.salesforce.com/tools/salesforcecli.
- Plugin missing: install with `sf plugins install https://github.com/fetchmint/import-check/releases/latest/download/import-check.tgz`. Because the
  plugin is unsigned, `sf` prompts for confirmation. Ask the human first, then run
  `echo y | sf plugins install …`.
- Org: use the `alias` of an org in `sf org list --json` (`result.nonScratchOrgs`, `result.sandboxes`, …)
  with `connectedStatus` "Connected". Ask which one if there are several. If none are connected, ask the
  human to run `sf org login web --alias <name>`, or run it yourself: it opens a browser where the human
  logs in.

## 2. Check

```sh
sf import check --file <file> --sobject <Object> --target-org <alias> --json
```

Options: `--operation update` (matches on `Id`) or `--operation upsert --match-field <ExternalId__c>`;
`--sheet <name>`; `--mapping <name>.mapping.yaml` when that file exists (for `leads.csv`,
`leads.mapping.yaml`); `--lang nl|fr` for the language of the checked workbook the client reads.

Exit codes: `0` means no errors, `1` means errors were found in the file (a normal result with complete
JSON), and `2` means a usage or connection problem (read `message`, then fix the command or ask).

`result` holds:
- `rows`, `ok`, `warnings`, `errors`, `fixed`, `emptyRows`, and `problems` (count per check).
- `columns`: for each column, `status` (`matched`, `unknown`, `ignored`, `notWritable`, `duplicate`), `field`,
  `matchBy`, and (for unknown columns) `suggestion`.
- `issues`: for each problem cell or row, `row` (as in the file), `column`, `field`, `check`, `severity`
  (`error`, `warning`, `fixed`), `message`, plus `fix` and `suggestion` when they come from the org. Capped
  at 500 entries; `issuesTruncated` and `issueCount` tell whether more exist.
- `checkedFile`, `cleanFile`, `cleanRows`, and `nextCommand` (absent when no rows are clean).

## 3. Unmatched columns

If `columns` has `unknown` entries:

1. List the available fields:
   `sf import mapping --file <file> --sobject <Object> --target-org <alias> --update --json`.
   `result.fields` lists every field a column can go into (`name`, `label`, `type`, `requiredOnInsert`,
   and for lookups `lookup.by`, such as `Parent.Customer_Number__c`). This also writes or refreshes the
   mapping file at `result.mappingFile`.
2. Decide each column. Accept `suggestion` when it clearly fits (a typo like `Emial` → `Email`). Ask the
   human when it does not: no suggestion, several plausible fields, internal notes, or lookups.
3. Set the columns (leave the right side of `=` empty to skip a column):
   ```sh
   sf import mapping --file <file> --sobject <Object> --target-org <alias> --set "Emial=Email" --set "Opmerking intern=" --json
   ```
4. Re-run `sf import check` with `--mapping <result.mappingFile>`.

Picklist value maps (`values:` in the mapping file) require values from the file: leave those to the human,
and tell them which fields have `picklist.invalid` issues.

## 4. Report

Report to the human:
- The row counts, the main problems (by `problems` count, in plain words), any columns not imported and why,
  and the mapping choices made.
- The paths to the checked workbook and the clean CSV, plus `nextCommand` to load the clean rows after
  review. Flag `duplicate.unique` errors and `duplicate.org` warnings. Ask whether an existing record
  should be updated before suggesting upsert. Version 0.1.1 can include unique ID conflicts in the CSV.
- What is not checked: validation rules, flows, triggers, and duplicate rules only run when records are saved.

Draft a short message to the client, in their language, to send with the checked workbook. Explain that red
cells must be fixed, amber cells should be checked, and blue cells were corrected automatically (ask them to
confirm); that the Issues column explains each row and the Status column can be filtered; that the Fields tab
lists allowed values; and that they should send back the corrected file. Match the workbook's column and tab
names to `--lang`: Status, Issues, Fields (en); Status, Problemen, Velden (nl); Statut, Problèmes, Champs
(fr). Include counts only, never values from the file.
