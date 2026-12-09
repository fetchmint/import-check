# Records media/guided.gif: guided mode. Needs an org with the demo metadata and seed data, under the alias "demo".
#   vhs media/guided.tape   (run from the repo root; works on a copy of the demo file in a temporary folder)
Output media/guided.gif
Set Shell bash
Set FontSize 16
Set Width 1500
Set Height 800
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 60ms
Env OCLIF_DISABLE_LINKED_ESM_WARNING "1"

Hide
Type `R=$PWD; cd "$(mktemp -d)" && cp "$R/demo/klanten.xlsx" . && clear`
Enter
Show

Type "sf import check -o demo"
Sleep 500ms
Enter
Wait+Screen@30s /Which file/
Sleep 1.5s
Enter
Wait+Screen@30s /Which object/
Sleep 1s
Type "account"
Sleep 1.5s
Enter
Wait+Screen@30s /What should the import do/
Sleep 1.5s
Enter
Wait+Screen@60s /column "Webiste"/
Sleep 3s
Enter
Wait+Screen@30s /Save this mapping/
Sleep 1.5s
Enter
Wait+Screen@120s /without questions/
Sleep 3s
Type "n"
Sleep 500ms
Enter
Sleep 4s
