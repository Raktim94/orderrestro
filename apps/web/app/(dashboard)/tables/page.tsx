"use client";

import { useI18n } from "@/lib/i18n/context";
import { LayoutGrid, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CreateTablesDialog, ManageTablesDialog } from "@/components/tables/bulk-tables-dialogs";
import { GuestCodesPanel } from "@/components/tables/guest-codes-panel";
import { LayoutsBar } from "@/components/tables/layouts-bar";
import { AddFloorDialog } from "@/components/tables/add-floor-dialog";
import { EditableTableTile } from "@/components/tables/editable-table-tile";
import { RenameFloorDialog } from "@/components/tables/rename-floor-dialog";
import { TableEditorDialog } from "@/components/tables/table-editor-dialog";
import { TableTile } from "@/components/tables/table-tile";
import { FLOOR_SCALE, STATUS_ICONS } from "@/components/tables/table-visual";
import { WaitlistPanel } from "@/components/tables/waitlist-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BranchNotice } from "@/components/layout/branch-notice";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { ResponsiveTabs } from "@/components/ui/nav-picker";
import { TableRequestsBar } from "@/components/tables/table-requests-bar";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useFloors, type RestaurantTable } from "@/hooks/use-tables";

export default function TablesPage() {
  const { t: translate } = useI18n();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  // tables.view is read-only (status updates stay available); layout edits need tables.manage.
  const canManage = hasPermission(me?.user, "tables.manage");
  const [wantEdit, setWantEdit] = useState(false);
  const floorsQuery = useFloors(branchId, wantEdit && canManage);
  const { data: floors } = floorsQuery;
  const { isLoading: branchLoading } = useBranch();
  const isLoading = floorsQuery.isLoading || branchLoading;
  const [activeFloorId, setActiveFloorId] = useState<string | undefined>(undefined);
  const [editModeRequested, setEditModeRaw] = useState(false);
  const setEditMode = (f: (v: boolean) => boolean) => { setEditModeRaw((v) => { const n = f(v); setWantEdit(n); return n; }); };
  const editMode = canManage && editModeRequested;
  const [editorTable, setEditorTable] = useState<RestaurantTable | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  // Forces a fresh mount of TableEditorDialog every time it's opened, so its
  // internal form state (number, bulk-mode toggle, etc.) never carries over
  // stale values from a previous open.
  const [editorKey, setEditorKey] = useState(0);

  // On phones the floor plan is shrunk to fit the screen instead of scrolling
  // sideways (view mode only — dragging needs real pixel coordinates).
  const cardRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      setAvailableWidth(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isLoading, floors?.length]);

  const activeFloor = floors?.find((f) => f.id === (activeFloorId ?? floors[0]?.id));
  const allTables = floors?.flatMap((f) => f.tables) ?? [];
  const availableTables = allTables.filter((t) => t.status === "AVAILABLE");

  // The editor keeps spare room to the right and below so a table can be dragged into free space.
  const margin = editMode ? 240 : 24;
  const extent = (size: "width" | "height", pos: "posX" | "posY") =>
    Math.max(0, ...(activeFloor?.tables.map((t) => (t[pos] + t[size]) * FLOOR_SCALE) ?? []));
  const canvasWidth = Math.max(600, extent("width", "posX") + margin);
  const canvasHeight = Math.max(320, extent("height", "posY") + margin);

  // Phones shrink the plan to fit, but never so far that labels stop being readable; past that it scrolls.
  const contentWidth = Math.max(1, extent("width", "posX") + 16);
  const fitScale =
    !editMode && availableWidth > 0 && availableWidth < contentWidth
      ? Math.max(0.75, availableWidth / contentWidth)
      : 1;

  const openAddTable = () => {
    setEditorTable(null);
    setEditorOpen(true);
    setEditorKey((k) => k + 1);
  };
  const openEditTable = (table: RestaurantTable) => {
    setEditorTable(table);
    setEditorOpen(true);
    setEditorKey((k) => k + 1);
  };

  return (
    <div className="flex flex-col gap-6">
      <TableRequestsBar branchId={branchId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{translate("Tables")}</h1>
          <p className="text-sm text-muted-foreground">
            {editMode
              ? translate("Drag tables to match your floor — changes save automatically")
              : translate("Live floor status — tap a table to update it")}
          </p>
        </div>
        {canManage && floors && floors.length > 0 && (
          <Button variant={editMode ? "default" : "outline"} size="sm" className="h-11 w-full sm:h-8 sm:w-auto" onClick={() => setEditMode((v) => !v)}>
            <LayoutGrid className="h-4 w-4" />
            {editMode ? translate("Done editing") : translate("Edit floor plan")}
          </Button>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : floorsQuery.isError && !floors ? (
        <QueryError
          error={floorsQuery.error}
          what={translate("the tables")}
          onRetry={() => void floorsQuery.refetch()}
          retrying={floorsQuery.isFetching}
        />
      ) : !branchId ? (
        <BranchNotice />
      ) : floors && floors.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2 [&_button]:max-sm:min-h-10">
              {(floors.length > 1 || editMode) && (
                <ResponsiveTabs
                  className="max-lg:w-full"
                  label={translate("Floor")}
                  value={activeFloorId ?? floors[0].id}
                  onChange={setActiveFloorId}
                  items={floors.map((f) => ({ id: f.id, label: f.name }))}
                />
              )}
              {editMode && (
                <>
                  <RenameFloorDialog
                    branchId={branchId}
                    floorId={activeFloor?.id ?? floors[0].id}
                    currentName={activeFloor?.name ?? floors[0].name}
                  />
                  <AddFloorDialog branchId={branchId} />
                  <Button variant="outline" size="sm" onClick={openAddTable}>
                    <Plus className="h-4 w-4" />
                    {translate("Add table")}
                  </Button>
                  <a href="/tables/cards" className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted">{translate("Table cards (QR + NFC)")}</a>
                  <a href="/tables/live" className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted">{translate("Live board")}</a>
                  <a href="/tables/nfc" className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted">{translate("Ordering mode & NFC tags")}</a>
                  <CreateTablesDialog branchId={branchId} floorId={activeFloor?.id ?? floors[0].id} floorName={activeFloor?.name ?? floors[0].name} existing={(activeFloor ?? floors[0]).tables.map((t) => t.number)} />
                  <div className="w-full"><LayoutsBar branchId={branchId} floor={activeFloor ?? floors[0]} /></div>
                  {(activeFloor ?? floors[0]).tables.length > 0 && <ManageTablesDialog branchId={branchId} tables={(activeFloor ?? floors[0]).tables} floorName={activeFloor?.name ?? floors[0].name} />}
                </>
              )}
            </div>

            <Card ref={cardRef} className="overflow-auto p-3 sm:p-6">
              <div
                className="relative"
                style={
                  fitScale < 1
                    ? { width: contentWidth * fitScale, height: canvasHeight * fitScale }
                    : { width: canvasWidth, height: canvasHeight, minWidth: "100%" }
                }
              >
                <div
                  className="absolute left-0 top-0 origin-top-left"
                  style={{ width: canvasWidth, height: canvasHeight, transform: fitScale < 1 ? `scale(${fitScale})` : undefined }}
                >
                {activeFloor?.tables.map((table) =>
                  editMode ? (
                    <EditableTableTile
                      key={table.id}
                      table={table}
                      others={activeFloor.tables.filter((o) => o.id !== table.id)}
                      branchId={branchId}
                      onEdit={() => openEditTable(table)}
                    />
                  ) : (
                    <TableTile
                      key={table.id}
                      table={table}
                      allTables={allTables}
                      branchId={branchId}
                      style={{
                        left: table.posX * FLOOR_SCALE,
                        top: table.posY * FLOOR_SCALE,
                        width: table.width * FLOOR_SCALE,
                        height: table.height * FLOOR_SCALE,
                      }}
                    />
                  ),
                )}
                {activeFloor?.tables.length === 0 && (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {translate("No tables on this floor yet.")}
                  </p>
                )}
                </div>
              </div>
            </Card>

            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              <Legend color="text-success" icon={STATUS_ICONS.AVAILABLE} label={translate("Available")} />
              <Legend color="text-primary" icon={STATUS_ICONS.OCCUPIED} label={translate("Occupied")} />
              <Legend color="text-warning" icon={STATUS_ICONS.RESERVED} label={translate("Reserved")} />
              <Legend color="text-muted-foreground" icon={STATUS_ICONS.CLEANING} label={translate("Cleaning / out of service")} />
            </div>
          </div>

          <div className="flex flex-col gap-6">
            <WaitlistPanel branchId={branchId} availableTables={availableTables} />
            {!editMode && <GuestCodesPanel branchId={branchId} floors={floors} />}
          </div>
        </div>
      ) : (
        <Card className="flex flex-col items-center gap-3 p-16 text-center">
          <p className="text-sm font-medium text-foreground">{translate("No floors yet")}</p>
          <p className="text-sm text-muted-foreground">{canManage ? translate("Add your first floor to start building the layout.") : translate("Ask a manager to set up the floor plan.")}</p>
          {canManage && <AddFloorDialog branchId={branchId} />}
        </Card>
      )}

      {activeFloor && (
        <TableEditorDialog
          key={editorKey}
          branchId={branchId}
          floorId={activeFloor.id}
          table={editorTable}
          open={editorOpen}
          onOpenChange={setEditorOpen}
        />
      )}
    </div>
  );
}

function Legend({ color, icon: Icon, label }: { color: string; icon: React.ElementType; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Icon className={`h-3.5 w-3.5 ${color}`} aria-hidden />
      {label}
    </div>
  );
}
