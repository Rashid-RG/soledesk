# SoleDesk — Offline-First Footwear Retail POS

SoleDesk is an offline-first Progressive Web App (PWA) point-of-sale built for footwear and lifestyle retail counters (with Sri Lanka LKR, VAT/SSCL Tax Invoice, LankaQR, Koko/Mintpay, and WhatsApp receipt support).

## Phase 7S · Regression and Dell trial

**0.7.18-test.1 · TEST evaluation only.** Start with the [Dell trial and release review](PHASE-7S.md). Open the standalone equipment check without installing SoleDesk. Use **Settings → Shop trial** in an isolated TEST profile for the separate split-payment and recovery comparison. Physical acceptance and paid release remain pending.

## Phase 7M · Release candidate and shop acceptance

**0.7.12-test.1 · TEST only.** The [release review](PHASE-7M.md) covers physical drawer checks, record-by-record backup comparison, faster catalog search and Windows signing verification. Open **SoleDesk-Device-Check.html** from the evaluation package for an offline equipment check. Physical acceptance and commercial signing remain pending.

## Phase 7L · Cashier experience and shop setup

**0.7.11-test.1 · TEST only.** The [counter guide](PHASE-7L.md) covers the guided first sale, offline English, Sinhala and Tamil controls, repeat pairs, LKR cash suggestions, inventory filters and purchase order scanning. Use disposable data. Physical shop acceptance, language review and commercial signing remain open.

## Phase 7K · Shop trials and commercial launch review

**0.7.10-test.1 · TEST only.** Follow the [shop trial and launch review](PHASE-7K.md). Open **SoleDesk-Device-Check.html** in the extracted TEST package to print and scan sample receipts and box labels without opening a register. In the app, **Settings → Shop trial** shows setup checks and a recovery rehearsal that leaves current records intact.

The register retries interrupted wake checks automatically, keeps the basket and pauses billing on storage failure. The catalog loads in groups of 48 styles while search and scanning cover all boxes. Physical device acceptance and commercial approval remain open.

## Phase 7J · Commercial security and operational readiness

**0.7.9-test.1 · TEST only.** See the [security review and release gates](PHASE-7J.md) before a pilot. Cashier approvals now follow the saved transaction. The owner dashboard shows local integrity checks, transaction approvals and recovery reminders. Owners can test a key without replacing records. Signed automatic app updates are optional for standalone managed counters. Standard evaluation builds stay manual.

## Phase 7I · Private relay deployment and recovery

**0.7.8-test.1 · TEST only.** Follow the [relay deployment and recovery guide](deploy/README.md) to prepare a private Node 24 host. Run `python scripts/package-relay.py` to create the standalone ZIP under build. It includes the server, HTTPS configuration example, service unit and file checksums. No host or credentials are provisioned automatically.

- The main owner dashboard and Branches & Stores show check-ins, uploaded revisions, held deliveries and verified archive age in Sri Lanka time. Set SOLEDESK_MONITOR_ID to the main register ID. A check-in can happen with a locked screen or open basket. Always check delivery and archive status separately.
- Transfers allow extra time on slow connections. Automatic retries back off on failures. Wake and reconnect prompt a new check. An interrupted response is reconciled using the saved revision before sending again.
- The hosted relay takes verified encrypted snapshots hourly by default. Keep independent copies of archives and keys. A restore creates a separate, locked database with all old credentials disabled. Use **reconnect** only for intact registers after review and **replace** for a lost device. A server restore cannot recover a sale that was never uploaded if its register is also lost.
- Phase 7H pairing, encrypted branch backups, conflict review and existing local data stay in place. The older loopback setup below is for development. Use **host** with the deployment guide for the HTTPS service.

Run `npm test` and `python tests/deployment.py` locally with Node 24, Python 3 and OpenSSL. The latter tests the extracted package with private TLS, concurrent clients, interrupted uploads, restart and restoration. After building, run `python tests/cloud.py`, `python tests/branches.py`, `python tests/trading_day.py --browser-crash` and `python tests/trading_day.py` with the browser test dependencies. These simulations use disposable data. Physical TEST hardware, hosting, storage isolation and network performance still require an on-site trial.

## Phase 7H · Cloud delivery and branch recovery

**0.7.7-test.1 · TEST only.** A shop can move its paired registers from the
Phase 7G shared folder to an owner-controlled relay. The Windows installer
contains the client. The relay is a separate Node 24 service. This repository
does not provision hosting or send records to a default service.

### Prepare the TEST relay

Use disposable records. Give each shop a separate relay database on a private
persistent disk. Keep it outside the app, any web root and source control.
Run these commands with Node 24 and a restricted service account. The parent
directory must exist. Set the same database path for every command.

```sh
export SOLEDESK_RELAY_DB=/var/lib/soledesk-test/shop.sqlite
export SOLEDESK_ORIGINS=http://127.0.0.1:48761
node scripts/relay.mjs serve
```

The service listens on 127.0.0.1 port 48769 by default. Set PORT to override.
For separate PCs use a dedicated HTTPS origin with a trusted certificate and
a reverse proxy to this loopback service. Forward /v1/ including OPTIONS,
Authorization, response headers and status codes. Disable caching, credential
logging and redirects. Apply request limits at the proxy. A packet or backup
can be up to 64 MiB and the combined upload up to 128 MiB. Allow only the
actual register origins in SOLEDESK_ORIGINS, comma-separated without spaces.
The Evaluation counter uses the origin above. The licensed TEST counter
uses port 48762 and still needs its own device licence.

For Windows, set SOLEDESK_TEST_RELAY to the **exact relay origin** without a
trailing slash in the launch environment **before loading this release**.
The offline app caches its content policy. A missing or invalid value leaves
the counter restricted to local resources. Do not clear a shop profile if
access is blocked. For a web installation, allow that same origin in the
host's connect-src policy. Plain HTTP is for loopback testing only.

### Activate a paired shop

1. Pair all branches using Phase 7G first. Check the last folder delivery on
   both ends. Close shifts, finish baskets and create a separate recovery key
   and verified local backup on **each** register. Retain the original profiles.
2. Open **Settings → Branches & Stores → Set up cloud**. Give the administrator
   the displayed register ID. On the relay host, run
   `node scripts/relay.mjs register REGISTER_ID`. Transfer the one-use ticket
   privately to that register's owner. Never give the relay your recovery key.
