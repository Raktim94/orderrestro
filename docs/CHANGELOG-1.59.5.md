# 1.59.5

A small update. Nothing here is a security hole; update when it suits you.

## Fixed

- **Stock journal with a bad page size.** A manager who opened the stock journal with a page size that was not a number (for example a hand-edited address ending in `?take=abc`) got a server error instead of the list. A negative or zero page size was also accepted and could return rows in the wrong order. Any value that is not a whole number from 1 to 500 now falls back to the normal page of 100. The screens in the app never send such values, so only hand-made addresses were affected.

## Updated

- Small version updates to four libraries: `@aws-sdk/client-s3`, `@tanstack/react-query`, `lucide-react` and `node-forge`. I did not update `pdfkit` past 0.20: its 0.21 release needs a newer module format that would break PDF reports. The larger updates (NestJS 12, Prisma 7 and others) need their own testing and are not part of this release.

## Checked

The full test suite passes (1448 unit, 196 web, 685 database end-to-end and 13 Spanish tax-record database tests), both builds pass, and the dependency audit finds nothing.

## Updating

No database change. Set both image tags to `1.59.5` and recreate the containers.
