import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// A failed change that shows nothing leaves staff thinking the booking was updated.
test("every reservation status change on the list reports a failure", async () => {
  const page = await readFile(new URL("../app/(dashboard)/reservations/page.tsx", import.meta.url), "utf8");
  // One shared handler sends the change, and it catches the error.
  assert.equal(page.match(/updateStatus\.mutate/g)?.length, 1);
  assert.match(page, /updateStatus\.mutateAsync\(\{ id, status \}\)\.catch\([^;]*toast\.error\(/);
  // Accept, reject and the status menu all go through it.
  assert.equal(page.match(/onClick=\{\(\) => changeStatus\(r\.id, /g)?.length, 3);
});