3. Enter the trusted relay URL, ticket and owner PIN. Enable each register and
   check **Cloud backup** and the revision. Leave the shop idle until every
   branch has uploaded and received data. Keep the main register open for
   delivery between outlets. The cloud group has fixed membership in this
   build. Switching back to folder delivery or adding devices to an existing
   cloud group is unsupported except through replacement.
4. The unlocked app checks between baskets every 30 seconds and on reconnect.
   **Sync now** runs the same checks. Local changes remain on this register
   until uploaded. Review the displayed revision and time before closing.
   A completed upload confirms relay storage, not receipt by another branch.
   Local backups continue independently. Keep the earlier key when rotating
   recovery credentials until the new cloud backup has been confirmed.

### Replace a device or recover a branch

- Stop using the original device. When possible, finish payments, close shifts
  and sync first. Check **Replace this register** for the ID. The administrator
  runs `node scripts/relay.mjs list` to verify the ID, revision and upload time.
  Retain a private mapping of IDs to branches in case a device is lost.
- After confirming the target, run `node scripts/relay.mjs replace REGISTER_ID`.
  This immediately revokes the old credential and prints a one-use replacement
  ticket. An offline device only learns of revocation on contact. Keep it out
  of service. Reconcile any later paper receipts, unsent sales, payments and
  physical stock separately. The relay cannot recover data it never received.
- On an empty replacement profile, choose **Recover an existing shop → Cloud
  backup**. Enter the relay URL, replacement ticket and the recovery key for
  that register's latest upload. Verify branch, date, totals, open shifts and
  held baskets. Set a new owner and PIN. Confirm the old device is stopped.
  If activation is interrupted, retry from that same profile. Recreate staff,
  verify local payment settings and licensing, issue a new recovery key and
  verify backup and sync before trading.
- The relay keeps one latest encrypted snapshot per register and one cumulative
  encrypted delivery per direction. The backup includes branch checkpoints
  and protected channel material. Staff PINs, relay access tokens and original
  private identities stay out of the backup. The relay sees routing IDs, sizes,
  revisions and timestamps. Protect and back up the relay database with its
  transaction log. Never rewind a live relay or clone an active profile.
  Standalone file recovery remains available for unlinked shops. A linked file
  alone cannot authorize a competing writer.

### Resolve conflicting updates

Exact repeats do not post twice. Failed authentication or incomplete delivery
leaves the local checkpoint unchanged. Check relay health and the sending
device. Business conflicts appear under **Held deliveries** with their source,
revision and reason. Other branches and local backups can continue. Check the
original stock records and invoices, correct the cause at the source and sync
again. On the receiving register use **Review latest upload** and the owner PIN.
Compare the revision, document counts, stock and points. Approve only the
verified update. Any intervening revision requires a new review. Both the hold
and resolution are recorded in the audit log. Unresolved invoice discrepancies
remain held for investigation. There is no forced overwrite of financial records.

Run `npm test` for relay, conflict and recovery checks. After `npm run build`,
`python tests/cloud.py` exercises three isolated browser profiles against a
temporary loopback service. With the packaged Linux test harness, run
`SOLE_EMBEDDED=1 python tests/cloud.py` to exercise the embedded content policy.
Before a real trial validate HTTPS hosting, slow networks, power interruption,
replacement and reconciliation across physical TEST devices.

## Phase 7G · Linked branches and offline transfers

**0.7.6-test.1 · Disposable TEST shops only.** Use one selling register per branch.
The main register relays changes through a private folder that the owner shares
between devices. Keep local copies of the files available offline. Folder delivery
depends on your file sync service. A successful folder check means SoleDesk
checked the local folder. Check the receiving register before relying on a change.

### Link an outlet

1. Back up each register. Keep all profiles on this version. In **Settings →
   Branches & Stores**, add an empty branch with a unique code and receipt prefix.
   Close shifts and finish baskets. The current register becomes the main one.
   Linking fixes each device to one branch. Use a fresh outlet profile with its
   own owner PIN. Existing stores with independent histories cannot be combined.
2. On both registers, open **Connect registers**. Verify the codes directly
   with the other owner. On the main register choose the new branch, enter
   the outlet code and owner PIN, then select the private shared folder. When
   the file arrives, join on the outlet with the main code and the same folder.
   Use desktop Edge or Chrome. All outlets use the same folder as the main.
3. Check the branch name and quantities on each register. Configure staff and
   LankaQR separately on each device. In **Inventory**, look up a SKU, barcode
   or size to see the last known quantities by branch.
4. Use **New Transfer** as a manager at the source. Dispatch deducts units
   there. After the goods and slip arrive, check the quantities and select
   **Receive** at the destination once. The main register relays outlet-to-outlet
   slips. Reverse a linked shipment by receiving it and sending a new transfer
   back. This prevents a cancellation racing an offline receipt.

### Working offline

- The unlocked register checks between baskets every 30 seconds, on reconnect
  and through **Sync now**. Keep the main register open for delivery to other
  outlets. Reconnect the folder from **Connect registers** if access expires.
  A recent check can still show older data from another device.
- A branch owns its own stock and sales. The main register manages products,
  prices, offers, existing customer profiles and marketing permissions. Changes
  such as stopping an offer reach offline outlets on their next successful sync.
  New customers, purchase history, returns and point earnings travel between
  branches. Profiles created offline with the same phone stay separate and
  show a warning. Verify the customer and correct contact details at the main.
- Redeem points, extend customer credit and record repayments at the main
  register. A reversal of points already spent offsets future earnings. Process
  exchanges, voids and warranty cases at the selling branch. Store vouchers,
  warranty notes, staff, shifts, suppliers, purchasing, stock movements and
  expenses stay local. Check each branch's reports for complete expenses.
- Each direction uses a separate encrypted cumulative file (64 MiB maximum).
  The owner must verify register codes before pairing. Private keys stay on
  the device. Each linked device can read shared customer and sales data.
  Restrict access to the profiles and folder. Keep backup files separate.
- The register saves each accepted revision together with the affected records.
  An identical delivery is skipped. Older files, conflicting receipts and
  invalid totals trigger review. Keep both profiles and copies of conflicting
  files. Check the folder provider before retrying. Never clone a live profile,
  edit sync files or enter a sale again to force delivery.
