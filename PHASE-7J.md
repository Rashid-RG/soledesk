# SoleDesk 0.7.9-test.1 · Commercial security review

**Decision — TEST only. Hold paid onboarding.** These checks cover the app, local storage, release pipeline and disposable relay clients. They do not certify a deployed network or a customer PC.

## Owner routine

1. Give each staff member a separate PIN and assign the right branch. Keep the owner account private. A cashier must hand the counter to a manager for an approval. The manager should read the branch, amount, action and reason before entering their own PIN.
2. In **Owner dashboard → Counter safety**, review invoice and inventory warnings and open **Transaction approvals**. Look for repeated refunds, unusual discounts and cash drops. The latest 20 approvals cover all branches on this counter, independently of report dates. A manager working under their own account can approve their own action. Shops requiring two different approvers should keep an independent review step.
3. Under **Settings → Windows App & Backups**, choose a protected backup folder. Check failed writes immediately. Test the current recovery key every 30 days using **Test recovery key**. This opens a fresh encrypted copy in memory. It leaves sales, balances, stock and the undo copy in place. Check off-site delivery separately and periodically restore an actual file into an empty, isolated profile. Never test a restore over the working register.
4. Enable automatic app updates only on an enrolled, standalone counter. Leave the app running at sign-in after closing shifts. Check a new version before opening the next shift. Keep a copy of the previous installer and a separate verified backup.

## Findings and controls

| Area reviewed | Risk and control | Remaining exposure |
| --- | --- | --- |
| Staff and fraud | The owner manages staff. A manager assigned to another branch cannot sign in or approve here unless they are the owner. Starter credentials remain blocked. Catalog and reorder writes require a manager. | Staff who share a PIN defeat personal accountability. Review staff after transfers or departures. |
| Sensitive postings | The transaction checks the operator, session and exact proposed register state. Manager verification uses the persisted PIN throttle. Cash in, safe drops, nonzero closing variances, stock corrections, refunds, credit notes, swaps, voids and above-limit discounts require review. Drops cannot exceed expected cash. | A supervisor can still authorize a dishonest action. Compare the drawer and payment provider totals to receipts every day. |
| Discount and approval history | Check both item and aggregate discounts in integer cents. An approval prompt times out after 90 seconds. A saved checkout retains approval only for its exact in-memory draft and staff session. An interrupted checkout is checked again. The audit entry identifies both staff members and the branch. Ordinary commits cannot edit or remove posted approvals. | A deliberate whole-shop restore can replace history. A privileged user controlling browser storage or the OS is outside this protection. Keep independent archives. |
| Data integrity | Read-only checks cover record IDs, invoice numbers and tenders, return histories, balances, vouchers, journal consistency, branch quantities and duplicate footwear codes. Existing LKR, VAT, box-size labels and per-branch stock remain in place. Review times use Asia/Colombo. | A warning calls for reconciliation. No records are repaired automatically. A locally consistent total cannot prove external settlement or physical stock. |
| Backups | Folder readback and key testing are separate. The dashboard flags missing setup, failed saves, an unverified day or a key check due after 30 days. A new key starts a new check period. | A folder receipt cannot prove remote replication, file retention or full hardware recovery. Preserve earlier keys for older files. |
| Licensing | The counter proves possession of the local key. Signed grants must preserve the installed subscription, device history and paid term. Serial, clock and retirement checks prevent stale reactivation. Replacement needs a fresh device request and the current owner transfer file. | A permanently offline lost counter cannot receive a retirement file. Secure the old device and reconcile offline activity before replacement. |
| Supply chain | The publisher signs the ordered manifest including release number, formats, worker and file digests. Managed staging, trial startup and packaging verify it. The signed maintenance path pins the publisher. Standard evaluation remains manual. | The installation source, service worker, OS, publisher and build machine remain trusted. TEST uses disposable Windows certificates. The TEST publisher key signs both grants and releases. Separate production signing duties before launch. |

## Update and fallback procedure

Use the existing TEST vault on a trusted publisher machine. Run `npm run build:licensed` with a unique increasing TEST version. Send the signed dist directory and the public PEM to packaging as described in [Windows packaging](windows/README.md). Deliver the public PEM to a first-time owner through an independent channel. Do not distribute the vault. The first installation and any legacy counter without a signature verifier require a trusted installation source.

Automatic checks start after 10 idle seconds at sign-in, then at most hourly while eligible. This updates cached app files available at the same origin. A Windows host still needs a newer package to supply those files. The app does not download or run an installer. Open shifts, baskets, interrupted payments, missing recovery setup, unverified fresh backups and unsaved changes prevent switching. Linked registers require coordinated manual updates and block in-app rollback.

An interrupted startup keeps the working version. Reopen normally without clearing site data. Check the selected version, backup access and the publisher before retrying. For a problem after a successful switch, close all shifts and select the previous version in Settings with the owner PIN. Managed rollback requires a signed compatible previous version. It retains current records and pauses automatic updates. An unsigned legacy release or previous evaluation build cannot serve as a managed rollback target.

## Local verification and release gates

Use disposable profiles, local TEST issuers and loopback servers only. Run `npm run lint`, `npm run lint:rules`, `npm test`, `npm audit` and `npm run build`. Run the browser drills from the repository root with the dependencies listed in the main guide.

- `python tests/trading_day.py --security` covers PIN refusal, cancellation, approval, refund, discount, closing variance and mobile review. Run without the flag for the trading day. Use `--browser-crash`, `--business` and `--customers` for the separate drills.
- `python tests/managed.py` builds an evaluation and two signed releases. It exercises first enrollment, key verification, altered signatures, idle switching and rollback. `python tests/licensing.py` covers the issuer, term boundaries and replacement.
- `python tests/updates.py PATH_TO_7I_DIST dist` checks upgrade, interrupted startup and offline rollback. Run the branch, embedded cloud, packaged counter and inventory drills as described in the main guide.
- The local review found no tracked private issuer key or shop license file. The npm advisory check reported zero known vulnerabilities for this lockfile. Repeat dependency and secret checks on every proposed release.

Before paid use, verify trusted production signing and publisher key recovery, commission an independent security review, test on the intended Windows counter with actual receipt and label printers, scanner and drawer, and demonstrate an off-site restore and branch reconciliation under outage conditions. Confirm subscription support, privacy, retention and Sri Lankan tax settings with the shop and its advisers. Keep customer and production data out of TEST.
