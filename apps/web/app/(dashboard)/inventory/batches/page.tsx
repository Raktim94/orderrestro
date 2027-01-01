"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { AlertTriangle, ArrowLeft, Calendar, Package } from "lucide-react";
import { useState, Suspense } from "react";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";
import { AddIngredientDialog } from "@/components/inventory/add-ingredient-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useIngredientBatches, useIngredients } from "@/hooks/use-inventory";
import { addDays, localDate } from "@/lib/report-dates";

const EXPIRY_DAYS_WARNING = 3;

type ExpiryStatusKey = "expired" | "expiringSoon" | "ok" | "noExpiry";

function expiryStatus(expiryDate: string | null) {
  if (!expiryDate) return { key: "noExpiry" as ExpiryStatusKey, label: "No expiry", variant: "secondary" as const, icon: null };
  const exp = new Date(expiryDate);
  const today = localDate(new Date());
  const expDate = localDate(exp);
  if (expDate < today) return { key: "expired" as ExpiryStatusKey, label: "Expired", variant: "destructive" as const, icon: AlertTriangle };
  const warningDate = addDays(today, EXPIRY_DAYS_WARNING);
  if (expDate <= warningDate) return { key: "expiringSoon" as ExpiryStatusKey, label: "Expiring soon", variant: "default" as const, icon: AlertTriangle };
  return { key: "ok" as ExpiryStatusKey, label: "OK", variant: "secondary" as const, icon: null };
}