- **Folder-only recovery is limited.** Keep the original profiles. Independent
  backup restoration is blocked to prevent a second writer or a rewind.
  For coordinated replacement, enable Phase 7H before a device is lost.
  Unlinking and merging existing outlets remain unsupported. Do not downgrade a linked shop.

Run `npm test` for reconciliation and fault checks. After `npm run build`,
run `python tests/branches.py` with Playwright and Chromium for the offline
two-profile drill. It copies encrypted files between isolated browser folders.
Validate real folder permissions, delayed delivery, restart and hardware on
separate TEST devices before considering a live trial.

## Phase 7F · Customers, loyalty and promotions

**0.7.5-test.1 · TEST only.** These tools use the shop data on this register.
Existing invoices, point balances, payments and stock stay in place. Keep a
verified backup before updating. Use this version on every counter that
handles the new fields. Older versions cannot enforce these offer and consent
rules. Recheck consent after restoring an older backup.

### Serve a returning customer

- Open **Customers → Edit**. Keep the exact box label (for example UK 6½,
  US W 8 or 7/8) alongside any known EU size, width and style preferences.
  Purchase history shows bought and returned items, replacements and points.
- Every saved customer starts as a Member. TEST thresholds are Rs. 25,000 for
  Silver and Rs. 75,000 for Gold in lifetime spend. Returns and voids can
  lower the tier. Using points does not directly demote a customer. Existing
  shop rules for earning and redeeming points still apply.
- A manager can set a credit limit and 0–365 credit days. Zero days means due
  on the invoice day. Blank terms leave new invoices undated. Previously
  issued invoices keep their original terms. **Overdue accounts** appears
  after the due day in the shop timezone. Reminders are on screen only.
  The list estimates unpaid amounts by subtracting invoice return offsets
  and applying customer payments oldest first. It flags unreconciled accounts
  for review and never changes the ledger.

### Run an offer

A manager opens **Customers → Promotions**, chooses the dates, percentage
and minimum tier, then publishes the offer across this register's branches.
Dates include both endpoints in the shop timezone (default Asia/Colombo).
In **Register**, select an eligible offer before taking payment. It replaces
any basket discount. Select points afterwards if needed. The cashier approval
limit still applies. Stopping an offer blocks new payments, including held
baskets. A payment already in progress uses its saved start time. The sale
retains the offer and its original discount for receipt and exchange review.

WhatsApp offers start off. Record explicit consent for the phone number in
**Edit**. Changing the number clears the checkbox. Duplicate numbers block
marketing. Only a manager can preview a current eligible offer and open
the draft in WhatsApp for review. Sending requires a separate action there.
Clear consent immediately for STOP replies. SoleDesk does not read replies
or broadcast messages. Receipt sharing is separate.

### Handle problems with a pair

Open **Customers → Purchase History → Exchange or warranty**, or find any
receipt in **Exchanges**. Record a fault under **Warranty claims** after
checking the shop's policy. There can be one open case per original receipt
line. Filter receipts by open warranties. Managers can record a repair,
decline or close the case with a note. Use the normal exchange workflow for
all replacements, refunds and stock adjustments, then record the exchange
number when closing the case. A case update alone has no financial effect.

Run `npm test` for the automated suite. After `npm run build`, use
`python tests/trading_day.py --customers` for the offline Chromium drill
using the same prerequisites as the trading-day test. It intercepts the
WhatsApp draft locally and checks the link without contacting a customer.

## Phase 7E · Stock and purchasing

**0.7.4-test.1 · TEST only.** Manager tools use the local shop database.
No re-import, migration of stock balances or relabelling is required.
Keep a verified shop backup before live stock work.

### Decide what to buy

Open **Inventory → Stock planner**. Select 30, 60 or 90 calendar days in the
shop time zone (default Asia/Colombo) and 7–60 days of extra stock cover.
Choose a style or supplier before comparing **By size** and **By colour**.
Labels such as UK 6½, UK 7/8 and EU 42⅔ stay separate. Quantities are pairs
for footwear and units for other products.

- Sales include replacement pairs. Returns reduce demand on the return date.
  Voids are excluded. Fast moving means at least one net unit per week on
  average. Dead stock has units on hand but no sales or recorded additions
  during the period, excluding styles created in that period.
- Daily demand is positive net units divided by days. The low-stock level
  is the larger of the SKU reorder point and projected sales during supplier
  lead time, rounded up. Unknown lead times use seven days.
- When on-hand plus outstanding orders and inbound transfers is at or below
  this level, the suggestion fills lead time plus extra cover, to at least
  one unit above the low-stock level. Flagged and dead stock have no
  automatic suggestion. Check seasonal needs, supply delays and stockouts.
  Older records without a branch are excluded at multi-branch shops.
- Filter to one supplier and choose **Review reorder**. Check every quantity
  and LKR cost. Issuing an order records it locally. Export the order CSV
  to share with the supplier. No order or payment is sent automatically.

### Receive, label and count

Use **Suppliers → New PO** to search the full active catalogue. Set agreed
unit costs on the PO. Receiving uses these costs for supplier balances and
leaves catalogue costs intact. Choose **Receive Shipment**, enter the
supplier's delivery reference and accepted quantities, then review and
post. Use a distinct reference for each partial delivery. Cancel only
unreceived orders. Supplier payments remain in the owner dashboard.

In **Labels**, load an individual receipt, scan a code, or choose one label
per stocked SKU or unit on hand. Check box sizes and optional selling prices.
Print each batch separately (50 roll labels or 54 A4 labels per batch).

For a **Stock count**, pause stock movements and count at the active branch.
A scan followed by Enter increments the counted quantity. A blank leaves
the SKU unchanged. Zero explicitly records an empty shelf. Unposted work
stays on this screen only. Export a preview before leaving. Review differences,
give a reason and post once. Download the posted CSV for the original and
counted quantities, signed differences and estimated value at catalogue cost.

**Bulk edit** changes selected styles across branches. Preview brand, supplier,
cost, fixed or percentage selling prices and per-SKU reorder points. Blank
fields, stock, price overrides, held baskets and old invoices are preserved.
Finish or hold any live basket before posting counts or bulk edits.

Run `npm test` for planning, permissions, receipts and transaction failures.
After `npm run pack:windows`, run `python tests/inventory.py` to exercise the
embedded offline counter with disposable data.

## Phase 7D · Cashier and customer experience

