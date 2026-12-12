# Import Check command reference

[Back to the walkthrough](../README.md) · [Offline demo](../README.md#run-it-offline)

## Install and connect

Use Node.js 22+ and the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli). Choose one installation method.

For a packaged release, run the following command and review the unsigned plugin prompt. Repeat the command to update. The [release page](https://github.com/fetchmint/import-check/releases/latest) includes checksums. To verify a downloaded copy, run `gh attestation verify import-check.tgz -R fetchmint/import-check`.

```sh
sf plugins install https://github.com/fetchmint/import-check/releases/latest/download/import-check.tgz
```

To use the current source, including the unique ID checks shown in the demo, link the local build.

```sh
git clone https://github.com/fetchmint/import-check.git
cd import-check
npm ci
sf plugins link .
```

If you need to connect an org, run `sf org login web --alias klant-uat` and follow the browser prompts. Substitute your own alias in the examples. To remove the plugin, run `sf plugins uninstall @fetchmint/import-check`.

## Check a file

Run `sf import check` from the directory containing the file. The prompts cover the file, worksheet, org, object and operation. Search the suggested fields for unmatched columns, skip a column, or save the choices in a mapping file. The command prints a repeatable command and can open the checked workbook. Use `--lang en`, `--lang nl` or `--lang fr` for the questions and workbook. The separate `sf import mapping` command asks in English.

![Guided mode suggests Website for the unmatched Webiste column and offers to save the mapping.](../media/guided.gif)

For repeat runs, pass flags directly. Insert is the default. Update needs an `Id` column. Upsert needs `--match-field` with an external ID or `Id`. For example, if the client approves matching existing accounts by their customer numbers, use the following commands.

```sh
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat
sf import mapping --file klanten.xlsx --sobject Account --target-org klant-uat --set "Webiste=Website"
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat \
  --mapping klanten.mapping.yaml --operation upsert --match-field Customer_Number__c
```

- `--sheet` selects a worksheet. Without a choice the checker reads the first one.
- `--interactive` asks about unmatched columns even when all flags are present. CI, non-terminal runs and `--json` disable prompts. Supply the file, object and org explicitly in scripts. A configured default org can supply the target.
- `sf import mapping` writes a starter YAML file listing available fields. Repeat `--set` for multiple changes. `--set "Notes="` skips a column. `--set "Moederbedrijf=Parent.Customer_Number__c"` matches parent accounts by customer number when the column contains those numbers. Both `--set` and `--update` preserve existing comments and value maps when updating a mapping.
- The suggested bulk command uses `sf data import bulk`, `sf data update bulk` or `sf data upsert bulk` according to the operation. Review skipped columns, warnings and corrections first. Import Check never executes it.

## What gets checked

| Input | Behaviour |
| --- | --- |
| Files | XLSX, CSV or delimited text. Detects semicolons, commas or tabs, UTF-8 or Windows-1252, title rows and empty rows. |
| Columns | API names, field labels and common Dutch and French names. Unknown, read-only and duplicate columns are flagged and omitted. |
| Required fields | Fields required on insert without defaults, including new rows in an upsert. Update and upsert require a match value. |
| Values | Text length, email, URL, precision, decimal commas, percentages, dates, date-times, booleans and multi-select separators. Excel date-times use the local time zone. |
| Picklists | Active values, record types and dependent values where metadata is available. Unlisted values on unrestricted picklists produce warnings. |
| Lookups | Salesforce IDs, record names or a mapped related field. Usernames and email addresses can identify owners. Ambiguous names, invalid IDs and inactive owners produce errors. |
| Duplicates | Later repeated match keys are errors. Repeated emails normally produce warnings. On insert, a unique external ID already in the org or repeated in the file is an error. A match on a non-unique external ID in the org produces a warning. |
| Countries | With State and Country Picklists enabled, `BE`, `België`, `Belgique` and `Belgium` can resolve to `BE` in `BillingCountryCode`. |

## JSON output

Use `--json` for the Salesforce CLI envelope (`status`, `result`, `warnings`). Process exit code `1` still yields a check report when rows have errors. Code `2` means the command failed. Treat paths, org aliases, column headers and metadata as potentially identifying. The issue messages omit raw data values. Keep error diagnostics private too.

### Check result

| Property | Meaning |
| --- | --- |
| `file`, `sobject`, `operation` | Input path, API name and intended operation. |
| `rows`, `ok`, `warnings`, `errors`, `emptyRows` | Row counts. An error takes precedence over a warning. Header findings do not count as row warnings. |
| `fixed` | Number of fixed cells, including fixes in rows with other problems. |
| `checkedFile`, `cleanFile`, `cleanRows` | Output paths and number of rows in the CSV. |
| `problems` | Counts by `check` and `severity` across all issues. |
| `columns` | Each `header`, zero-based `index` and `status` (`matched`, `unknown`, `ignored`, `notWritable` or `duplicate`). Can include `field` and `suggestion` as name and label pairs, `matchBy` for a related field and `duplicateOf` for a repeated target. |
| `issues` | Header problems first, then errors, warnings and fixes. Entries include the original `row`, `check`, `severity` and English `message`, with `column`, `field`, `fix` or `suggestion` where applicable. |
| `issueCount`, `issuesTruncated` | Total issue count and whether the 500-entry limit omitted details. |
| `nextCommand` | Suggested bulk load command, absent when there are no rows to load. |

### Mapping result

`sf import mapping --json` returns `mappingFile`, `mapped`, `unknown`, `updated`, `sobject`, `columns` and `fields` in `result`. Each field includes `name`, `label`, `type`, `requiredOnInsert`, `createable`, `updateable` and `externalId`. For lookups, `lookup.objects` lists targets and `lookup.by` describes the accepted keys.

## Working with an agent

The [optional skill](../skills/import-check/SKILL.md) instructs an agent to use the JSON report and `--set`, leave client files closed, ask about uncertain mappings and leave the load to the operator. These are instructions for the agent. Review its file access and shell permissions separately.

Copy the `skills/import-check` directory into a location supported by your agent.

| Agent | All projects | One project |
| --- | --- | --- |
| Claude Code | `~/.claude/skills/` | `.claude/skills/` |
| OpenAI Codex | `~/.agents/skills/` | `.agents/skills/` |
| GitHub Copilot | `~/.copilot/skills/` or `~/.agents/skills/` | `.github/skills/`, `.claude/skills/` or `.agents/skills/` |

For example, the following deny rules in the client folder’s `.claude/settings.json` restrict Claude Code file tools and some shell calls. Other shell commands can still access these files.

```json
{
  "permissions": {
    "deny": ["Read(*.xlsx)", "Read(*.csv)", "Read(*.mapping.yaml)", "Bash(sf data *)"]
  }
}
```
