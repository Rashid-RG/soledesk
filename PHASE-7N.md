# SoleDesk 0.7.13-test.1 · Counter corrections

**TEST evaluation only.** This update keeps the existing database and backup formats. It does not revise posted transactions, recalculate old invoices, change prior void reasons or correct existing drawer balances. If a previous shift used the suggested opening figure, compare it with the original count before reconciling.

## For cashiers

- Count the drawer at the displayed branch and register. Both entry points start blank. Enter an explicit zero for an empty drawer.
- Open Exchanges and choose the receipt, or use the customer's invoice link. Check the receipt number, branch and amount. Changing search, branch or warranty filters clears the pending selection. Select a matching receipt again before proceeding.
- Enter the actual reason for a void. Whitespace is rejected. Voids and returns retain the existing approval and transaction checks.

## For owners

- Reports separates the sales and audit downloads. Audit shows all recorded branches and dates because older events do not consistently identify a branch. The activity CSV uses UTC and includes operator, role, action and detail. Treat free-text details as private. File dates follow the shop time zone. Provider comparison drafts stay separate by branch or shift and clear when leaving Reports.
- In Sri Lanka Tax & Receipts, previewing regional choices makes no changes. Choosing the suggested form values stages LKR, Asia/Colombo and +94. Review the fields and save explicitly. The preset leaves invoice type, tax, levy and loyalty decisions to the shop. Zero earning stops new points and keeps existing balances available.
- Existing branch footers remain in force, including the original welcome message. To use the shop default, choose **Settings → Branches & Stores → Edit → Use shop footer → Save Branch**. Verify the address and test print before trading. Historical receipt snapshots retain their original details.
- Store Credit and Audit Log support horizontal scrolling on narrow screens. Audit and analytics print across pages without the statement entry form.

## Verification

Use disposable SoleDesk profiles and separate backup folders. Never point the drills at live business data or an ARS installation. Run the standard lint, rules, unit and build checks with Node 24. With the browser test dependencies from the previous trials, run the following from the repository root.

```sh
python tests/trading_day.py --corrections
python tests/trading_day.py --security
python tests/trading_day.py --candidate
python tests/trading_day.py --trial
python tests/updates.py /path/to/previous-test-dist dist
```

Check that a search miss leaves the ledger unchanged, the void audit row contains the typed reason, and a zero earning rate and separate branch footer survive restart. For a Dell trial, first verify a protected SoleDesk backup, close the TEST shift and preserve the existing evaluation profile. The evaluation certificate, physical equipment, real sleep and wake, and independent commercial review remain separate release considerations.
