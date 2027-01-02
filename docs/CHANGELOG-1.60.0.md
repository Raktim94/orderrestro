# 1.60.0

Billing by message for AI assistants, two new reports, and a fix for supplier payments recorded at the same moment.

## New

- **Bill in one step over MCP.** A new `create_bill` tool takes dish names and quantities. Say "bill 2 masala dosa and 1 coffee, paid by UPI" and the assistant makes the bill in one call. Payment is recorded only when you say how the guest paid, and retrying the same sale does not bill or charge twice. The order also goes to the kitchen, like any new order.
- **Two reports:** menu engineering and stock forecast.
- **Print bill** buttons in the order popup.
- **Tax per rate.** A bill that mixes tax rates now lists net and tax for each rate.

## Fixed

- **Supplier invoice paid twice.** Two payments recorded at the same moment could both pass the balance check. The invoice is now locked while a payment is recorded.
- More phone POS pop-up messages are translated (this reaches phones with the next Android update).
- The Windows app's backup and restore could not find `pg_dump` (already in Windows app 1.0.30.0).

## Updating

No database change. Set both image tags to `1.60.0` and recreate the containers.
