import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// A failed clock-in that shows nothing leaves staff thinking their shift was recorded.
test("clock in and clock out both report a failure", async () => {
  const page = await readFile(new URL("../app/(dashboard)/attendance/page.tsx", import.meta.url), "utf8");
  for (const action of ["clockIn", "clockOut"]) {
    const calls = page.match(new RegExp(`${action}\\.mutate\\([^\\n]*`, "g")) ?? [];
    assert.equal(calls.length, 1, action);
    assert.match(calls[0], /onError: clockFailed\(/, action);
  }
});
