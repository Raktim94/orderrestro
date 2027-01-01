# 1.59.4

Please update. After 1.59.3 I went through the rest of the code looking for the same kind of mistake: a second way in (webhooks, live connections, replies to guests and API keys) that did not follow the rules the normal screens follow. I found four more and fixed them. Thanks again to Abdurrahman Bilal (@lalss-dev) of PT Akar Mitra Integritas, whose private reports started this.

## Security

- **Webhooks made by an API key only carry what that key can read.** Order and delivery events now go to a key only for orders that key placed, the same as its order list. Booking events go only for online bookings, the same as its booking lookup. Before, a key with `orders:read` received an event for every order in the restaurant, including orders taken at the counter.
- **Waiting deliveries are checked again before they are sent.** If a key was revoked or passed its end date while a delivery was waiting or being retried, it could still go out. Now it does not, and a delivery queued by an older version loses any phone number or address the key may not see.
- **The reply when a key books a table.** A key that booked a table got the whole staff booking back: deposit, table, internal notes. It now gets only the fields it can read back later: id, status, time, party size, name.
- **Rider name in delivery events.** A key without `orders:read_customer` no longer receives the rider's name in `delivery.updated`.

## What I checked and found fine

Every page and API a guest can reach without logging in (menu, QR order and status, bill, delivery tracking, reservations, ratings, kiosk, customer screen, paging, NFC tap), every route that is protected by something other than a login, the staff API key check, the MCP login, and what the live connection sends to everyone in a branch. They already return only chosen fields, or they check the account, the key and the phone as they should.

## Changed rules, so nobody is surprised

- A webhook you made with an API key no longer receives orders placed by staff, by the guest QR page or by another key. Webhooks you set up yourself in Settings are unchanged and still receive everything.
- The reply to a booking made with an API key has fewer fields. The booking itself is unchanged.

## Updating

No database change.
