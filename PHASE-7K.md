# SoleDesk 0.7.10-test.1 · Shop trial and launch review

**Decision — ready for supervised TEST trials. Hold paid onboarding.** Use a disposable profile and synthetic records. No live sale, payment, tax filing or production migration is part of this trial.

## Start with the equipment

Open **SoleDesk-Device-Check.html** from the extracted TEST package in Edge or Chrome. The file works offline without installing SoleDesk or opening the shop database. The same checks appear under **Settings → Shop trial** in the TEST app.

1. Choose the receipt width and print the sample. Print a sample box label on the intended stock. Use actual size with browser headers and footers off. Check both edges, Rs. 2,500 received, Rs. 500 change and the UK 7/8 size.
2. Use a keyboard-mode scanner with Enter as its suffix. Scan each sample twice. Each pass should add one match. If a scan is rejected, check keyboard layout, print darkness, scale and alignment. Reset and repeat both scans.
3. Start the timer, put the PC to sleep for at least 30 seconds, then wake it and scan the receipt once. Confirm only if Windows actually slept and the count increased by one.
4. For 0.7.12-test.1 and later, complete the practice drawer count in the [equipment guide](PHASE-7M.md) and confirm the latch check.
5. Choose **Save trial report**. Keep the JSON with the printer, driver, scanner and Windows version used for the test. The report contains counts, selected formats, time and operator confirmations. It omits scanned text, shop records and keys. A report from automation cannot establish physical acceptance.

## Run a shop day

- Create a fresh TEST shop with the owner. LKR and Asia/Colombo are preselected. Choose UK, EU, US men or US women and the receipt paper under the Sri Lanka options. Keep the exact supplier box label, including fractions and combined sizes. Check the branch, receipt identity, tax treatment and staff PINs with the owner.
- Set up recovery and a separate backup folder. Keep the recovery key away from the PC. Review the counter license and setup summary in **Shop trial**. Confirm each cashier has their own account.
- Receive two colours in several sizes. Try a duplicate delivery. Print labels, scan identical pairs, hold and resume the basket, and check that reprinting leaves stock unchanged. Reconcile one exchange and one refund with the original invoice.
- Open a training shift at Rs. 3,000. Split a Rs. 1,000 sale into Rs. 400 cash and Rs. 600 by training card. Pause halfway, sleep, wake and verify the first tender before completing. With no other activity the drawer should close at Rs. 3,400. Confirm the invoice exists once and only one pair left stock. Keep any external payment in training mode.
- Run a full shift on the intended Windows PC with its normal sleep, network and power settings. Record wake times and check the drawer, one scan, the last invoice and the verified backup after each interruption. Include an extended idle period. Never interrupt power on a working shop PC.

## Emergency recovery

Use **Settings → Shop trial → Emergency recovery drill** to open an actual protected file with its key. The drill verifies shop identity, reconstructs the portable records in memory and compares totals. It reports branch and revision differences and unfinished payments. It cannot prove that the off-site copy is current. Keep the source register and undo file untouched.

For a lost device, stop billing on the original first. Secure its profile, the newest backup and any unsent transactions. Compare the last invoice and provider records before collecting money again. Use **Recover an existing shop** on a clean replacement with its own owner PIN. Linked registers require coordinated cloud replacement. Check quantities by size and branch, account balances, loyalty, drawer, document numbers, license replacement and retirement before reopening. If totals disagree, preserve both copies and escalate to the owner.

On a delayed wake, the register checks its saved revision. A blocked read times out after eight seconds. During a confirmed interruption, billing stays paused and read retries back off from one to thirty seconds. Recovery resumes only on a matching revision. Changed storage requires reopening and reconciliation. The retry loop never submits a sale or a tender.

## Verification evidence

| Local drill | Result and scope |
| --- | --- |
| Automated tests | 164 passed, including timeout, retry cancellation, changed revision, wrong-shop and damaged backup checks |
| Overnight simulation | 24 hours of accelerated browser time, 288 delayed probes and an interrupted split payment. The saved transaction remained unique |
| Trading day | 100 unique invoices over eight simulated hours. Final drawer Rs. 53,000 with zero variance |
| Catalog | 1,000 styles and 12,000 boxes. The first 48 cards load immediately. Search and scanning cover the full catalog. An offline sale from the last style preserved UK 7/8 and deducted one pair |
| Search measurement | On the local runner, rebuilding the index after a single stock change took a median 17.5 ms versus 63.2 ms on 7J across 31 warm runs. This measures index construction only |
| Emergency drill | A wrong key was refused. The correct file rebuilt in memory. An empty replacement with an independent PIN matched the source across 13 trading collections and document counters in portable JSON |
| Virtual paper | 58 mm, 80 mm and A4 receipts plus 50 × 30 mm, 60 × 40 mm and A4 box labels decoded at 203 dpi |
| Regression | Offline restart, customer credit and loyalty, finance exports, inventory, branch transfers, cloud replacement, managed signing, licensing and 7J rollback exercised with synthetic data |

The single TEST workflow also runs the installed evaluation host on a disposable Windows runner. A separate Edge profile exercises offline registration, temporary read failures, accelerated time, shift close, reload and the standalone kit. See the run result for this commit. Accelerated tests leave real sleep and equipment acceptance open.

### Reproduce locally

After the [counter check prerequisites](README.md#phase-4-counter-checks), use a clean TEST checkout.

~~~sh
npm run lint
npm run lint:rules
npm test
npm run build
node tests/device-check.mjs
python tests/device_trial.py
python tests/trading_day.py --trial
python tests/trading_day.py --large
python tests/trading_day.py
~~~

For the embedded Linux rehearsal, build the evaluation package as described in [Windows packaging](windows/README.md), set CHROMIUM to a compatible executable and run `npm ci --prefix tests/windows --ignore-scripts` followed by `node tests/windows/trial.mjs`. The Windows installer drill is restricted to the disposable CI runner.

## Remaining launch gates

| Owner | Evidence still required |
| --- | --- |
| Shop operator | Physical scanner and printer report, cash drawer check, full Windows shift and actual sleep/wake observations |
| Shop owner | Verified off-site restore on intended equipment, balance reconciliation, staff training and approved tax and receipt configuration |
| Publisher | Production signing, independent security review, protected key recovery, license support and verified incident response |

Keep the [Phase 7J security controls](PHASE-7J.md) in force. The Evaluation installer uses a disposable TEST certificate. Never install its certificate as a trusted production publisher.
