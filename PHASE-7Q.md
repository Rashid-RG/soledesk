# SoleDesk 0.7.16-test.1 · Owner dashboard and reports

**TEST evaluation for Windows.** Verify a protected SoleDesk backup before updating. Finish any payments, close the shift and exit SoleDesk. Keep the existing shop profile. This version keeps the database and backup formats, original receipts, journal entries, approvals and saved shift totals unchanged.

## Check the business day

The owner dashboard opens on the last seven days ending today in the shop time zone. Choose **Today** for one day, or use Day, Month, Year or Custom. The date beside Last 7 days is the end date. The branch filter changes reporting scope. New entries still post at the active branch named above the filters.

- Select Sales, Profit or Expenses in **Daily performance**. Select a bar to see exact amounts, then **View day** to inspect that date. Ranges over 31 days list active days. The daily CSV lists days with sales, returns or expenses.
- Sales in the chart exclude VAT. Profit uses recorded item costs and operating expenses before levies and income tax. The detailed statement separates estimated SSCL. Returns and exchanges use their own dates and branches. Where required historical amounts are missing, check the review messages. A blank amount in an export can mean unavailable.
- **Balances now** shows current customer debt across branches and confirmed supplier dues for the selected branches. These balances do not rewind when you select an earlier period. Orders with unknown payment history need review. Customer repayments and supplier settlements stay separate from profit.
- On linked counters, sales depend on the last successful sync. Expenses, supplier payments and shift records are local. Check each branch before combining figures.

## Review expenses and balances

Select an expense category or open **Expenses**. Filter by source, category or text. The subtotal includes reversals in the selected period. Corrections retain the original journal entry. Drawer expenses are already included in cash out.

Use **Outstanding** or **At or above limit** for customers. For suppliers, check outstanding, settled and unverified orders separately. **Export matching CSV** uses the visible filters for expenses, journal entries, customer balances or received orders. **Accountant exports** offers seven full CSV reports and a printable profit-and-loss statement. Keep financial exports private.

## Reconcile and close

1. In Reports, select a shift to see its sales, cash breakdown and payments. Use **Drawer CSV** for the breakdown or **Export shift CSV** for sale, return and repayment records. A closed shift keeps its recorded close and shows a warning if reconstructed cash differs.
2. Enter the counted amount or use the LKR counter. Enter a whole quantity for each denomination held. For an empty drawer, enter zero explicitly. Check any shortage or excess before closing. Existing approvals still apply.
3. In Sales Analytics choose a branch and period. Under **Compare provider statements**, enter amounts before fees, including repayments and net refunds. Export the comparison to retain it. Drafts are separate by shift or branch and date range and last until you leave Reports.
4. The Audit Log covers all branches. Choose dates, action, staff and search text to narrow the list. Its CSV follows the filtered rows.

## Local verification

Run `npm run lint`, `npm run lint:rules`, `npm test` and `npm run build`. The disposable offline browser checks include `python tests/trading_day.py --business` and `python tests/trading_day.py --corrections`. These check totals, filtered exports, a virtual A4 statement, count validation, statement drafts and audit filtering. Physical printing and the Dell shop trial remain pending.
