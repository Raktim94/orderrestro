"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import type { TableStatusDto } from "@nodedr-restaurant/types";
import { Ban, CalendarClock, CircleCheck, ConciergeBell, Sparkles, Users, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RestaurantTable } from "@/hooks/use-tables";
import { ElapsedTimer } from "./elapsed-timer";

/**
 * Stored floor coordinates are drawn this much larger, positions and sizes alike, so a table is big enough for its
 * chairs and labels while every saved layout keeps exactly the same arrangement (and gains no new overlaps).
 */
export const FLOOR_SCALE = 1.8;

export const STATUS_LABEL: Record<TableStatusDto, string> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  RESERVED: "Reserved",
  CLEANING: "Cleaning",
  OUT_OF_SERVICE: "Out of service",
};

const STATUS_ICONS: Record<TableStatusDto, LucideIcon> = {
  AVAILABLE: CircleCheck,
  OCCUPIED: ConciergeBell,
  RESERVED: ConciergeBell,
  CLEANING: Sparkles,
  OUT_OF_SERVICE: Ban,
};

export const STATUS_COLOR: Record<TableStatusDto, string> = {
  AVAILABLE: "text-success",
  OCCUPIED: "text-primary",
  RESERVED: "text-warning",
  CLEANING: "text-muted-foreground",
  OUT_OF_SERVICE: "text-muted-foreground",
};

const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, var(--card))`;

// Tabletop, chair and cushion colours. Reserved uses an amber base so it reads as warm cream, not brown.
const STATUS_TONE: Record<TableStatusDto, { top: string; seat: string }> = {
  AVAILABLE: { top: mix("currentColor", 11), seat: mix("currentColor", 30) },
  OCCUPIED: { top: mix("currentColor", 11), seat: mix("currentColor", 34) },
  RESERVED: { top: mix("#ffa31a", 16), seat: mix("#f29a1f", 44) },
  CLEANING: { top: mix("currentColor", 10), seat: mix("currentColor", 26) },
  OUT_OF_SERVICE: { top: mix("currentColor", 8), seat: mix("currentColor", 20) },
};

// Above this the chairs stop being readable; the exact number is printed on the table anyway.
const MAX_CHAIRS = 12;

/** Box side for a new square or round table: bigger parties get a bigger table. */
export const tableSideFor = (capacity: number) => (capacity <= 4 ? 80 : capacity <= 8 ? 96 : 112);

/** A table seen from above, filling its box: chairs around a top that carries the table's details. */
export function TableVisual({ table }: { table: RestaurantTable }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const w = table.width * FLOOR_SCALE;
  const h = table.height * FLOOR_SCALE;
  const size = Math.min(w, h);
  const long = table.shape === "rect" || table.shape === "booth" || table.shape === "counter";
  const chairs = Math.max(1, Math.min(table.capacity, MAX_CHAIRS));
  const chairW = Math.min(size * 0.23, (size * 2.2) / Math.max(chairs, 4));
  const chairH = size * 0.17;
  const inset = size * 0.11;
  const tone = STATUS_TONE[table.status];
  const timed = table.status === "OCCUPIED" || table.status === "RESERVED";
  // Small boxes (counter seats, low rectangles) put the details in two rows.
  const compact = h < 126;
  // Small boxes have no room for the status word, so there a reserved table keeps its own icon.
  const Icon = compact && table.status === "RESERVED" ? CalendarClock : STATUS_ICONS[table.status];
  const name = table.name ?? t("Table {number}", { number: table.number });

  return (
    <span className={cn("relative block h-full w-full", STATUS_COLOR[table.status])}>
      <svg className="absolute inset-0 overflow-visible" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        {Array.from({ length: chairs }, (_, i) => {
          const a = (i / chairs) * Math.PI * 2 - Math.PI / 2;
          const x = w / 2 + Math.cos(a) * (w / 2 - chairH / 2 - 1);
          const y = h / 2 + Math.sin(a) * (h / 2 - chairH / 2 - 1);
          return (
            <g key={i} transform={`translate(${x} ${y}) rotate(${(a * 180) / Math.PI + 90})`}>
              <rect
                x={-chairW / 2}
                y={-chairH / 2}
                width={chairW}
                height={chairH}
                rx={chairH * 0.34}
                stroke="currentColor"
                strokeWidth={1}
                style={{ fill: tone.seat }}
              />
              {/* Cushion shading, on the side that faces the table. */}
              <rect x={-chairW / 2 + 2} y={-chairH * 0.16} width={chairW - 4} height={chairH * 0.56} rx={chairH * 0.22} fill="currentColor" opacity={0.2} />
            </g>
          );
        })}
      </svg>
      <span
        className={cn(
          "absolute flex flex-col items-center justify-center gap-px overflow-hidden border border-current px-1 leading-tight shadow-[0_3px_10px_rgb(0_0_0/0.08)]",
          long ? "rounded-2xl" : "rounded-[50%]",
          table.status === "OUT_OF_SERVICE" && "border-dashed",
        )}
        style={{ inset, background: tone.top }}
      >
        {!compact && <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden />}
        <span className="flex max-w-full items-center gap-0.5">
          {compact && <Icon className="h-3 w-3 shrink-0" aria-hidden />}
          <span className={cn("truncate font-semibold", compact ? "text-[12px]" : "text-[17px]")}>{name}</span>
        </span>
        <span className={cn("flex items-center text-[13px]", compact ? "gap-1.5" : "flex-col gap-px")}>
          <span className="flex items-center gap-1">
            <Users className="h-3 w-3" aria-hidden />
            {table.capacity}
          </span>
          {timed && <ElapsedTimer since={table.statusSince} className="flex items-center gap-1" />}
        </span>
        {/* The status in words, so it never depends on colour alone. */}
        <span className={compact ? "sr-only" : "text-[11px] font-medium"}>{fmt.label(STATUS_LABEL[table.status])}</span>
      </span>
    </span>
  );
}
