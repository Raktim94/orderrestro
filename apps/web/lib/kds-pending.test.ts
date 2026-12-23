import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPendingKds } from "./kds-pending.ts";

const ticket = { id: "k1", status: "NEW" as const, isPriority: false, heldAt: null, acceptedAt: null };
const status = (value: string, at: number, id = "k1") => ({ at, meta: { kind: "kot-status" as const, id, status: value } });
const iso = (at: number) => new Date(at).toISOString();

test("a ticket with nothing waiting is unchanged", () => {
  assert.deepEqual(applyPendingKds([ticket], [status("ACCEPTED", 1, "other")]), [{ ...ticket, savedOnPhone: false }]);
});

test("the last waiting status and priority win", () => {
  const priority = { at: 3, meta: { kind: "kot-priority" as const, id: "k1", isPriority: true } };
  const [shown] = applyPendingKds([ticket], [status("ACCEPTED", 1), status("PREPARING", 2), priority]);
  assert.equal(shown.status, "PREPARING");
  assert.equal(shown.isPriority, true);
  assert.equal(shown.savedOnPhone, true);
});

test("firing a held ticket offline starts the clock then, and later steps keep it", () => {
  const held = { ...ticket, status: "HELD" as const, heldAt: iso(0) };
  const [shown] = applyPendingKds([held], [status("ACCEPTED", 5000), status("PREPARING", 9000)]);
  assert.equal(shown.acceptedAt, iso(5000));
});

test("holding and firing offline records both times", () => {
  const [shown] = applyPendingKds([ticket], [status("HELD", 1000), status("PREPARING", 5000)]);
  assert.equal(shown.heldAt, iso(1000));
  assert.equal(shown.acceptedAt, iso(5000));
});
