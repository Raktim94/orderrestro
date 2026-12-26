"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import type { TableShape, TableStatusDto } from "@nodedr-restaurant/types";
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

/** Default box for a new table: rectangles and booths are wide, a bar seat is small. */
export function tableSizeFor(shape: TableShape, capacity: number): { width: number; height: number } {
  const side = tableSideFor(capacity);
  if (shape === "rect") return { width: Math.max(120, side + 40), height: 70 };
  if (shape === "booth") return { width: Math.max(130, side + 40), height: 90 };
  if (shape === "counter") return { width: 70, height: 56 };
  return { width: side, height: side };
}

type Seat = { x: number; y: number; angle: number };

/** `n` chairs spaced evenly along one side; `angle` turns the chair's cushion towards the table. */
const side = (n: number, angle: number, at: (f: number) => [number, number]): Seat[] =>
  Array.from({ length: n }, (_, i) => {
    const [x, y] = at((i + 1) / (n + 1));
    return { x, y, angle };
  });

/** Chairs around a round, square or rectangular top. */
function chairSeats(shape: string, n: number, w: number, h: number, chairH: number): Seat[] {
  const edge = chairH / 2 + 1;
  if (shape === "round") {
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      return { x: w / 2 + Math.cos(a) * (w / 2 - edge), y: h / 2 + Math.sin(a) * (h / 2 - edge), angle: (a * 180) / Math.PI + 90 };
    });
  }
  let top: number, right: number, bottom: number, left: number;
  if (shape === "rect") {
    // Long sides first; six or more also seat one person at each end.
    const ends = n >= 6 ? 1 : 0;
    const long = n - ends * 2;
    const a = Math.ceil(long / 2);
    const b = long - a;
    [top, right, bottom, left] = w >= h ? [a, ends, b, ends] : [ends, a, ends, b];
  } else {
    [top, right, bottom, left] = [0, 1, 2, 3].map((i) => Math.floor(n / 4) + (n % 4 > [0, 2, 1, 3][i] ? 1 : 0));
  }
  return [
    ...side(top, 0, (f) => [f * w, edge]),
    ...side(right, 90, (f) => [w - edge, f * h]),
    ...side(bottom, 180, (f) => [(1 - f) * w, h - edge]),
    ...side(left, 270, (f) => [edge, (1 - f) * h]),
  ];
}

function Chair({ seat, width, height, fill }: { seat: Seat; width: number; height: number; fill: string }) {
  return (
    <g transform={`translate(${seat.x} ${seat.y}) rotate(${seat.angle})`}>
      <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={height * 0.34} stroke="currentColor" strokeWidth={1} style={{ fill }} />
      {/* Cushion shading, on the side that faces the table. */}
      <rect x={-width / 2 + 2} y={-height * 0.16} width={width - 4} height={height * 0.56} rx={height * 0.22} fill="currentColor" opacity={0.2} />
    </g>
  );
}

/** One sofa bench: a solid backrest on the outer edge and a cushion per person. */
function Sofa({ length, depth, cushions, fill }: { length: number; depth: number; cushions: number; fill: string }) {
  const back = depth * 0.34;
  const each = (length - 4) / Math.max(1, cushions);
  return (
    <>
      <rect width={length} height={depth} rx={depth * 0.3} stroke="currentColor" strokeWidth={1} style={{ fill }} />
      <rect x={2} y={2} width={length - 4} height={back} rx={back * 0.45} fill="currentColor" opacity={0.45} />
      {Array.from({ length: cushions }, (_, i) => (
        <rect key={i} x={2 + i * each + 1} y={back + 3} width={Math.max(2, each - 2)} height={Math.max(2, depth - back - 5)} rx={3} fill="currentColor" opacity={0.2} />
      ))}
    </>
  );
}

/** A table seen from above, filling its box: its seating (chairs, sofas or bar stools) around a top that carries the details. */
export function TableVisual({ table }: { table: RestaurantTable }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const w = table.width * FLOOR_SCALE;
  const h = table.height * FLOOR_SCALE;
  const size = Math.min(w, h);
  const { shape } = table;
  const seats = Math.max(1, Math.min(table.capacity, MAX_CHAIRS));
  const chairW = Math.min(size * 0.23, (size * 2.2) / Math.max(seats, 4));
  const chairH = size * 0.17;
  const tone = STATUS_TONE[table.status];
  const timed = table.status === "OCCUPIED" || table.status === "RESERVED";
  // Where the tabletop sits inside the box, leaving room for the seating.
  const sofaDepth = size * 0.2;
  const stool = size * 0.13;
  const wide = w >= h;
  const around = { top: size * 0.11, right: size * 0.11, bottom: size * 0.11, left: size * 0.11 };
  const inset =
    shape === "booth"
      ? wide
        ? { top: sofaDepth + 3, bottom: sofaDepth + 3, left: 8, right: 8 }
        : { top: 8, bottom: 8, left: sofaDepth + 3, right: sofaDepth + 3 }
      : shape === "counter"
        ? { top: 2, left: 2, right: 2, bottom: stool * 2 + 3 }
        : around;
  // Small tops (bar seats, booths, low rectangles) put the details in two rows.
  const compact = h - inset.top - inset.bottom < 98;
  const stools = Math.max(1, Math.min(seats, Math.floor(w / (stool * 2 + 4))));
  // Small boxes have no room for the status word, so there a reserved table keeps its own icon.
  const Icon = compact && table.status === "RESERVED" ? CalendarClock : STATUS_ICONS[table.status];
  const name = table.name ?? t("Table {number}", { number: table.number });

  return (
    <span className={cn("relative block h-full w-full", STATUS_COLOR[table.status])}>
      <svg className="absolute inset-0 overflow-visible" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        {shape === "booth" ? (
          <>
            <g transform={wide ? "translate(1 1)" : `translate(1 ${h - 1}) rotate(-90)`}>
              <Sofa length={(wide ? w : h) - 2} depth={sofaDepth} cushions={Math.ceil(seats / 2)} fill={tone.seat} />
            </g>
            {/* The facing bench, turned round so its backrest is on the outside. */}
            <g transform={wide ? `translate(${w - 1} ${h - 1}) rotate(180)` : `translate(${w - 1} 1) rotate(90)`}>
              <Sofa length={(wide ? w : h) - 2} depth={sofaDepth} cushions={Math.max(1, Math.floor(seats / 2))} fill={tone.seat} />
            </g>
          </>
        ) : shape === "counter" ? (
          side(stools, 0, (f) => [f * w, h - stool - 1]).map((p, i) => (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r={stool} stroke="currentColor" strokeWidth={1} style={{ fill: tone.seat }} />
              <circle cx={p.x} cy={p.y} r={stool * 0.55} fill="currentColor" opacity={0.2} />
            </g>
          ))
        ) : (
          chairSeats(shape, seats, w, h, chairH).map((seat, i) => <Chair key={i} seat={seat} width={chairW} height={chairH} fill={tone.seat} />)
        )}
      </svg>
      <span
        className={cn(
          "absolute flex flex-col items-center justify-center gap-px overflow-hidden border border-current px-1 leading-tight shadow-[0_3px_10px_rgb(0_0_0/0.08)]",
          shape === "round" ? "rounded-[50%]" : shape === "counter" ? "rounded-md border-b-4" : "rounded-2xl",
          table.status === "OUT_OF_SERVICE" && "border-dashed",
        )}
        style={{ ...inset, background: tone.top }}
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