**0.7.3-test.1 · TEST only.** The English register uses the current branch,
shop currency and existing stock records. No stock conversion or import is required.

1. Choose **Open shift** on the register and enter the actual starting cash.
2. Press **F2** to search. Combine terms such as `runner grey EU 42 wide` or
   `navy UK 6.5`. Sizes refer to the box label, not the approximate guide.
   **In stock** limits results to available matches. Enter opens the size
   picker for a single style. Check the highlighted pair before tapping it.
   An exact, unambiguous SKU or barcode adds the pair directly.
3. Use **View Basket** on smaller screens. **F8** holds a basket and **F9**
   opens payment. For a single cash payment, enter the cash received, check
   the change and select **Cash received · Finish sale** only after receiving it.
   For split payments, add each confirmed payment line and complete the sale.
4. If saving fails, keep the window open and retry the save. After an
   interruption, check the drawer, terminal and invoices before recording
   money already received. Never collect it again.
5. Check change, print the receipt or open a WhatsApp draft. Verify the
   customer and send it manually. **New Sale** returns to a clear search.

The **Owner dashboard** links to shifts, stock, customer balances and suppliers.
Check the branch shown on each action. Customer balances span branches.

Run `npm test` for search, checkout and payment recovery checks. After
`npm run build`, use `python tests/trading_day.py --counter` for the offline
screen-size and cashier drill with the same dependencies as the trading-day test.

## Phase 7C · Owner dashboard and accounts

**TEST only.** Sign in as the shop owner. Open **Owner dashboard** and choose
a day, calendar month, calendar year or inclusive custom range. The date picks
the containing month or year. Sales, adjustments and repayments use their
own timestamps in the configured shop time zone. An expense uses its entered
business date. The branch selector filters reports. New entries always belong
to the active branch shown above the dashboard.

### Reading profit

Sales excluding VAT less the saved cost of goods sold gives gross profit.
Subtract posted operating expenses to get the dashboard's net profit before
SSCL and income tax. The estimate after SSCL uses saved levy amounts. Margins
use sales excluding VAT and appear only when this amount is positive. Missing
historical costs or taxes can make totals unavailable. The chart shows periods
with activity, grouped by month for ranges longer than 32 days.

Use **Add expense** for paid operating costs. Enter the expense amount to
recognize, including only the taxes your accountant treats as a cost. The app
does not calculate input tax, accruals, depreciation or income tax. Avoid
entering inventory purchases, supplier settlements or drawer transfers as
expenses. Only posted costs appear. Verify completeness before relying on a
period report.

### Payments and corrections

- **Customer balances** shows the current account across all branches. The
  activity list follows the selected dates and branch. Customer repayments
  reduce debt without adding revenue. Use Customers to record a repayment.
- **Supplier balances** shows current received quantities at saved purchase
  order costs less recorded payments. An order alone adds no liability. For
  older received orders, check the supplier statement and confirm the amount
  already paid, including zero when appropriate. Pending orders stay outside
  confirmed totals. Opening amounts create no new cash flow. Record payments
  for received goods against the specific order at its branch.
- Cash drawer entries need today's open shift and sufficient expected cash.
  They include the cash movement automatically. Avoid a second cash drop.
  Other methods record an external transaction you have already made.
- Use **Journal → Reverse** with a reason to correct a mistake. The correction
  is dated today. Restore any drawer cash first. Reverse linked payments before
  reversing an opening confirmation. Original entries and closed drawer counts
  remain in history. The business journal is part of the existing append-only
  audit records in the local register and its protected backups.

### Accountant exports

Export profit and loss, sales and VAT with signed item costs and gross profit,
the business journal, customer activity, and current customer and supplier
balances as separate CSV files. Dates on sales events are UTC. Balance files
show the time of export. Operating expenses and payments appear as positive
amounts in the business journal with reversals negative. Expense category
lines break down the expense total. Avoid summing them twice. Keep these files
private. The protected register backup remains the recovery source.

For the offline owner workflow run `python3 tests/trading_day.py --business`
after building, using the same browser dependencies as the trading-day drill.

## Phase 7B · Financial review and returns

**TEST only.** Use a disposable shop for trials. Keep a verified protected
backup before any upgrade. This change adds optional fields to future invoices
and exchanges. It runs no historical repricing, tax backfill or balance repair.
Backup verification still compares the original nonvoid invoice total before
returns, so older backup summaries keep their meaning.

- **Returns and swaps.** Select one remaining unit per invoice line. The refund
  uses the original discounted amount and its VAT. Remainder cents go to the
  first units. New replacements use the current selling price including any SKU
  override, with VAT added only in exclusive mode. Damaged units kept out of
  stock retain their original cost in the profit calculation.
- **Customer accounts.** Before paying out or issuing a voucher, a net refund
  reduces outstanding customer debt up to the original invoice credit less
  earlier offsets. Repayments are customer-wide and have no invoice allocation.
  Verify the displayed split with the customer. Only the residual goes to the
  selected payment method. Returns, stock, account, points and vouchers save
  together. Complete external refunds with the provider and record its reference.
  SoleDesk does not initiate provider transfers or fetch settlement statements.
- **Reports → Sales Analytics.** Net sales equal nonvoid original invoice totals
  after discounts, minus returns, plus replacements, including recorded VAT.
  Repayments affect collections separately. Compare provider totals before fees
  under **Compare provider statements**. The comparison is temporary. Select a
  shift in **Cash Shift & Z-Report** for payment details and a shift CSV. Count
  physical cash against float plus drawer adjustments and net cash activity.
  Review a flagged difference against source records before using the totals.
- **History and export.** Branch and shift reports use each event’s location and
  shift. Invoice searches follow the original sale and all linked adjustments.
  Unassigned events appear under All Branches. Sum the CSV **Grand Total**
  column for signed sales and **Account repayment** separately for collections.
  Voids retain the original invoice amount for reference and contribute zero.
- **Legacy records.** Reprints use saved seller, currency, rate and invoice
  details where available. An old replacement without VAT details leaves net
  VAT unavailable. Missing historical costs or SSCL estimates stay unknown.
  Check receipts flagged for review against the original paperwork. Conflicting
  totals or return quantities block further returns on that invoice. Get local
  accounting approval for configured rates, invoice requirements, credit notes
  and reporting before commercial use.

## Phase 7A · Inventory integrity for Sri Lankan footwear shops

