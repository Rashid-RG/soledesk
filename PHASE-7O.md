# SoleDesk 0.7.14-test.1 · Counter layout and navigation

**TEST evaluation for Windows.** Keep your SoleDesk profile and verify a protected backup before updating. Close the shift and exit SoleDesk before running the evaluation installer. Physical printer, scanner and Dell checks still belong to the shop trial.

## Find more space at the counter

| To do this | Use this control |
| --- | --- |
| See icons and names | Start with the expanded sidebar. Sections are grouped under Sales counter, Stock & supply and Management. |
| Use just icons | Select the double arrows beside the shop name. Hover or focus an icon to read its name. Use the arrows again to expand. |
| Hide the sidebar completely | Select **Hide sidebar** at the bottom of the sidebar. In compact mode this is the bottom panel icon. |
| Switch sections while hidden | Use the top-left menu, then choose a section. The menu closes and the new section keeps the full width. |
| Bring the sidebar back | Open the menu and select **Expand sidebar** or **Compact sidebar**. |
| Close the menu | Use the close button, press Escape or tap outside the panel. |

The counter saves the layout on this device in the browser preference `soledesk.ui.sidebar`. When storage is unavailable, the change lasts for the current session. Narrow screens use a temporary menu and keep the saved desktop preference. On desktop the top bar includes the active branch, language, staff identity and lock. On phones open the menu for branch and language. Access rules and checkout locks still apply.

## Changes across the ten sections

- Register adapts the search row and footwear catalogue to available space. Basket controls stay within reach on shorter displays.
- Invoices, Inventory and Reports use consistent totals, spacing and number formatting. Section switches wrap on small screens, including Exchanges and all seven Settings choices.
- The shop name and logo appear in the top bar. SoleDesk and RS Nextward have a separate navigation mark. The app bundles DM Sans for offline use alongside the existing Sinhala and Tamil fonts.
- Layout changes leave the active screen mounted. Switching sidebar modes keeps the basket and unsaved fields. Changing the actual section or branch follows the existing workflow.
- The database format, posted transactions, historical receipt snapshots, backup format and service worker are unchanged.

## Local verification

Use a disposable browser profile, Node 24, Chromium and the Python dependencies listed in `tests/trading_day.py`. Build the previous TEST release separately before running the update drill.

```sh
npm ci
npm run lint
npm run lint:rules
npm test
npm run build
python tests/trading_day.py --navigation
python tests/trading_day.py --counter
python tests/trading_day.py --experience
python tests/trading_day.py --corrections
python tests/trading_day.py --security
python tests/trading_day.py --candidate
python tests/trading_day.py --trial
python tests/updates.py /path/to/previous-test-dist dist
```

The navigation drill runs offline with touch emulation. It checks all ten sections at 1366×768, 1093×614, 1024×600, 768×1024 and 360×640, compares stored records, reopens saved modes, checks keyboard focus and verifies payment isolation. Set `SOLE_SCREENSHOTS=1` to save local test views in the ignored build directory.
