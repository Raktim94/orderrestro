import assert from "node:assert/strict";
import test from "node:test";
import { splitBottles } from "./bottles.ts";

test("one pour opens a bottle and takes it off the full count", () => {
  assert.deepEqual(splitBottles(7500, 750), { bottles: 10, rest: 0 });
  assert.deepEqual(splitBottles("7470.000", "750.000"), { bottles: 9, rest: 720 });
  assert.deepEqual(splitBottles(7440, 750), { bottles: 9, rest: 690 });
});

test("the last pour leaves no part bottle", () => {
  assert.deepEqual(splitBottles(750 - 25 * 30, 750), { bottles: 0, rest: 0 });
  assert.deepEqual(splitBottles(30, 750), { bottles: 0, rest: 30 });
});

test("decimal stock does not drift", () => {
  assert.deepEqual(splitBottles(0.1 + 0.2, 0.3), { bottles: 1, rest: 0 });
});

test("unbottled or negative stock is shown as a plain quantity", () => {
  assert.equal(splitBottles(10, null), null);
  assert.equal(splitBottles(-30, 750), null);
});
