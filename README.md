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
- **Cloud Backup & Bidirectional Sync**: Optional Firebase Auth (Google, verified email) + Firestore sync using `stores/{storeId}/entities/{entityKey}` with record merging (union sales with terminal `VOIDED` protection, soft-delete tombstones, branch stock merging, cursor-paginated pull).

## TEST branch • Single-counter validation

Use a disposable shop on HTTPS or localhost with a current Edge or Chrome browser.
Close older builds before testing. This version uses Web Locks for one register window
per origin and browser profile. Separate devices and profiles can still sell the same
stock or issue the same receipt number. Keep multi-counter operation out of this trial.

- Checkout waits for IndexedDB to commit the invoice, counter, stock, movements,
  balances, credit redemptions, audit entry and sync queue together. Voids, returns,
  repayments, parked baskets and shift operations also wait for the local commit.
- If checkout fails, leave the payment screen open. Fix local storage and retry the save
  without taking payment again. The unsaved basket and payment details are in memory.
  After an unexpected shutdown, check invoices and any external payment record first.
- If the database cannot open, keep site data intact and retry. Only an empty database
  opens registration. No sample transactions or users are loaded. The revision check prevents a
  stale writer using this build from replacing a more recent local transaction.
- The test suite simulates storage failures, stale writes, concurrent windows and restart.
  Before a live pilot, repeat checkout and recovery on actual hardware, including sleep
  and power interruption. Cloud synchronization is separate from the local commit.

## Registering a shop on TEST

1. Open a fresh browser profile on the counter. Enter the shop name, owner name and
   a private 6–8 digit PIN twice. The shop opens only after local storage saves it.
2. Review the main branch, tax settings and receipt details in **Settings**.
   New shops start in LKR with simplified receipts, 0% default tax and SSCL off.
   LankaQR starts disabled. Confirm merchant and bank details before testing it.
3. In **Settings → Sync & Operators**, add a cashier or manager with a unique PIN.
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
- If only starter accounts remain or ownership is unclear, preserve the profile
  and seek assistance. There is no self-service owner PIN recovery or reset to
  sample data. Use a separate profile to try a new shop.
- New JSON backups and sync data omit staff accounts and PIN verifiers. A restore
  replaces business records, keeps local staff and locks the register. On a fresh
  profile, register the owner first and review branch assignments after restore.
  Protect the files as sensitive business data. Older backups may contain PIN hashes.
- PIN checks control access in the app on a trusted counter. Anyone with direct
  access to the browser database can read or change local data. Restrict OS access.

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

## Deployment (Firebase)

1. Verify `firebase-applet-config.json` points to your Firebase project and Google Sign-In is enabled.
2. Deploy Firestore security rules and Hosting:
   ```bash
   npx firebase-tools deploy --only firestore:rules,hosting
   ```
3. Follow the registration steps above on a disposable counter profile first.

## Pre-Production Checklist

- Confirm the shop contains only intended accounts, branches and business records.
- Test your physical USB HID barcode scanner and `80mm`/`58mm` receipt or label printer.
- Confirm VAT, SSCL, and IRD Tax Invoice formatting/numbering requirements with your accountant.
- Run a live two-device sync check (**Push Full Store** → **Pull & Merge**) against your deployed Firestore rules.
- Visually confirm LankaQR payments in your bank app/SMS before finalizing QR sales (no bank webhook integration is included).

## Notes

- `firebase-applet-config.json` contains public Firebase Web SDK client configuration (access is enforced by `firestore.rules`, not by hiding the client config).
- For silent ESC/POS thermal printing or RJ-11 cash drawer kicks on Windows counters, wrap `dist/` with Tauri 2 or a local print bridge.
