# 1.59.0

Please update. This one closes security holes I found while auditing my own code.

## Security

- Public demo: closed three ways to get past the demo limits.
- A big or badly made CSV file could freeze the server or use up its memory. Not any more.
- Recipes that loop back on each other could freeze the allergen screen. Fixed.
- Personal API keys now stop working when that person's password changes. If you have an AI agent connected with one, make a new key.
- Creating staff through MCP no longer says whose PIN is already taken.
- PIN guessing: many guesses sent at the same moment are now counted properly.
- A failed backup no longer saves the database password in its error message.
- `install.sh` now keeps `.env` readable by its owner only.
- The sample data script will not add the demo login to a real restaurant.
- Actions done through Ask AI and customer merges now show in the audit log.

## Changed rules, so nobody is surprised

- A shift older than 24 hours cannot be clocked out by the staff member. A manager has to correct it.
- You cannot set your own pay unless you can manage roles.
- One payroll run covers at most 3 months.
- A CSV import takes up to 100 columns and 5000 lines.

## Added

- Bars: stock shows as bottles plus mL, a drink can have several pour sizes with their own price, and you can receive by the case.
- UrbanPiper orders, with clearer setup steps for delivery partners. I have not tried this on a live UrbanPiper account yet.
- Nano (XNO) payments straight to your own address. Thanks to dhyabi2.
- Order events sent to webhooks now include the platform's order id.

## Fixed

- A dish tapped while the sent bill was still on screen is no longer lost.
- Supplier invoice reading handles more currencies and date styles, and no longer glues two numbers into one amount.

## Updating

There is one database change (bar bottles and pour sizes). It runs by itself when the backend starts. Take a backup first, as usual.
