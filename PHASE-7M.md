# SoleDesk 0.7.12-test.1 · Release candidate review

**Decision — supervised TEST evaluation only. Paid launch remains on hold.** The package uses a disposable certificate. Keep existing shop installations, backups, credentials and relay accounts separate from this trial. Storage remains at database version 3 and schema 2.

## Test the equipment without opening a register

Extract the evaluation ZIP and open **SoleDesk-Device-Check.html** in Edge or Chrome. This standalone file uses sample data. It does not need an installation, a shop account or a network connection.

1. Print the sample receipt and box label at actual size. Select the intended printer, driver, paper width and label stock. Check the edges, LKR totals, Rs. 500 change and UK 7/8 box size.
2. Scan both prints twice with the physical keyboard-mode scanner. Each pass should add one match. If a scan fails, correct the cause and reset the checks.
3. Start the timer, put the intended PC to sleep for at least 30 seconds and rescan the receipt after wake. Confirm only if the PC actually slept and one scan added one match.
4. Use an empty test drawer and practice notes. Count Rs. 5,000 opening cash, add Rs. 2,500 received and return Rs. 500. Enter the count and check the latch. The tool does not send a drawer kick command. Test any required automatic opening separately at the shop.
5. Save the trial report. Keep the report with the equipment model, driver, paper and Windows versions. The report omits the entered cash amount, scanned strings and shop records. It records operator confirmations, which require physical observation.

## Recovery and reconciliation

Run the [shop-day checklist](PHASE-7K.md) on an isolated TEST profile. Use an off-site copy of the **trial** backup in **Settings → Shop trial → Emergency recovery drill**. Keep the recovery key separate and private. A successful file check verifies that the snapshot can be rebuilt. The comparison then lists differences with the current register across 15 collections, document counters and portable settings, including records whose totals did not change. Local sign-in credentials are excluded. A new commit invalidates the displayed comparison.

If the branch, revisions or records differ, keep both copies and reconcile the listed groups. Check pending payments and unsent changes before continuing. Never replace a newer counter merely because an older file passed verification. Linked devices require coordinated replacement through their existing branch recovery flow.

Repeatedly hiding an up-to-date register preserves the previous seven-slot rotation. A new revision, changed key, failed copy, clock reversal or stale verification still prompts a fresh attempt. Manual and pre-update backups retain their explicit verification.

## Publisher review

The [Windows package guide](windows/README.md) covers the TEST installer and commercial signing rehearsal. Keep TEST certificates out of trusted roots. Record the exact commit, CI run and package hashes with the hardware report. The package manifest is useful for identifying a build. Independent publisher approval is still required.

| Evidence | Required before paid use |
| --- | --- |
| Counter | Physical printer, scanner, cash drawer and extended shift with real sleep and wake |
| Shop owner | Verified off-site restore on intended equipment, last receipt, stock by variant, balances, drawer, permissions, staff training and receipt settings |
| Publisher | Trusted production signing and timestamps, independent security review, protected key recovery, incident support and acceptance of pricing and terms |

If a check fails, stop the pilot, retain the original profile and backups and record the failing step. Follow the [update and rollback guidance](PHASE-7J.md). Do not delete a profile or bypass issuer or downgrade checks.

## Repeat the local verification

Use Node 24 with the dependencies described in the Windows guide and the browser test files. All drills use disposable fixtures.

- Run `npm ci`, `npm run lint`, `npm run lint:rules`, `npm test` and `npm run build`.
- Run `python tests/trading_day.py --candidate` to exercise eight simulated hours, 100 receipts, two reconciled shifts, an encrypted backup, a separate replacement and the first subsequent offline sale. `--trial` runs the interrupted split tender and 288 wake probes.
- Run the remaining shop drills with `--large`, `--counter`, `--customers`, `--security`, `--business`, `--experience` and `--browser-crash` separately.
- Run `node --import tsx tests/catalog-benchmark.mjs` for a synthetic 12,000-box benchmark. Pass the previous registerSearch.ts path for an exact-result comparison. Timings measure the search function only.
- Run `python tests/updates.py <previous-dist> dist`, followed by the managed, licensing, branches and deployment scripts in tests. After packaging, run the standalone device, embedded, cloud, startup and inventory drills sequentially as described in the Windows and shop-trial guides.
