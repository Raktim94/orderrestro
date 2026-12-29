# Bar and restaurant-bar gap analysis

Audit of `master` at 1666e64a, updated with what the first phase 1 slice adds. **exists** / **partial** / **missing**.
"Not audited" means only a file search was done.

## Stock and drinks

| Feature | State | Where / note |
|---|---|---|
| Stock in mL, DIRECT and RECIPE deduction | exists | `inventory/stock-plan.ts`, `inventory.service.ts` `deductForOrder` |
| Unit conversions | exists | `Ingredient.conversions`, `stock-journal.service.ts` |
| Bottle size, "9 bottles + 720 mL" | exists (new) | `Ingredient.bottleSize`, `web/lib/bottles.ts` |
| Pour sizes on one item | exists (new) | `MenuItemServing`, `OrderItem.stockPerUnit` |
| Receive in cases and bottles | exists (new) | `receive-bottles-dialog.tsx` over journal receipts |
| Link stock while creating an item | exists (new) | `createMenuItemSchema.stock` |
| New drink in one step | exists (new) | `POST /v1/menu/drinks` |
| Business type per branch | exists (new) | `Branch.businessType` |
| Drink brand, type, ABV, barcode per size | missing | |
| US fl oz display | missing | stock is stored in the item's unit |
| Sealed and open bottles per location | missing | the open bottle is derived from the total |
| Stock locations and transfers | exists | `transfers.service.ts`, `StockLevel` |
| Sales deduct from the counter that sold | missing | sales change `Ingredient.currentStock` only |
| Purchase orders, receipts, batches, stock take | exists | |
| Waste log and approval | exists | spill, complimentary, staff drink reasons added |

## Service, pricing, control

| Feature | State | Note |
|---|---|---|
| Split, merge, move items, discounts, coupons, gift cards | exists | |
| Time-window promotions | partial | `Promotion`; no item or size targeting; midnight windows not audited |
| Combos, modifiers, courses, kitchen stations, tables, reservations | exists | |
| Modifiers that deduct stock | partial | `ModifierIngredient` is stored; `deductForOrder` does not read it |
| Bar tickets separate from kitchen tickets | partial | per-station tickets exist; bar printer routing not audited |
| Open tabs by name or seat, repeat round | missing | |
| Cover charge, minimum spend, event pricing | missing | |
| Business day cut-off | missing | |
| Cash closing and movements | exists | blind close, X/Z reports not audited |
| Nightly bottle count, variance in bottles | partial | stock take and variance work in mL |
| Kegs, tip pooling, bottle keep, liquor register, age check, selling hours | missing | |
| Separate tax per category as separate lines | partial | per-item tax rate; one tax line on the bill |

## Also seen, not changed

- Half portions deduct a full portion of stock: `deductForOrder` is not given `portionRatio`.
- Android standalone POS (`mobile/www/pos`) has no stock or pour sizes.
- MCP order tools do not yet document `servingId`; an order without it sells the first size.

## Phase plan

1. Rest of phase 1: brand/type/ABV/barcode, fl oz, counter locations and issue, sealed/open tracking.
2. Tabs, repeat round, bar POS layout, bar tickets, stock-deducting modifiers.
3. Happy hour on items and sizes, deals, complimentary with permission and audit.
4. Business day, shifts, bottle count, variance, kegs, tips.
5. Country rules.
6. Reports, setup wizard, CSV templates.
