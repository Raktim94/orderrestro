import type { KotStatusDto } from "@nodedr-restaurant/types";
import type { OutboxItem } from "./outbox";

interface PendingTicket {
  id: string;
  status: KotStatusDto;
  isPriority: boolean;
  heldAt: string | null;
  acceptedAt: string | null;
}

/**
 * Lays the changes waiting on this phone over the tickets from the server, in
 * the order they were made. Holding or firing also sets the matching time, as
 * the server will, so the kitchen timer is right before the change is sent.
 */
export function applyPendingKds<T extends PendingTicket>(
  tickets: readonly T[],
  items: readonly Pick<OutboxItem, "at" | "meta">[],
): (T & { savedOnPhone: boolean })[] {
  const byId = new Map(tickets.map((t) => [t.id, { ...t, savedOnPhone: false }]));
  for (const { at, meta } of items) {
    const ticket = meta && byId.get(meta.id);
    if (!ticket) continue;
    ticket.savedOnPhone = true;
    if (meta.kind === "kot-priority") {
      ticket.isPriority = meta.isPriority;
      continue;
    }
    const next = meta.status as KotStatusDto;
    if (next === "HELD") ticket.heldAt = new Date(at).toISOString();
    else if (ticket.status === "HELD") ticket.acceptedAt = new Date(at).toISOString();
    ticket.status = next;
  }
  return [...byId.values()];
}