function BatchesView() {
  const fmt = useStaffFormat();
  const { t: translate } = useI18n();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  const canManage = hasPermission(me?.user, "inventory.manage");

  const [selectedIngredientId, setSelectedIngredientId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const { data: ingredients, isLoading: ingredientsLoading } = useIngredients(branchId);
  const { data: batches, isLoading: batchesLoading } = useIngredientBatches(branchId, selectedIngredientId);

  const activeIngredients = (ingredients ?? []).filter((i) => i.isActive !== false);
  const filteredIngredients = activeIngredients.filter((i) =>
    i.name.toLowerCase().includes(search.toLowerCase())
  );

  // Summary cards data
  const totalBatches = batches?.length ?? 0;
  const totalReceived = batches?.reduce((sum, b) => sum + Number(b.quantityReceived), 0) ?? 0;
  const totalRemaining = batches?.reduce((sum, b) => sum + Number(b.quantityRemaining), 0) ?? 0;
  const expiringSoonCount = batches?.filter((b) => {
    if (!b.expiryDate) return false;
    const exp = new Date(b.expiryDate);
    const today = localDate(new Date());
    const expDate = localDate(exp);
    const warningDate = addDays(today, EXPIRY_DAYS_WARNING);
    return expDate > today && expDate <= warningDate;
  }).length ?? 0;

  if (!selectedIngredientId) {
    // Ingredient list view
    return (
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[32px] font-semibold tracking-tight text-foreground">
              {translate("inventory.batches.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {translate("inventory.batches.description")}
            </p>
          </div>
        </div>

        <InventoryTabs />

        <section aria-label={translate("inventory.batches.ingredients")} className="flex flex-col gap-4">
          <Input
            placeholder={translate("inventory.batches.search")}
            aria-label={translate("inventory.batches.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-md"
          />

          {ingredientsLoading ? (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-lg" />
              ))}
            </div>
          ) : filteredIngredients.length > 0 ? (
            <Card className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{translate("inventory.batches.ingredient")}</TableHead>
                    <TableHead className="text-right">{translate("inventory.batches.batchCount")}</TableHead>
                    <TableHead className="text-right">{translate("In stock")}</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">{translate("Minimum")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredIngredients.map((ingredient) => {
                    const out = Number(ingredient.currentStock) <= 0;
                    const low =
                      !out &&
                      Number(ingredient.reorderLevel) > 0 &&
                      Number(ingredient.currentStock) <= Number(ingredient.reorderLevel);
                    return (
                      <TableRow
                        key={ingredient.id}
                        onClick={() => setSelectedIngredientId(ingredient.id)}
                        className="cursor-pointer hover:bg-muted/50"
                      >
                        <TableCell className="whitespace-normal font-medium text-foreground">
                          <div className="flex flex-wrap items-center gap-2">
                            {ingredient.name}
                            {ingredient.kind === "PREPARED" && (
                              <Badge variant="outline">{translate("Made here")}</Badge>
                            )}
                            {out && (
                              <Badge variant="destructive" className="gap-1">
                                <AlertTriangle className="h-3 w-3" />
                                {translate("Out")}
                              </Badge>
                            )}
                            {low && (
                              <Badge variant="outline" className="gap-1 border-warning text-warning">
                                <AlertTriangle className="h-3 w-3" />
                                {translate("Low")}
                              </Badge>
                            )}
                          </div>
                          {ingredient.storageLocation && (
                            <span className="text-xs font-normal text-muted-foreground">
                              {ingredient.storageLocation}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {translate("Click to view batches")}
                        </TableCell>
                        <TableCell className="whitespace-normal text-right tabular-nums">
                          {ingredient.bottleSize ? fmt.stock(ingredient) : (
                            <>
                              {fmt.quantity(ingredient.currentStock)}{" "}
                              <span className="text-muted-foreground">{fmt.unit(ingredient.unit)}</span>
                            </>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">
                          {ingredient.bottleSize
                            ? fmt.stock(ingredient, ingredient.reorderLevel)
                            : ingredient.reorderLevel}
                        </TableCell>
                        <TableCell>
                          <Package className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          ) : (
            <Card className="flex flex-col items-center gap-2 py-16 text-center">
              <p className="text-sm font-medium text-foreground">
                {ingredients && ingredients.length
                  ? translate("Nothing matches")
                  : translate("No stock items yet")}
              </p>
              <p className="text-sm text-muted-foreground">
                {ingredients && ingredients.length
                  ? translate("Clear the filters to see everything.")
                  : translate("Add your raw materials and the dishes you make in the kitchen to start tracking stock.")}
              </p>
            </Card>
          )}
        </section>
      </div>
    );
  }

  // Batch detail view for selected ingredient
  const selectedIngredient = activeIngredients.find((i) => i.id === selectedIngredientId);

  if (!selectedIngredient) {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[32px] font-semibold tracking-tight text-foreground">
              {translate("inventory.batches.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {translate("inventory.batches.description")}
            </p>
          </div>
        </div>
        <InventoryTabs />
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="text-sm font-medium text-foreground">{translate("Ingredient not found")}</p>
          <Button variant="outline" onClick={() => setSelectedIngredientId(null)}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {translate("inventory.batches.back")}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => setSelectedIngredientId(null)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-[32px] font-semibold tracking-tight text-foreground">
              {translate("inventory.batches.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {selectedIngredient.name}
              {selectedIngredient.storageLocation && (
                <> · <span className="font-normal">{selectedIngredient.storageLocation}</span></>
              )}
            </p>
          </div>
        </div>
        {canManage && <AddIngredientDialog branchId={branchId} ingredient={selectedIngredient} />}
      </div>

      <InventoryTabs />

      {/* Summary cards */}
      <section aria-label={translate("Summary")} className="grid gap-4 md:grid-cols-4">
        <Card className="p-4">
          <h3 className="text-xs font-medium text-muted-foreground">{translate("inventory.batches.totalBatches")}</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{totalBatches}</p>
        </Card>
        <Card className="p-4">
          <h3 className="text-xs font-medium text-muted-foreground">{translate("inventory.batches.totalReceived")}</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {selectedIngredient.bottleSize
              ? fmt.stock({ ...selectedIngredient, currentStock: String(totalReceived) })
              : fmt.quantity(String(totalReceived)) + " " + fmt.unit(selectedIngredient.unit)}
          </p>
        </Card>
        <Card className="p-4">
          <h3 className="text-xs font-medium text-muted-foreground">{translate("inventory.batches.totalRemaining")}</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {selectedIngredient.bottleSize
              ? fmt.stock({ ...selectedIngredient, currentStock: String(totalRemaining) })
              : fmt.quantity(String(totalRemaining)) + " " + fmt.unit(selectedIngredient.unit)}
          </p>
        </Card>
        <Card className="p-4">
          <h3 className="text-xs font-medium text-muted-foreground">{translate("inventory.batches.expiringSoon")}</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-destructive">{expiringSoonCount}</p>
        </Card>
      </section>

      {/* Batches table */}
      <Card className="overflow-x-auto p-0">
        {batchesLoading ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : batches && batches.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{translate("inventory.batches.batchNumber")}</TableHead>
                <TableHead className="whitespace-nowrap">{translate("inventory.batches.receivedDate")}</TableHead>
                <TableHead className="text-right">{translate("inventory.batches.receivedQty")}</TableHead>
                <TableHead className="text-right">{translate("inventory.batches.remainingQty")}</TableHead>
                <TableHead className="text-right">{translate("inventory.batches.unitCost")}</TableHead>
                <TableHead className="whitespace-nowrap">{translate("inventory.batches.expiryDate")}</TableHead>
                <TableHead>{translate("inventory.batches.expiryStatus")}</TableHead>
                <TableHead>{translate("inventory.batches.source")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((batch) => {
                const status = expiryStatus(batch.expiryDate);
                const receivedDate = new Date(batch.receivedAt).toLocaleDateString(fmt.localeTag, {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                });
                const expiryDate = batch.expiryDate
                  ? new Date(batch.expiryDate).toLocaleDateString(fmt.localeTag, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })
                  : "—";

                return (
                  <TableRow key={batch.id}>
                    <TableCell className="font-mono text-sm">{batch.batchNumber}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Calendar className="mr-1.5 h-3.5 w-3.5 text-muted-foreground inline" />
                      {receivedDate}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {selectedIngredient.bottleSize
                        ? fmt.stock({ ...selectedIngredient, currentStock: batch.quantityReceived })
                        : fmt.quantity(batch.quantityReceived) + " " + fmt.unit(selectedIngredient.unit)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-medium">
                      {selectedIngredient.bottleSize
                        ? fmt.stock({ ...selectedIngredient, currentStock: batch.quantityRemaining })
                        : fmt.quantity(batch.quantityRemaining) + " " + fmt.unit(selectedIngredient.unit)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmt.currency(batch.unitCost)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {batch.expiryDate ? (
                        <>
                          <Calendar className="mr-1.5 h-3.5 w-3.5 text-muted-foreground inline" />
                          {expiryDate}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={status.variant} className="gap-1">
                        {status.icon && <status.icon className="h-3 w-3" />}
                        {translate(`inventory.batches.expiryStatus.${status.key}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {batch.goodsReceiptItemId ? "Goods receipt" : "Manual entry"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <Package className="h-12 w-12 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{translate("inventory.batches.noBatches")}</p>
            <p className="text-sm text-muted-foreground">
              {translate("No batches recorded for this ingredient yet.")}
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function BatchesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <BatchesView />
    </Suspense>
  );
}