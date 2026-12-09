# Fetchmint Import Check

**Know before you load.** A Salesforce CLI plugin that checks Excel and CSV files against a Salesforce org *before* import, and returns an annotated spreadsheet the client can fix themselves.

A client sends an export, you load it, and hundreds of rows fail with `INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST`. You send back an error CSV, wait for fixes, reload, and hit the next batch. Three or four half-day rounds later, the data finally loads. `sf import check` catches those problems in seconds, in one round.

![sf import check running on the demo file](media/demo.gif)

For `klanten.xlsx`, it writes two files in the same folder:

- **`klanten.checked.xlsx`:** Highlights problem cells (red for errors, amber for warnings, blue for safe fixes) with comments in plain English, Dutch, or French. Fixed cells show the corrected value in the comment. Includes a Summary tab and a Fields tab listing the mapped fields first, followed by all other fields you can fill in and their allowed values.
- **`klanten.clean.csv`:** Rows without errors, with safe fixes applied and lookups resolved to IDs. Ready for Data Loader or `sf data import bulk`.

![The checked Excel file](media/checked.png)

## Why

- **One round instead of four.** Send one workbook showing every problem cell and why it failed.
- **Client data stays local.** The file is read on your machine. Only org metadata and the lookup or match values needed for checks are queried.
- **Read-only.** Nothing is written to or installed in the org.
- **Built for Belgian Excel files.** Handles semicolons, Windows-1252, `dd/mm/yyyy` dates, decimal commas, and Dutch or French headers.
- **Pipeline-ready.** Exit code `0` means no errors, `1` means errors found, `2` means a usage or connection problem. Supports standard `sf` `--json` output.

## Install

### Getting started

1. Download and run the Salesforce CLI installer from [developer.salesforce.com/tools/salesforcecli](https://developer.salesforce.com/tools/salesforcecli). Git is not needed.
2. Open a terminal and log in to your org: `sf org login web --alias <name>` (replace `<name>` with any short name for the org).
3. Install the plugin: `sf plugins install https://github.com/fetchmint/import-check`

Then go to the folder with your file, run `sf import check`, and answer the questions.

### Details

Requires Node 22+ and the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli). Install straight from GitHub:

```sh
sf plugins install https://github.com/fetchmint/import-check
```

The Salesforce CLI asks once to confirm because the plugin is not digitally signed; that is normal for plugins not made by Salesforce. Adding it to `unsignedPluginAllowList.json` skips the prompt.

To update, reinstall with the same command. To uninstall:

```sh
sf plugins uninstall @fetchmint/import-check
```

From source (for development):

```sh
git clone https://github.com/fetchmint/import-check.git && cd import-check
npm ci && npm run build
sf plugins link .
```

Adds one topic to the Salesforce CLI: `sf import check` and `sf import mapping`.

## Usage

From the folder containing your file, run:

```sh
sf import check
```

![sf import check asking for the file, the object, and a field for an unmatched column](media/guided.gif)

It asks you to pick the file, the org, the object, and whether to insert, update, or upsert. For every column it can't match, it lists the available fields with suggestions at the top; start typing to search. It can save your choices to `<file>.mapping.yaml` for next time, and at the end it prints the command to repeat the run without questions. The questions follow `--lang`. `sf import mapping` works interactively in the same way.

For scripts and repeat runs, pass flags directly:

```sh
# 1. Check a file (insert is the default)
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat --lang nl

# 2. Some columns didn't match? Generate a mapping file and edit it (all fields are listed at the bottom)
sf import mapping --file klanten.xlsx --sobject Account --target-org klant-uat

# 3. Reuse the mapping in the next round (upsert on an external ID)
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat \
  --mapping klanten.mapping.yaml --operation upsert --match-field Customer_Number__c
```

Other flags: `--sheet <name>` picks a worksheet; `--interactive` asks you to map unmatched columns even when all flags are given; `--json` prints machine-readable output. When running with `--json`, without a terminal, or in CI, no questions are asked: a missing flag returns an error (exit code `2`).

## What it checks

| Check | Details |
|---|---|
| **File** | `.xlsx` (first sheet or `--sheet`) or `.csv`. Detects `;` or `,`, UTF-8 (with or without BOM) or Windows-1252, and title rows above the header. Skips and reports empty rows. |
| **Columns** | Matches API name, label, or common Dutch and French names. Suggests "did you mean…?" for unknown columns (typos like `Emial`, or Dutch and French headers like `Lead bron`), but never applies a suggestion without your confirmation. Flags read-only fields. |
| **Required fields** | On insert (and new rows on upsert), fields that can't be empty and have no default. On update or upsert, the match field. |
| **Types** | Numbers and currency (precision, decimal comma), percent, dates (`dd/mm/yyyy`, ISO, Excel serial numbers; catches `31/02`), date-times, yes/no (`ja/nee/oui/non/x/1/0`…), email, URL, text length, multi-select format. |
| **Picklists** | Active values only, per record type. Fixes case and spacing. Checks dependent picklists. Unrestricted picklists raise a warning, not an error. |
| **Record types** | By DeveloperName, name, or ID; must be active and available. |
| **Lookups** | By Salesforce ID (checksum and object checked), external ID (`Parent.Customer_Number__c`), or name (unique; ambiguous names list candidates). Owners by username or email; inactive users are errors. Batched: one query per field per 200 values, never one per row. |
| **Duplicates** | In-file (match field, email fields) and against the org (match field, external IDs), flagging existing records on insert ("already exists, use upsert?"). |
| **Countries** | With State and Country Picklists on, `BE`, `België`, `Belgique`, and `Belgium` are all accepted and loaded as `BE` into `BillingCountryCode` (other spellings are fixed and marked). |

## What it doesn't check

Validation rules, flows, triggers, and duplicate rules only run on save, so a read-only check can't evaluate them. `sf import check` catches **data** problems, not automation errors. Expect far fewer failed rows, not zero.

Dates with slashes are read as day/month/year. Numbers like `845.000` are read the Belgian way (`845000`) and marked as fixed so the client can confirm the interpretation.

## Privacy

Everything runs locally. The tool reads org metadata (describe, picklist values) and queries only the lookup and match values it needs, in batches. Its own debug lines (`--dev-debug`) log counts and field names, never data values; failed-query errors strip values too.

## Try it

[`demo/`](demo) holds exports from a fictional Belgian company (300 accounts, 500 contacts) with planted problems, plus metadata and a seed script for a Developer Edition org. See [`demo/EXPECTED.md`](demo/EXPECTED.md); a test asserts the tool finds those exact problems.

Verified against a live Developer Edition org on 2026-12-08: both files produced the exact expected problems, and the clean CSV loaded with `sf data import bulk`, apart from the 5 rows flagged "already exists".

## Support

Best-effort via [GitHub issues](https://github.com/fetchmint/import-check/issues), with no guarantees or response times. Need help with a Salesforce data migration? [Fetchmint](https://github.com/fetchmint) does Salesforce consulting.

## License

MIT

Salesforce is a trademark of Salesforce, Inc. This project is not affiliated with or endorsed by Salesforce.
