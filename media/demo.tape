# Records media/demo.gif. Needs an org with the demo metadata and seed data, under the alias "demo".
#   vhs media/demo.tape   (run from the repo root)
Output media/demo.gif
Set Shell bash
Set FontSize 18
Set Width 1200
Set Height 640
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 40ms
Env OCLIF_DISABLE_LINKED_ESM_WARNING "1"

Hide
Type "cd demo && rm -f klanten.checked.xlsx klanten.clean.csv && clear"
Enter
Show

Type "sf import check --file klanten.xlsx --sobject Account --target-org demo"
Sleep 500ms
Enter
Wait+Screen@60s /ready to load/
Sleep 4s