**TEST only.** Keep a verified external backup before upgrading. Close other
register windows. After updating, open Inventory and expand **Stock review
needed** if present. Compare flagged styles, labels, purchase records and
receipts with a physical count in each branch. Keep affected pairs off sale
until reconciled. A previously overwritten variant may have no surviving
quantity. This version does not infer that quantity, change old IDs or rewrite
historical records. A clean review cannot detect every past counting error.

- Choose the size system printed on the box (EU, UK, US M or US W). Enter one
  comma-separated size list per product. Examples include `42, 42.5, 42 2/3`
  and `6, 6½, 7/8`. A combined size such as `7/8` is one variant. A comma
  separates sizes and a dot is the decimal point. A size marked ≈ is an
  approximate guide for a known EU table row. Confirm fit against the brand.
- Enter actual prices in the configured currency (LKR for a new local shop).
  Opening quantity applies **to every SKU in the active branch only**.
  Leave it at zero for uneven quantities, then post counted adjustments or
  receive a purchase order. Check the pair total before creating the product.
- New products use independent IDs. The prefix is unique across active and
  archived styles. Blank prefixes are suggested automatically. Similar colour
  codes in a single product get distinct suffixes. Conflicts with existing
  SKUs or barcodes stop the entire save. Generated codes are for internal use.
- Use Edit for product details and prices. Use Archive and Restore to take
  products off the register or bring them back. Existing variants, barcodes,
  branch quantities and movements stay in place. Do not reuse retired labels.

Run `npm test` for the regression cases and storage failure drill. After
`npm run pack:windows`, run `python tests/inventory.py` with Python Playwright
and Chromium to test the embedded offline counter with a disposable shop.

## Phase 6 · Windows commercial preparation

**Windows TEST builds are for internal tests only.** See the [Windows setup guide and
release review](windows/README.md) for the per-user installer, offline startup,
publisher configuration, example pricing and data-preserving removal.
The CI evaluation artifact uses a disposable TEST signature and cannot issue or
activate licenses. A licensed package requires the TEST publisher’s public key.

## Key Features

- **Counter Checkout**: Fast search, USB HID keyboard-wedge barcode scanning, size/width matrix picker, held/parked sales, split tenders (`CASH`, `CARD`, `LankaQR`, `Koko`, `Mintpay`, `BANK_TRANSFER`, `CREDIT`, `STORE_CREDIT`), manager-gated discounts, and keyboard shortcuts (`F2` search, `F8` hold, `F9` charge).
- **Inventory & Multi-Branch**: Footwear size/width matrix + non-footwear variants (`BAG`, `ACCESSORY`, `APPAREL`, `OTHER`), per-branch stock tracking (`branchStock`), inter-branch stock transfers, reorder alerts, and Code-128B barcode box labels (`50×30`, `60×40`, `A4`).
- **Exchanges, Store Credit & Loyalty**: Size swaps, damaged-return quarantine, store credit notes, loyalty earning/redemption, and customer credit accounts with repayment ledger.
- **Shifts, Reports & Exports**: Opening float, cash in/out adjustments, denomination counting, Z-report expected cash reconciliation (including cash credit repayments), and UTF-8 BOM CSV exports for spreadsheet review.
- **Offline Storage & Security**:
  - Per-collection IndexedDB (`DB_VERSION = 3`) with atomic dirty-diff writes and automatic migration from legacy v2 snapshots.
  - Local PBKDF2-SHA256 staff PINs with independent random salts and 600,000 iterations. Five failed attempts trigger a 30-second pause that survives reloading. Sign-in limits apply per account. Manager and owner approval prompts share one limit.
  - Persisted monotonic document counters per store/type.
- **Protected backups** use an owner-selected folder, rotating encrypted files,
  readback verification, restore previews, one local undo copy and owner PIN recovery.

## TEST branch • Local register validation

Use a disposable shop on HTTPS or localhost with a current Edge or Chrome browser.
Close older builds before testing. This version uses Web Locks for one register window
per origin and browser profile. Use Phase 7G pairing for separate branches.
Never operate multiple profiles against a single branch.

- Checkout waits for IndexedDB to commit the invoice, counter, stock, movements,
  balances, credit redemptions, audit entry and sync queue together. Voids, returns,
  repayments, parked baskets and shift operations also wait for the local commit.
- Open a shift in **Reports** before payment, returns or account repayments. Close
  the shift only after reconciling cash, refunds and external payment records.
- **Charge** saves the basket before showing payment options. Tender lines stay
  in memory until checkout commits. Use **Hold** for an unfinished basket before
  that point. Returning to the basket deliberately cancels payment recovery.
- If saving fails, keep the payment screen open and retry the save without taking
  money again. After an interruption, sign in. **Check interrupted payment** means
  this register still has the pending basket. Check cash and the terminal, then
  choose **Review payment** and record the verified amounts once. If the sale
  already committed, use **Invoices** to reprint it. Stop and reconcile unclear
  charges or restored backups before continuing. SoleDesk records external
  payments and cannot verify or reverse them with the provider.
- On wake, let the register check local storage. If prompted, keep the window open
  and retry. A different stored revision blocks further writes in the stale window.
- If the database cannot open, keep site data intact and retry. Only an empty database
  opens registration. No sample transactions or users are loaded. The revision check prevents a
  stale writer using this build from replacing a more recent local transaction.
- The test suite simulates storage failures, stale writes, concurrent windows and restart.
  Before a live pilot, repeat checkout and recovery on actual hardware, including sleep
  and power interruption. The pilot keeps the local outbox for compatibility.
  Firestore stays disabled. Phase 7H uploads require explicit relay setup.

## Registering a shop on TEST

1. Open a fresh browser profile on the counter. Enter the shop name, owner name and
   a private 6–8 digit PIN twice. The shop opens only after local storage saves it.
2. Review the main branch, tax settings and receipt details in **Settings**.
   New shops start in LKR with simplified receipts, 0% default tax and SSCL off.
   LankaQR starts disabled. Confirm merchant and bank details before testing it.
3. In **Settings → Staff**, add a cashier or manager with a unique PIN.
   The owner must confirm staff changes and restores with the current owner PIN.
   Add products in **Inventory**, then open the shift in **Reports**.
