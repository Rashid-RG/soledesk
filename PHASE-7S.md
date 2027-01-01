# SoleDesk 0.7.18-test.1 · Dell trial and release review

**Ready for a supervised TEST trial. Hold commercial deployment.** The automated results cover disposable profiles and simulated conditions. The physical Dell, printer, scanner, drawer and real shop shift still need operator verification. This release retains database version 3 and schema 2.

## 1. Check equipment without installing anything

Extract the Windows TEST ZIP, then open **SoleDesk-Device-Check.html** in Edge or Chrome on the Dell. It runs offline with sample data. No sign-in, live data, printer commands for the drawer or shop database access are needed. The exercise resets on reload.

1. Pick a paper width in the receipt preview. Print the receipt and one label at actual size with headers and footers off. Confirm both edges, Rs. 500 change and the UK 7/8 label. Check every paper and driver combination you intend to use.
2. Use a keyboard-mode scanner with Enter. Scan each sample exactly twice. If a read is missing or rejected, check print scale and scanner configuration, reset the checks and repeat.
3. Wait until ARS and other business applications are safely closed. Never interrupt business work for this test. Start the timer, put the Dell to sleep for at least 30 seconds, wake it and scan the receipt once. Confirm actual sleep and a single match yourself. A timer alone cannot prove sleep.
4. Use a separate empty test drawer and practice notes. Start at Rs. 5,000, receive Rs. 2,500 and give back Rs. 500. Count the drawer and check the latch. Verify automatic drawer opening separately if required.
5. Select **Save trial report** before closing the page. Keep `SoleDesk-counter-check.json` with the printer model, driver, paper, scanner and Windows version used. A rejected, extra or early read invalidates the result. The file excludes scanned strings, shop identity and entered cash.

## 2. Reconcile one practice sale

**Use an isolated, empty SoleDesk TEST profile only.** This exercise creates real records in the selected profile. Never perform it on live business data or connect to a business relay, bank, card terminal or customer account. Before an existing TEST installation is updated, close shifts, verify a protected backup and retain the original profile. If there is no empty test profile, use a separate Windows user for the supervised exercise on the same Dell. Never clear existing data to start a trial. Follow the [Windows guide](windows/README.md) for installation and TEST certificate limitations.

1. Set up a standalone LKR practice shop with a private test PIN and recovery key. Add a sample footwear item priced at Rs. 1,000 after tax. Note its exact size and stock.
2. Open a shift with Rs. 3,000. Sell one pair. Add Rs. 400 in cash to a split payment. When safe, sleep and wake the Dell. Confirm the original cash line is present exactly once. Add Rs. 600 by training card and finish once.
3. Check one invoice and one pair deducted. Close with Rs. 3,400 and zero variance. No other sales or cash activity belong in this exercise.
4. Download a fresh protected backup. Open **Settings → Shop trial → Emergency recovery drill** and verify the copy with its key. This drill compares the records in memory. It does not replace the shop.
5. On the same tab check **Practice shift review**. The latest local shift, invoice, payment lines, stock movement, drawer and backup should all match. Choose **Save shift review** for `SoleDesk-practice-shift.json`. The review reads the existing records and exports only check results, build version, scope and time. A new revision or leaving the tab requires another backup check. Normal shifts can differ. Never edit records to force a match.

The equipment and practice shifts are separate exercises with different opening cash. Only share the two JSON reports for review. Keep backups, PINs, keys and customer information private.

## 3. Finish the Dell trial

Run a separate supervised full working day with dummy stock, staff, customers and payments. Include a long idle period, offline billing, a held basket, a return, a size exchange, credit repayment, purchase receiving and stock count. After each wake, check the previous invoice, payment state and remaining stock before resuming. At close, compare the actual count, shift report, sales, returns, balances and exported reports. Verify a separate off-site copy of the trial backup. Test replacement only with the original stopped and the destination empty. Check the next receipt sequence.

If an invoice appears twice, an amount or stock count differs, a payment is uncertain or the counter stays unavailable, pause the exercise. Retain the original profile and backups. Record the failing step and time. Never repeat an uncertain payment or replace newer records to clear a warning.

## Regression evidence

| Local exercise | Observed result |
| --- | --- |
| Accelerated offline operation | 72 simulated hours, 864 wake probes, blocked reads during split payment and after sale, one invoice, stable stock and zero drawer variance |
| Trading and restart | Eight simulated hours, 100 unique invoices, two reconciled shifts, final Rs. 53,000 drawer. Offline browser interruptions before and after checkout preserved the ledger |
| Disaster recovery | Wrong key rejected. Rehearsal left the source intact. An empty replacement matched 13 trading collections and document counters. Its next offline sale retained all prior invoices |
| Equipment simulation | 58 mm, 80 mm and A4 receipts plus two thermal label sizes and A4 labels decoded at 203 dpi. Early, duplicate and incorrect reads were rejected |
| Retail and access | 12,000 boxes, UK and EU sizes, purchasing, duplicate delivery protection, loyalty, refunds, manager approvals, audit export, finance and navigation across five screen sizes |
| Distribution | Local embedded startup, signed test subscription changes, replacement, retirement, update safeguards and rollback. Use the associated TEST workflow for the Windows installer result |

To reproduce with Node 24, the existing browser dependencies and disposable data, run the standard clean install, lint, rules, build and test commands. Run `node tests/device-check.mjs`, `python tests/device_trial.py` and `python tests/trading_day.py --soak`. Repeat the last command separately with `--candidate`, `--browser-crash`, `--trial`, `--setup`, `--navigation`, `--counter`, `--workflows`, `--customers`, `--large`, `--experience`, `--business`, `--security` and `--corrections`. See [the earlier trial guide](PHASE-7M.md) for packaging, updates and sync checks.

## Commercial decision

The evaluation installer is TEST-signed and cannot activate paid subscriptions. A successful trial does not approve a production release. Require the physical observations above, owner acceptance of reconciliation, staff training, tax and receipt configuration, independent review, trusted production signing, protected publisher recovery and an agreed support process before paid deployment.
