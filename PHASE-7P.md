# SoleDesk 0.7.15-test.1 · Checkout, inventory and purchasing

**Windows TEST evaluation only.** Verify a protected SoleDesk backup, finish any payments, close the shift and exit SoleDesk before updating. Keep the existing shop profile. This update leaves the database format, posted transactions, original receipt snapshots and backup format unchanged.

## Sell a pair

- Search by model, colour, original box size and width. **Quick add** shows the SKU and price when the search identifies one available box with unique codes. Check the pair before tapping. Enter keeps the usual scan or product picker behaviour.
- In the picker, narrow the sizes and widths. Colour totals and size buttons show what is left after subtracting pairs in this basket. Alternate sizing guides are approximate.
- Tap the basket quantity to enter a whole number. The plus button stops at the stock limit.
- **Exact** fills the unpaid balance. It leaves the sale open. For cash, check the change and finish once the money is received. For split payments, use **Add Payment Line** for each part, check the total and complete the sale. Verify electronic payments on the terminal first.

## Count and replenish

1. In Inventory, search by size, SKU or colour. Use **Show matching boxes only** to narrow the rows. The style totals still cover all sizes. Adjustments show the proposed stock and require a reason.
2. In **Stock count**, stop stock movements, scan each box or type a quantity. Zero means an empty shelf. A blank leaves that SKU unchanged. Use **Undo last scan**, **Uncounted** and **Differences** to check the count. Export a preview before leaving. Draft counts are local to this screen.
3. Review all entered counts, including rows hidden by filters. Enter the reason and post only after checking the variance.
4. Start an order from Stock planner or Suppliers. Filter by preferred supplier or selected items, then review quantities, unit costs and line totals. Issuing the order leaves stock unchanged.
5. On delivery, enter a unique reference and scan the boxes received, or enter quantities. Clear or replace a rejected scan. Review outstanding units before posting. Short deliveries stay open.

## Print box labels

Open **Labels for** the delivery reference in Suppliers to load the units received at this branch. Alternatively scan a SKU in Labels or choose a product. The bulk options include all in-stock sizes for that product. Review the queue before printing.

- Use the arrows or the A4 position map to check a particular label. Print one sample at actual size and check alignment and barcode readability.
- Each A4 sheet has 18 positions. A batch covers up to three sheets or 50 thermal labels. Check the range and print each batch separately. Advance only after confirming the previous print.
- Paper selection applies to this session. Choose **Save as default paper** to change the saved setting.

## Verification

The new domain tests run with `npm test`. After building, run `python tests/trading_day.py --workflows` against a disposable profile for the counter and label checks. The purchasing drill in `tests/purchasing.py` covers receiving, duplicate protection, delivery labels, count corrections and restart. Real printer alignment, hardware scanning and the Dell shop trial are pending.
