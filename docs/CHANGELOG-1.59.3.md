# 1.59.3

Please update. This release closes three privacy holes reported to me privately by Abdurrahman Bilal (@lalss-dev) of PT Akar Mitra Integritas. Thank you.

## Security

- **API keys and webhooks.** A key with only `webhooks:manage` could create a webhook for every event and receive guest names, phones and delivery addresses it could not read over the API. Now a key can only subscribe to events its own scopes cover (`orders:read` for order and delivery events, `reservations:read` for bookings), and `campaign.message` is never available to a key. Customer phone and delivery address are left out of a key's events unless it has `orders:read_customer`, and a booking event never carries the phone. A webhook made by a key now also stops when the key passes its end date, not only when it is revoked. Webhooks you set up yourself in Settings are unchanged.
- **Guest QR order reply.** Placing an order from the table QR code returned the whole staff view of the order: the dish cost price, the table's staff note and, when staff had linked a customer to the bill, that customer's profile. The guest now gets only their own order: items, prices and totals.
- **Phones removed by the owner.** A phone you removed could no longer use the app, but its old login could still open the live connection and watch new orders and guest names. Live connections now check the phone, are re-checked every 30 seconds, and are closed at once when you remove a phone, switch a staff account off or change its password.

## Updating

No database change. If you made a webhook with an API key and it needs events its key has no scope for, add the scope to the key or make the webhook in Settings.
