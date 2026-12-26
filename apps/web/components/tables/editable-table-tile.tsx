"use client";

import { useI18n } from "@/lib/i18n/context";
import { Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  useDeleteTable,
  useUpdateTableLayout,
  type RestaurantTable,
} from "@/hooks/use-tables";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { tableRectsOverlap } from "@nodedr-restaurant/types";
import { FLOOR_SCALE, TableVisual } from "./table-visual";
import { useConfirm } from "@/components/ui/confirm-dialog";

const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };

export function EditableTableTile({
  table,
  others,
  branchId,
  onEdit,
}: {
  table: RestaurantTable;
  others: RestaurantTable[];
  branchId: string | null;
  onEdit: () => void;
}) {
  const { confirm, dialog } = useConfirm();
  const { t } = useI18n();
  const updateLayout = useUpdateTableLayout(branchId);
  const deleteTable = useDeleteTable(branchId);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragStart = useRef<{ pointerX: number; pointerY: number; posX: number; posY: number } | null>(
    null,
  );

  const posX = dragPos?.x ?? table.posX;
  const posY = dragPos?.y ?? table.posY;
  const overlapping = others.some((o) => tableRectsOverlap({ ...table, posX, posY }, o));
  const label = table.name ?? t("Table {number}", { number: table.number });

  // The dragged position stays on screen until the server has answered, so the table does not jump back and forth.
  const save = (x: number, y: number) => {
    if (others.some((o) => tableRectsOverlap({ ...table, posX: x, posY: y }, o))) {
      toast.error(t("Tables cannot overlap. Move it to a free space."));
      setDragPos(null);
      return;
    }
    setDragPos({ x, y });
    void updateLayout
      .mutateAsync([{ id: table.id, posX: x, posY: y, width: table.width, height: table.height, rotation: table.rotation }])
      .catch((err: unknown) => toast.error(err instanceof ApiError ? err.message : t("Could not save position")))
      .finally(() => setDragPos(null));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || updateLayout.isPending) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { pointerX: e.clientX, pointerY: e.clientY, posX: table.posX, posY: table.posY };
  };

  const dragged = (e: React.PointerEvent) => {
    const start = dragStart.current!;
    return {
      x: Math.max(0, Math.round(start.posX + (e.clientX - start.pointerX) / FLOOR_SCALE)),
      y: Math.max(0, Math.round(start.posY + (e.clientY - start.pointerY) / FLOOR_SCALE)),
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragStart.current) setDragPos(dragged(e));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragStart.current) return;
    const { x, y } = dragged(e);
    dragStart.current = null;
    if (x !== table.posX || y !== table.posY) save(x, y);
    else setDragPos(null);
  };

  const onPointerCancel = () => {
    dragStart.current = null;
    setDragPos(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = NUDGE[e.key];
    if (!step || e.target !== e.currentTarget) return;
    e.preventDefault();
    if (!updateLayout.isPending) save(Math.max(0, posX + step[0]), Math.max(0, posY + step[1]));
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    confirm({
      title: t("Delete {value}?", { value: table.name ?? t("Table {number}", { number: table.number }) }),
      destructive: true,
      confirmLabel: t("Delete"),
      onConfirm: () => deleteTable.mutate(table.id, {
        onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not delete table")),
      }),
    });
  };

  return (
    <>
    {dialog}
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      tabIndex={0}
      role="group"
      aria-label={t("Edit table {name}", { name: label })}
      data-overlap={overlapping || undefined}
      className={cn(
        "absolute cursor-grab touch-none select-none rounded-2xl outline-1 outline-dashed outline-border focus-visible:outline-2 focus-visible:outline-primary active:z-10 active:cursor-grabbing",
        overlapping && "bg-destructive/10 outline-2 outline-destructive",
      )}
      style={{ left: posX * FLOOR_SCALE, top: posY * FLOOR_SCALE, width: table.width * FLOOR_SCALE, height: table.height * FLOOR_SCALE }}
    >
      <TableVisual table={table} />
      <div className="absolute -top-3 right-1 flex gap-1">
        <Button
          variant="secondary"
          size="icon"
          className="h-6 w-6 shadow"
          aria-label={t("Edit table {name}", { name: table.name ?? t("Table {number}", { number: table.number }) })}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <Pencil className="h-3 w-3" />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="h-6 w-6 text-destructive shadow"
          aria-label={t("Delete table {name}", { name: table.name ?? t("Table {number}", { number: table.number }) })}
          onClick={handleDelete}
        >
          <Trash2 className="h-3 w-3" />
        </Button>
      </div>
    </div>
    </>
  );
}