4. Lock the counter before handing it over. Each staff member signs in with a PIN.
   Assigned cashiers sign in at their branch. Managers can change branches, manage
   suppliers and approve sensitive actions. Only the owner can open Settings.

### Existing profiles and recovery limits

- Before testing an upgrade, back up the existing shop and confirm the owner has
  a personal manager PIN. The original configured manager is recognized as owner.
  Where that account is absent, only a single eligible manager can be inferred.
  Unchanged starter PINs are disabled. Earlier personal PINs upgrade their stored
  verifier at sign-in. Use a new 6–8 digit PIN when editing credentials.
- Preserve older profiles with only starter accounts or unclear ownership.
  Recovery requires prior enrollment. There is no default reset PIN.
- Keep legacy JSON backups private. They lack authenticated shop identity and
  cannot be restored by this build. Make a protected backup from the original
  register before testing a move. Earlier JSON files may include PIN verifiers.
- PIN checks control access in the app on a trusted counter. Anyone with direct
  access to the browser database can read or change local data. Restrict OS access.

## Protecting the counter

1. Sign in as the owner and select **Open backups** or **Settings → Windows App & Backups**.
   Select **Create recovery key**. Store all eight groups of characters separately
   from the backup files, confirm the last group and enter your owner PIN.
   Anyone with the key and a backup can read the shop data. Never send the key to support.
2. Select **Choose backup folder** and grant read/write access to a dedicated
   synced folder or external drive. Check **Last verified in folder**. This is
   local readback verification. Check the remote copy with the sync provider.
   A folder on the same disk alone leaves the shop exposed to loss of that disk.
3. Once enrolled and connected, the app saves after local commits, combining
   changes for roughly 1.5 seconds. It also runs on startup and tries to flush
   when hidden. It cannot run while closed. An interrupted or offline backup
   can lag behind the register. Before closing, use **Back up now** and check
   the verified time. Reconnect if folder permissions expire. Backup failure
   leaves local billing available.
4. Each folder selection and key starts a series of seven rotating snapshots.
   These are the latest writes, not seven days of history. Use **Download encrypted
   backup** for a separate archive or where folder access is unsupported. Manual
   downloads do not advance the verified folder time. Keep the newest working
   file and its matching key. The current file size limit is 64 MiB.

Backups use AES-256-GCM with a fresh random IV and a random 256-bit recovery key.
The browser keeps a non-exportable encryption key and a separate reset verifier.
The encrypted payload contains business records including historical staff names
on invoices and audits. It excludes login accounts, PIN verifiers and recovery
credentials. Local IndexedDB records remain accessible to the device user.

## Recovery drill on disposable data

- **Forgotten owner PIN** — Choose **Forgot owner PIN?** on the lock screen.
  Use the saved key and a new PIN. The reset is rate-limited and single-use
  on this register. Sign in and issue a new key immediately. The previous key
  continues to decrypt files made with it. Keep it for those files.
- **Existing register** — Hold the basket. In Backups, select a file from the
  current key series. Check the shop, date, invoice count, sales and stock before
  authorizing replacement with the current owner PIN. This replaces later records.
  The app checks file authentication, shop ID, all collections, unique IDs, invoice
  and payment totals, balances and stock. It preserves local staff and the highest
  document counters. The replacement and encrypted pre-restore copy commit
  together after transactional readback. The register then locks. To reverse it,
  sign in and select **Review undo copy**. Each replacement updates the undo copy.
- **Replacement counter** — Stop using the old counter first. On a fresh profile
  select **Recover an existing shop** before creating a shop. Provide the latest
  protected file and its original key. Check the preview, create a new owner and
  sign in. Issue a fresh key, reconnect the folder and add staff. Verify invoice
  numbers, stock, customer balances, shifts and any payments since the backup
  before trading. A fresh profile cannot detect newer records on another device.
- **Missing key or unreadable database** — Keep the original profile and backups.
  If the owner can still sign in, issue a replacement key and verify a new file.
  Without the matching key there is no fallback to decrypt a protected backup.

## Development

Use Node.js 24.12 or later and npm.

