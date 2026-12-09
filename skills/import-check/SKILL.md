---
name: import-check
description: Check a client's Excel or CSV file against a Salesforce org before it is imported, with Fetchmint Import Check (sf import check). Use when asked to check, validate or prepare an .xlsx/.csv file for a Salesforce import, map its columns to fields, or explain the problems to the client. Works only from JSON output, so the file's contents never enter the conversation, and never writes to the org.
---

# Fetchmint Import Check

`sf import check` reads the file locally, checks every value against the org (read-only), and writes
`<name>.checked.xlsx` (problem cells coloured, with comments, for the client) and `<name>.clean.csv`
(rows without errors) next to the file; for `leads.csv` that is `leads.checked.xlsx` and `leads.clean.csv`.
Every run overwrites them, so the files on disk are from the last run. With `--json` it prints a summary that holds headers, row numbers, field names and
org metadata, but no cell values.

## Rules

- **Never open the client's data.** Don't read, `cat`, `head`, `grep`, preview, convert or script over the
  client file, `<name>.checked.xlsx`, `<name>.clean.csv` or `<name>.mapping.yaml` (its `values:` section
  quotes values from the file). Work only from the `--json` output. Change mappings with
  `sf import mapping --set`, not by editing the file.
- **Never load data or change the org.** No `sf data import/update/upsert/delete`, `sf project deploy`,
  Apex, or other tools that write. Show the human the `nextCommand` from the JSON; they run it.
  Import Check itself only reads the org.
- **Always pass `--json`.** Then nothing is asked interactively.
- Ask the human when a choice is a judgment call: which org, which object, insert/update/upsert, or a
  column mapping that isn't obvious.

## 1. Prerequisites

```sh
sf --version     # Salesforce CLI installed?
sf plugins       # lists @fetchmint/import-check?
sf org list --json
```

- No `sf`: ask the human to install the Salesforce CLI from https://developer.salesforce.com/tools/salesforcecli.
- Plugin missing: `sf plugins install https://github.com/fetchmint/import-check`. It asks to confirm
  because the plugin isn't signed; ask the human first, then answer with `echo y | sf plugins install …`.
- Org: use the `alias` of an org in `sf org list --json` (`result.nonScratchOrgs`, `result.sandboxes`, …)
  with `connectedStatus` "Connected". Ask which one if there are several. If there is none, ask the human to
  run `sf org login web --alias <name>`, or run it yourself: it opens a browser where the human logs in.

## 2. Check

```sh
sf import check --file <file> --sobject <Object> --target-org <alias> --json
```

Options: `--operation update` (matches on Id) or `--operation upsert --match-field <ExternalId__c>`;
`--sheet <name>`; `--mapping <name>.mapping.yaml` when that file exists (for `leads.csv`:
`leads.mapping.yaml`); `--lang nl|fr` for the language of the checked workbook the client reads.

Exit code: `0` no errors, `1` errors found in the file (a normal result; the JSON is complete),
`2` usage or connection problem (read `message`, fix the command or ask).

`result` holds:
- `rows`, `ok`, `warnings`, `errors`, `fixed`, `emptyRows`, and `problems` (count per check).
- `columns`: per column `status` (`matched`, `unknown`, `ignored`, `notWritable`, `duplicate`), `field`,
  `matchBy`, and for unknown columns a `suggestion`.
- `issues`: per problem cell or row: `row` (as in the file), `column`, `field`, `check`, `severity`
  (`error`, `warning`, `fixed`), `message`, and `fix`/`suggestion` when they come from the org. At most 500;
  `issuesTruncated` and `issueCount` tell if there are more.
- `checkedFile`, `cleanFile`, `cleanRows`, `nextCommand` (absent when no row is clean).

## 3. Columns that didn't match

If `columns` has `unknown` entries:

1. Get the fields: `sf import mapping --file <file> --sobject <Object> --target-org <alias> --update --json`.
   `result.fields` lists every field a column can go into (`name`, `label`, `type`, `requiredOnInsert`,
   and for lookups `lookup.by`, such as `Parent.Customer_Number__c`). It also writes or refreshes the
   mapping file; `result.mappingFile` is its path.
2. Decide per column. Take the `suggestion` when it clearly fits (a typo like `Emial` → `Email`). Ask the
   human when it doesn't: no suggestion, several plausible fields, internal notes, lookups.
3. Set the columns (empty after `=` skips a column):
   ```sh
   sf import mapping --file <file> --sobject <Object> --target-org <alias> --set "Emial=Email" --set "Opmerking intern=" --json
   ```
4. Check again with `--mapping <result.mappingFile>`.

Picklist value maps (`values:` in the mapping file) need the file's values: leave those to the human, and
tell them which fields have `picklist.invalid` issues.

## 4. Report

To the human:
- The counts, the main problems (by `problems` count, in plain words), the columns that are not imported and
  why, and the mapping choices you made.
- Where the checked workbook and the clean CSV are, and `nextCommand` to load the clean rows after they have
  reviewed them. Mention `duplicate.org` warnings (the record already exists: upsert may be better).
- Not checked: validation rules, flows, triggers and duplicate rules; they only run when records are saved.

Draft a short message to the client, in their language, to send with the checked workbook: red cells must be
fixed, amber cells should be checked, blue cells were corrected automatically (please confirm); the Issues
column explains each row and the Status column can be filtered; the Fields tab lists the allowed values; send
back the corrected file. The workbook's column and tab names follow `--lang`: Status, Issues, Fields (en);
Status, Problemen, Velden (nl); Statut, Problèmes, Champs (fr). Use counts only, never values from the file.
