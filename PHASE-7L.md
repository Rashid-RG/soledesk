# SoleDesk 0.7.11-test.1 · Counter and shop trial guide

**TEST evaluation only. Keep paid onboarding on hold.** Use a separate browser profile, sample stock, dummy customers and a test backup folder. Follow the [equipment and recovery checklist](PHASE-7K.md) before a supervised pilot. Never connect a trial to the live shop or its relay.

## First sale

1. Choose English, සිංහල or தமிழ் during setup. English is the default. Use a sample shop name and an owner PIN used only for testing. Confirm LKR, Colombo, the usual size scale and receipt width. A replacement device should use **Recover an existing shop** with a test backup.
2. On an empty register, select **Protect your records · Shop trial**. Set up a recovery key and verify a backup. Return to **Register → Go to inventory** and add the original box size, colour and opening stock. Check a UK 6½ shoe and a UK 7/8 sandal separately.
3. Count the drawer and open the shift. Scan a label or use F2 to find a style. F8 holds a basket and F9 opens checkout. Enter the amount actually received. Cash suggestions fill the amount field. Verify the change before selecting **Cash received · Finish sale**. For split payments, add each payment line separately.
4. Try **Recent sales** with the next customer. Check the exact SKU, colour, size and current price before charging. The register looks through the latest 100 sales for up to six different available boxes at this branch. Voids, fully returned lines and ambiguous codes are skipped. Search or apply a filter to hide the shortcuts.
5. When adding a customer, check the phone warning before creating a second profile. Verify a shared number with the customer. Get permission before choosing WhatsApp offers. The warning does not merge balances or change consent.

## Inventory and purchasing

Search inventory with a style, colour and box size together. Stock filters apply to the same variant. Use **Clear filters** to return to the catalog. In a new purchase order, scan a unique code into **Find order items** and press Enter to focus its quantity. Enter units and review costs before issuing. Use **This branch** and **Partially received** to find outstanding deliveries. Verify the progress bar, delivery reference and remaining quantities before posting.

## Language and accessibility

The language selector is also available at sign-in and in the navigation menu. The preference belongs to this browser profile and stays out of backups and branch sync. It lasts for the session if preference storage is unavailable. Offline packages include Noto Sans Sinhala and Noto Sans Tamil and their OFL notices. Translated areas include common setup, navigation, checkout, customer, inventory and order controls. Some settings, reports, validation messages and instructions remain in English. Product data, original sizes, accounting values and English receipt wording retain their existing meaning.

Use Tab to check focus, Escape to dismiss the mobile menu and reduced motion where needed. Verify wording with Sinhala and Tamil speaking cashiers. Inspect the actual paper, especially long names, uncommon size labels, change and barcode legibility. Automated rendering cannot verify a physical printer or scanner.

## Local verification

Run `npm ci`, `npm run lint`, `npm run lint:rules`, `npm test` and `npm run build` with Node 24. With the browser test dependencies described in `tests/trading_day.py`, run `python tests/trading_day.py --experience` for the three-language setup, offline repeat sale, change, restart and ledger checks. The `--customers`, `--counter` and `--trial` drills exercise profile consent, cashier controls and simulated wake recovery. Run `python tests/inventory.py` after packaging on Linux for the embedded stock and purchasing checks.

There is no database migration in this release. The installer is for evaluation. Before paid use, complete the equipment trial, verify the restore on a separate counter, review the translations, obtain production signing and record owner acceptance.
