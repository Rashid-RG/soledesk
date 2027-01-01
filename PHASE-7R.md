# SoleDesk 0.7.17-test.1 · Settings and shop setup

**Windows TEST evaluation** · Use sample data. Before updating an existing TEST counter, finish payments, close the shift, verify a protected SoleDesk backup and exit the app. Keep the existing installation and shop profile. This update retains the database format, backup format and historical receipt snapshots.

## Start or move a shop

- On an empty counter, enter the shop and owner, open **Receipt details** to choose sizes and paper, and enter an optional address and phone for the first branch. Confirm the owner PIN. The checklist updates while you type.
- To move an existing shop, choose **Recover an existing shop**. Verify the protected file and check the shop, date and totals before restoring. Keep the old counter stopped. Set up a new owner key after recovery.
- Open **Shop trial** to review setup, practice recovery and check the actual printer and scanner.

## Find and check a setting

Search for a task such as “printer”, “address”, “staff” or “backup”. The four shortcuts show saved values for the active branch and counter. Search staff by name or filter by role and branch. Check the role description before approving staff changes. Linked branches keep their codes and prefixes.

1. Under **Sri Lanka Tax & Receipts**, edit the paper, invoice type, tax or footer. Review the regional profile separately. Applying it to the form does not save it.
2. Select **Preview draft receipt**. To try an address or branch footer too, switch to **Branches & Stores**, edit that branch and select **Preview branch**. A branch footer takes priority. Use **Use shop footer** to inherit the default.
3. A sample is marked on screen and on paper. Match 58 mm, 80 mm or A4 in the print dialog. A sample uses no invoice number and posts no sale. Paper changes in the print preview apply only to that test.
4. Save the branch, shop name and defaults separately. Name and default drafts survive tab changes within Settings. Leaving Settings or switching branches discards unsaved drafts. Logo and category changes save immediately. A failed settings write keeps the draft available for retry.

## Backups and subscription

**Windows App & Backups** shows key readiness, folder status and verified revision. A local verification cannot confirm that a cloud provider finished uploading. Keep the key separate. Use **Rehearse recovery without replacing records** for a practice check. Review the current and backup totals before any actual replacement.

**License** distinguishes evaluation and managed counters. The evaluation package cannot activate a paid subscription. Managed TEST builds show shift access, recovery status and the current term alongside a signed update before approval. Renewals are manual.

## Local checks

Run the standard lint, rules, build and test commands. With the built app and the existing browser test dependencies, run `python tests/trading_day.py --setup` for offline onboarding, draft cancellation, barcode decoding on three paper formats, restart, narrow layouts and unchanged transaction counters. A physical Dell, printer and scanner trial remains pending.
