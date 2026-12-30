# SoleDesk — Offline-First Footwear Retail POS

SoleDesk is an offline-first Progressive Web App (PWA) point-of-sale built for footwear and lifestyle retail counters (with Sri Lanka LKR, VAT/SSCL Tax Invoice, LankaQR, Koko/Mintpay, and WhatsApp receipt support).

## Key Features

- **Counter Checkout**: Fast search, USB HID keyboard-wedge barcode scanning, size/width matrix picker, held/parked sales, split tenders (`CASH`, `CARD`, `LankaQR`, `Koko`, `Mintpay`, `BANK_TRANSFER`, `CREDIT`, `STORE_CREDIT`), manager-gated discounts, and keyboard shortcuts (`F2` search, `F8` hold, `F9` charge).
- **Inventory & Multi-Branch**: Footwear size/width matrix + non-footwear variants (`BAG`, `ACCESSORY`, `APPAREL`, `OTHER`), per-branch stock tracking (`branchStock`), inter-branch stock transfers, reorder alerts, and Code-128B barcode box labels (`50×30`, `60×40`, `A4`).
- **Exchanges, Store Credit & Loyalty**: Size swaps, damaged-return quarantine, store credit notes, loyalty earning/redemption, and customer credit accounts with repayment ledger.
- **Shifts, Reports & Exports**: Opening float, cash in/out adjustments, denomination counting, Z-report expected cash reconciliation (including cash credit repayments), and UTF-8 BOM CSV exports for Excel/IRD filing.
- **Offline Storage & Security**:
  - Per-collection IndexedDB (`DB_VERSION = 3`) with atomic dirty-diff writes and automatic migration from legacy v2 snapshots.
  - Local PBKDF2-SHA256 staff PINs with independent random salts and 600,000 iterations. Five failed attempts trigger a 30-second pause that survives reloading. Sign-in limits apply per account. Manager and owner approval prompts share one limit.
  - Persisted monotonic document counters per store/type.
- **Protected backups** use an owner-selected folder, rotating encrypted files,
  readback verification, restore previews, one local undo copy and owner PIN recovery.

## TEST branch • Single-counter validation

Use a disposable shop on HTTPS or localhost with a current Edge or Chrome browser.
Close older builds before testing. This version uses Web Locks for one register window
per origin and browser profile. Separate devices and profiles can still sell the same
stock or issue the same receipt number. Keep multi-counter operation out of this trial.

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
  Firestore login, automatic uploads and cloud merging are disabled in the app.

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

Serve the production build over HTTPS to a disposable single counter. The legacy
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
