# Fetchmint Import Check

**Know before you load.** A plugin for the Salesforce CLI that checks Excel and CSV files against a Salesforce org *before* you import them, and gives back an annotated Excel file the client can fix themselves.

A client sends an export, the consultant loads it, and hundreds of rows fail with `INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST`. Error CSV back to the client, fix, reload, repeat: three or four rounds of half a day each. `sf import check` finds those problems in seconds, in one round.

![sf import check running on the demo file](media/demo.gif)

It writes two files next to the input:

- **`klanten.checked.xlsx`:** every problem cell coloured (red for errors, amber for warnings), with a comment in plain English, Dutch or French. Safe fixes are marked in blue, with the corrected value in the comment, and already applied in the clean CSV. Includes a Summary tab and a Fields tab listing the allowed values.
- **`klanten.clean.csv`:** only the rows without errors, with fixes applied and lookups resolved to IDs. Ready for Data Loader or `sf data import bulk`.

![The checked Excel file](media/checked.png)

## Why

- **One round instead of four.** The client gets one file that shows what's wrong and why.
- **Client data stays on your laptop.** The file is read locally. Only metadata and lookup values are queried.
- **Read-only.** Nothing is written to the org, and nothing is installed in it.
- **Understands Belgian Excel files:** semicolons, Windows-1252, `dd/mm/yyyy` dates, decimal commas, Dutch and French column names.
- **Can gate a pipeline.** Exit code `0` means no errors, `1` means errors found, `2` means a usage or connection problem. `--json` gives the standard sf JSON output.

## Install

Needs Node 22+ and the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli). Once published:

```sh
sf plugins install @fetchmint/import-check
```

From source:

```sh
git clone https://github.com/fetchmint/import-check.git && cd import-check
npm ci && npm run build
sf plugins link .
```

The plugin adds one topic to the Salesforce CLI: `sf import check` and `sf import mapping`.

## Use

```sh
# 1. Check a file (insert is the default operation)
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat --lang nl

# 2. Not every column matched? Write a mapping file, edit it...
sf import mapping --file klanten.xlsx --sobject Account --target-org klant-uat

# 3. ...and reuse it in the next round, here as an upsert on an external ID
sf import check --file klanten.xlsx --sobject Account --target-org klant-uat \
  --mapping klanten.mapping.yaml --operation upsert --match-field Customer_Number__c
```

Other flags: `--sheet <name>` picks a worksheet, and `--json` prints machine-readable output.

## What it checks

| | |
|---|---|
| **File** | `.xlsx` (first sheet or `--sheet`) or `.csv`. Detects `;` or `,`, UTF-8 with or without BOM or Windows-1252, and title rows above the header. Skips and reports empty rows. |
| **Columns** | Matched by API name, label, or common Dutch and French names. Unknown columns get a "did you mean…?". Read-only fields are flagged. |
| **Required fields** | On insert, fields that can't be empty and have no default. On update or upsert, the match field. |
| **Types** | Numbers and currency (precision, decimal comma), percent, dates (`dd/mm/yyyy`, ISO, Excel serial numbers; catches 31/02), date-times, yes/no (`ja/nee/oui/non/x/1/0`…), email, URL, text length, multi-select format. |
| **Picklists** | Active values only, per record type. Fixes case and spacing mismatches. Checks dependent picklist combinations. Unrestricted picklists get a warning, not an error. |
| **Record types** | By DeveloperName or name; must be active and available. |
| **Lookups** | By Salesforce ID (checksum and object checked), external ID (`Parent.Customer_Number__c` columns) or name (must be unique; ambiguous names list the candidates). Owners by username or email; inactive users are errors. Batched: one query per lookup field (per 200 values), never one per row. |
| **Duplicates** | Within the file (match field, email fields) and against the org (match field, external IDs): "already exists, use upsert?". |
| **Countries** | With State and Country Picklists on, `BE`, `België`, `Belgique` and `Belgium` are all accepted and loaded as the code `BE` into `BillingCountryCode` (other spellings are fixed and marked). |

## What it doesn't check

Validation rules, flows, triggers and duplicate rules. They only run when a record is saved, so a read-only check can't evaluate them. `sf import check` catches **data** problems, not automation errors. Expect far fewer failed rows, not zero.

Dates written with slashes are read as day/month/year. A number like `845.000` is read the Belgian way, as 845000, and marked as fixed so the client can see that interpretation.

## Privacy

Everything runs locally. The tool reads metadata (describe, picklist values) and queries only the lookup and match values it needs, in batches. The tool's own debug lines (`--dev-debug`) show counts and field names, never data values; error messages from failed queries are stripped of values too.

## Try it

[`demo/`](demo) holds a messy export from a fictional Belgian company: 300 accounts and 500 contacts with a known set of planted problems. It also has the metadata and seed script to set up a Developer Edition org. See [`demo/EXPECTED.md`](demo/EXPECTED.md); a test asserts the tool finds exactly those problems. Verified against a live Developer Edition org on 2026-12-08: both files gave exactly the expected problems, and the clean CSV loaded with `sf data import bulk`, apart from the 5 rows flagged "already exists".

## Support

Best-effort via [GitHub issues](https://github.com/fetchmint/import-check/issues), no guarantees or response times. Need help with a Salesforce data migration? [Fetchmint](https://github.com/fetchmint) does Salesforce consulting.

## License

MIT

Salesforce is a trademark of Salesforce, Inc. This project is not affiliated with or endorsed by Salesforce.