```bash
npm install
npm run dev
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server on port 3000 |
| `npm run lint` | Run strict TypeScript typecheck (`tsc --noEmit`) |
| `npm test` | Run domain, database and simulated register UI tests |
| `npm run lint:rules` | Lint `firestore.rules` with Firebase security rules ESLint plugin |
| `npm run build` | Build production bundle and PWA service worker to `dist/` |
| `npm run preview` | Preview the production build locally |

## Phase 5A • Install and update a Windows TEST counter

### First installation

1. Use the shop’s dedicated HTTPS address in a normal Edge or Chrome profile on
   one Windows counter. Keep the address, browser and profile the same. A
   different profile or origin has a separate database. If an existing shop
   unexpectedly sees setup, stop and check the profile before entering anything.
2. Register or sign in as the owner. Open **Settings → Windows App & Backups**.
   Note the version and wait for **Offline files verified**. Create the recovery
   key, keep it separately and choose a dedicated backup folder.
3. Select **Install SoleDesk** or the browser’s install action. Open the installed
   shortcut, sign in and check the shop name. Test a normal offline restart
   before the first shift. Keep site data when removing the shortcut.
4. For the first upgrade from Phase 4, close the shift, verify a backup away
   from this device and retain the earlier build before publishing. With the
   counter online, open the existing address, then close all SoleDesk windows.
   Allow the browser to finish installing the loader. Reopen and verify the
   version on the locked screen. If there is no version, allow more time with
   every counter window closed and check again. Keep the counter out of use
   until the version and records match. The first managed version establishes
   the baseline. There is no in-app rollback to an unmanaged Phase 4 build.

### Owner update and rollback

- Open **Settings → Windows App & Backups → Check for updates**. The current
  release stays selected during discovery. Finish payments, finish or hold
  the basket and close all shifts before changing versions.
- Choose **Update to …** and confirm the owner PIN. Both update and rollback
  require a newly written and verified folder backup at the current database
  revision. An unavailable folder blocks the switch. Confirm off-site sync
  independently. Keep the window open during verification.
- The app checks the artifact hashes, cached files, app pages, shop identity
  and revision. The selected version changes only after the trial opens the
  existing register and mounts the sign-in screen. An interrupted trial leaves
  the prior version selected. Reopen the normal shortcut if the window closed.
  A stalled trial has a 30-second startup timer.
- Verify the version, last invoice and stock before opening another shift.
  **Roll back to …** uses the previous compatible cached app, including offline
  when the backup folder remains writable. It keeps the live ledger, staff,
  balances and receipt numbers, including transactions after the update.
  A successful rollback consumes that rollback slot. Shop data restoration
  uses the separate backup recovery controls. Never clear site data to roll back.

### Build and test the update path

Use `npm run build` to produce the complete `dist/` directory, including
`release.json`. Publish one complete build at the root of a dedicated HTTPS
origin. Keep `sw.js`, the HTML, release metadata and web manifest revalidatable.
Only serve artifacts from a trusted publisher. File hashes check completeness
and consistency with that origin. For Windows packaging and TEST signatures see the separate
[installer guide](windows/README.md).

Use a new, increasing `x.y.z-test.n` version for each published TEST build.
Never republish different bytes under one version. The browser manages the
small loader separately from the app. Keep its cache protocol compatible.
Database, schema and protocol changes require a separate migration plan.
Use a different origin for the development server. Never run it against a
shop profile.

The browser drill below uses two local builds, temporary browser storage,
synthetic payments and a substitute for the system folder picker. It also
checks that a damaged download, failed backup and unbootable release leave
the working app available. Use Node 24 and Python Playwright in a temporary
checkout. The shell example leaves the baseline build in `dist/`.

```bash
npm ci
python -m pip install playwright
python -m playwright install chromium
test_dir=$(mktemp -d)
SOLEDESK_VERSION=0.6.0-test.2 npm run build
cp -R dist "$test_dir/new"
SOLEDESK_VERSION=0.7.0-test.1 npm run build
python tests/updates.py dist "$test_dir/new"
```

## Phase 5C • Publisher dashboard

Run the dashboard only on the authorized publisher computer. It manages TEST
subscriptions for single-counter shops and uses the same issuer vault as the
Phase 5B commands. A shop receives only its licensed app and the relevant
handover files. The dashboard, owner contact directory and signing key stay
on the publisher computer.

### Open the dashboard

1. Use the TEST checkout and Node 24. On Windows, double-click
   `SoleDesk-Admin.cmd`. Alternatively, use `npm run admin` and open the
   private address shown in the terminal. Keep that window open. The local
   server listens only on this computer. Never share the link or expose the
   server on a network.
2. If you used Phase 5B, use the same Windows account and vault location.
   For a custom location set `SOLEDESK_ISSUER_HOME` before starting the
   dashboard. Existing shops appear by ID. Use **Edit details** to give
   them recognizable names and optionally add owner contact information.
3. If setup appears unexpectedly, stop and locate the existing vault. For a
   new TEST publisher choose **Set up new issuer** once. Keep the private
   folder on an encrypted drive with restricted access. Back up the entire
   folder after setup and every change. Contact details are stored there
   in plain text alongside the existing issuer records.
4. Prepare the licensed shop build as described in Phase 5B. Skip `init`
   if you created the issuer in the dashboard. The standard evaluation
   build cannot generate activation requests.
5. Choose **End session** when done. The publisher service also stops after
   30 minutes without an authenticated request. Use a locked, private OS
   account. Anyone with the running session can issue licenses.

### Onboard a customer

- Ask the owner to register the shop on its counter, create an owner recovery
  key, save a protected backup and use **Settings → License** to export a
  request. Never collect a shop PIN or backup recovery key.
- Choose **Add shop**, enter the shop name, choose a monthly or annual term
  and select the request. Verify the owner separately and compare the shop ID
  and counter shown on both screens. Payment confirmation is manual.
- Review the term and choose **Issue license** once. Each review expires in
  five minutes. If interrupted, refresh the directory and check the revision
  before retrying. **Download license** resends the existing revision.
- Deliver the license and the private owner transfer file through separate
  channels. Remove temporary downloads after delivery. Retain the vault.
  Ask the owner to install the license, confirm the revision and store the
  transfer file off the counter. **Confirm installation** records the
  owner's report and closes that transfer download. Complete this step
  before issuing the next revision.

### Manage subscriptions and device moves

Search by name, contact, counter or ID. **Renewals due** includes shops
within 14 days of term end, in grace or expired. The directory shows the
publisher's latest issued terms. Offline installation requires confirmation
from the owner. Use **Refresh** after changes in another session.

Use **Manage** to renew, schedule cancellation, resume or replace a device.
Obtain a fresh signed request for every change. For replacement, use the new
counter's request after restoring the existing shop and obtain the current
owner transfer file. Confirm that the old counter is out of service. Deliver
the rotated transfer file privately and install **Old device retirement** on
the previous counter when accessible. Disconnected devices cannot be retired
remotely. Check **Subscription history** for signed revisions.

Run `npm test` for the publisher service tests. The Chromium drill in
`python tests/licensing.py` creates a temporary publisher and two shop
profiles, transfers the actual files through the dashboard and verifies
the offline app, renewals, recovery, retirement and handover.

## Phase 5B • Offline shop subscriptions

One shop subscription covers one browser profile. The publisher verifies the owner
and payment separately, then issues a signed file. The app checks this file offline.
There is no automatic debit, hosted account service or remote switch for an offline PC.

### Prepare a licensed TEST build

Use Node 24 on the publisher machine. Run `init` once for a new TEST issuer.
Keep the same issuer across all updates and renewals.

```bash
npm ci
npm run license -- init
npm run build:licensed
```

The default vault is `~/.soledesk-test-issuer`. To change it, set
`SOLEDESK_ISSUER_HOME` to a private directory outside the checkout before
initialization. The directory must be new and its parent must exist. The signing
key and owner transfer files are unencrypted on disk. Restrict access to the
publisher account, use encrypted storage and back up the whole vault after
every issue. Use a single authoritative copy. A lost key or stale history can
prevent renewals. Never send the vault to a shop or put it in source control.

Distribute only the signed `dist/` from `npm run build:licensed` through the trusted TEST origin.
Keep the manifest and all assets together. A public-key-only rebuild lacks the publisher signature.
Without a public key the standard build and CI produce an
unrestricted TEST evaluation for new profiles. That build cannot activate a shop.
Use a distinct increasing release number for each distribution. A licensed app
accepts signed updates and rollbacks with the same publisher key. Select an independently delivered public.pem for first enrollment. When switching from
evaluation to managed licensing the old evaluation version is dropped from rollback.

### Activate and manage a shop

1. Register the shop, create the owner recovery key and save a verified backup.
   Open **Settings → License → Download counter request** and confirm the owner PIN.
   Send only the `.solerequest` to the publisher. It carries the shop ID, public
   keys, installed revision and a signature. Keep PINs and recovery keys private.
2. The publisher checks the shop and owner independently, confirms payment for
   paid changes and runs the appropriate command below. Use a fresh request
   after each installation. Substitute the actual request filename.
3. Send the resulting `counter.solelicense` from the printed revision directory
   to the owner. For activation or replacement, deliver `owner.soletransfer`
   separately for private off-counter storage. The transfer file authorizes a
   device change. It cannot decrypt a backup.
4. In **Settings → License**, select the signed license, review the plan and
   date, then approve with the owner PIN. If a delivery fails, resend the latest
   file from the vault. Do not issue another paid term for the same payment.

```bash
npm run license -- list
npm run license -- activate shop.solerequest monthly
npm run license -- renew shop.solerequest annual
npm run license -- cancel shop.solerequest
npm run license -- resume shop.solerequest
```

Both activation and renewal accept `monthly` or `annual`. Early renewal adds
a calendar term to the remaining time. Late renewal starts at issue time.
Dates use Sri Lanka time. Cancellation retains the paid term without grace.
Resume before the term ends or renew afterward. Changes take effect on the
counter when the owner installs the new file.

The TEST defaults are a 30-day trial on a fresh shop, in-app reminders in the
last 14 days and seven days of grace on active paid plans. After expiry, finish
and close the existing shift. Opening another requires renewal. Records, backup
and recovery remain available. If prompted, correct the system clock. A local
time check helps detect accidental clock changes. Offline licensing depends on
the integrity of the browser profile and cannot prevent deliberate local tampering.

### Replace a counter

Stop trading on the old device. Reconcile all payments, close shifts and take
a verified backup if possible. Recover the existing shop in the licensed build
on a fresh profile using the encrypted backup and recovery key. Issue a new
recovery key and export the replacement request. Restored shops get no new
trial and old licenses do not move with a backup.

After verifying the owner and confirming the old counter is out of service,
the publisher uses the latest owner transfer file and the new request.

```bash
npm run license -- replace replacement.solerequest owner.soletransfer --retired
```

Install the new license on the replacement and store the new transfer file.
The subscription keeps its remaining time and cancellation status. The old
transfer file no longer works. If the old profile is available, apply the
generated `retired.solelicense` there. The publisher refuses renewals on the
old device, but a disconnected counter cannot receive retirement automatically.
Keep it out of use. Check restored invoices, stock and balances before reopening.

Run `npm test` for issuer, storage and policy tests. With Python Playwright
and Chromium installed, `python tests/licensing.py` builds a temporary issuer
and exercises offline activation, expiry, renewal and two-profile replacement
using synthetic data.

## Phase 4 counter checks

The normal CI workflow runs the Node suite, type check, rules lint and build.
Run the additional Chromium drill locally from a clean TEST checkout with Node 24,
Python 3.12 and a disposable Python environment.

```bash
npm ci
npm run build
python -m pip install playwright pymupdf pillow zxing-cpp psutil
python -m playwright install chromium
python tests/trading_day.py
python tests/trading_day.py --browser-crash
node tests/device-check.mjs
```

Set `CHROMIUM` to use an existing compatible executable. The drill uses a temporary
profile and loopback server. It loads the production build, registers a sample
shop, adds synthetic inventory and tests keyboard input, print PDFs, offline
reload, split tender, credit repayment, a return and two renderer crashes. It
rasterizes receipt and label barcodes at 203 dpi for independent decoding.
The first drawer should close at Rs. 6,500. The next shift advances the browser
clock eight hours across 96 offline sales, with Rs. 53,000 counted by denomination.
After reopening, check for 100 unique invoices, expected stock and zero variance.
The separate `--browser-crash` run repeats only the first shift. It forcibly
ends the dedicated test Chromium process before and after checkout, then reopens
the temporary profile offline. It stops if it cannot identify exactly one browser
child with the test profile and Playwright pipe.
These are accelerated software checks. They cannot measure print quality, bank
settlement, actual sleep behavior or storage durability during a power loss.

### Physical counter acceptance

Use a disposable TEST profile and synthetic records only. Record device models,
driver, paper width, browser version and results. Keep business profiles closed.

1. Open `build/SoleDesk-Device-Check.html` locally in Edge or Chrome. Print the
   sample slip at actual size with headers and footers off. Check totals, change,
   edges and barcode. Use keyboard mode with an Enter suffix. Expect exactly one
   match per scan before and after normal sleep. The file has no database access.
2. In the TEST app print two copies of one stock label. Check the paper feed,
   scan each copy into one basket and verify quantity two. Cancel one receipt
   print and reprint it from **Invoices**. Check that stock moved only once.
3. Use only a terminal training mode or test account. Compare a split payment,
   a declined payment, change and a refund to terminal records. Never record a
   decline as received. Confirm the cash total on the closing report.
4. Sleep the computer during a split payment. On wake verify the basket, amounts
   and scanner. Check restart before and after saving on disposable data.
   Keep actual power-loss qualification separate and controlled on dedicated
   equipment. Never cut power to a working counter. Check invoice uniqueness,
   stock, customer balance, drawer totals and backup readability after restart.

## TEST deployment scope

Serve the TEST build over HTTPS to disposable registers. The legacy
Firebase client and rules remain in the repository for separate review. This
build does not connect to them. Keep older clients closed during testing.

## Pre-Production Checklist

- Confirm the shop contains only intended accounts, branches and business records.
- Test your physical USB HID barcode scanner and `80mm`/`58mm` receipt or label printer.
- Confirm VAT, SSCL, and IRD Tax Invoice formatting/numbering requirements with your accountant.
- Verify the off-site file, expired permissions, fresh-profile restore and rollback on the intended equipment.
- Visually confirm LankaQR payments in your bank app/SMS before finalizing QR sales (no bank webhook integration is included).

## Notes

- `firebase-applet-config.json` contains public Firebase Web SDK client configuration (access is enforced by `firestore.rules`, not by hiding the client config).
- For silent ESC/POS thermal printing or RJ-11 cash drawer kicks on Windows counters, wrap `dist/` with Tauri 2 or a local print bridge.
