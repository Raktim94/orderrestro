import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// A failed change that shows nothing leaves staff thinking the guest was seated or the table was updated.
test("seating, removing a waiting guest and changing a table's status all report a failure", async () => {
  const read = (file: string) => readFile(new URL(`../components/tables/${file}`, import.meta.url), "utf8");
  const panel = await read("waitlist-panel.tsx");
  const tile = await read("table-tile.tsx");
  for (const [source, action] of [[panel, "seat"], [panel, "cancel"], [tile, "updateStatus"]] as const) {
    assert.doesNotMatch(source, new RegExp(`\\b${action}\\.mutate\\(`), action);
    assert.match(source, new RegExp(`\\b${action}\\s*\\.mutateAsync\\([^;]*?\\.catch\\([^;]*?toast\\.error\\(`), action);
  }
});
