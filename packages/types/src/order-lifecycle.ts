// The kitchen-ticket (KOT) state machine, shared by the API (which enforces
// it) and the screens (which only offer moves the API will accept).
//
// Order status (OPEN/PAID/CANCELLED), acceptance (online orders waiting for a
// yes/no) and the kitchen ticket are deliberately three separate states: an
// order can be accepted without being cooked, cooked without being paid, and
// paid before it is served.
import type { KotStatusDto } from "./orders";

export const KOT_TRANSITIONS: Record<KotStatusDto, readonly KotStatusDto[]> = {
  NEW: ["HELD", "ACCEPTED", "REJECTED", "CANCELLED"],
  HELD: ["NEW", "ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "REJECTED", "CANCELLED"],
  // Declining food that is already on the stove is allowed but gated: see
  // KOT_STARTED_STATUSES and the confirmStarted flag.
  PREPARING: ["READY", "REJECTED", "CANCELLED"],
  READY: ["SERVED", "CANCELLED"],
  SERVED: [],
  CANCELLED: [],
  REJECTED: [],
};

/** Tickets the kitchen no longer works on. */
export const KOT_TERMINAL_STATUSES: readonly KotStatusDto[] = ["SERVED", "CANCELLED", "REJECTED"];

/** Tickets withdrawn without being served. */
export const KOT_VOID_STATUSES: readonly KotStatusDto[] = ["CANCELLED", "REJECTED"];

/** Statuses meaning the kitchen has begun (or finished) cooking.
 * HELD is NOT started - the ticket is waiting to be fired. */
export const KOT_STARTED_STATUSES: readonly KotStatusDto[] = ["PREPARING", "READY", "SERVED"];

/** Statuses where a ticket is accepted but not yet actively cooking.
 * HELD tickets are waiting to be fired; ACCEPTED tickets are in the normal queue. */
export const KOT_ACCEPTED_STATUSES: readonly KotStatusDto[] = ["HELD", "ACCEPTED"];

export function canTransitionKot(from: KotStatusDto, to: KotStatusDto): boolean {
  return KOT_TRANSITIONS[from].includes(to);
}

/** The next normal step on the board, if there is one. */
export const KOT_NEXT_STATUS: Partial<Record<KotStatusDto, KotStatusDto>> = {
  NEW: "HELD",
  HELD: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "READY",
  READY: "SERVED",
};

const PROGRESS_RANK: Partial<Record<KotStatusDto, number>> = {
  NEW: 0,
  HELD: 1,
  ACCEPTED: 2,
  PREPARING: 3,
  READY: 4,
  SERVED: 5,
};

/**
 * One kitchen status for a whole order: the least advanced live ticket, since
 * the order is only as far along as its slowest round. Withdrawn tickets are
 * ignored; null when no ticket is left (nothing sent, or all withdrawn).
 */
export function kitchenProgress(statuses: readonly KotStatusDto[]): KotStatusDto | null {
  const live = statuses.filter((s) => PROGRESS_RANK[s] !== undefined);
  if (live.length === 0) return null;
  return live.reduce((slowest, s) => (PROGRESS_RANK[s]! < PROGRESS_RANK[slowest]! ? s : slowest));
}
