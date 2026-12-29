"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { ServingRows, toServings, type ServingDraft } from "@/components/menu/serving-rows";
import { useIngredients } from "@/hooks/use-inventory";
import type { MenuCategory } from "@/hooks/use-menu";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";

const BOTTLE_SIZES = ["180", "375", "700", "750", "1000"];
const startingSizes = (): ServingDraft[] => [
  { name: "30 ml", quantity: "30", price: "" },
  { name: "60 ml", quantity: "60", price: "" },
];

export function NewDrinkDialog({ branchId, categories }: { branchId: string | null; categories: MenuCategory[] }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [stockId, setStockId] = useState("");
  const [bottleSize, setBottleSize] = useState("750");
  const [opening, setOpening] = useState("");
  const [reorder, setReorder] = useState("");
  const [tax, setTax] = useState("0");
  const [rows, setRows] = useState<ServingDraft[]>(startingSizes);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { data: ingredients } = useIngredients(branchId);
  const inMl = (ingredients ?? []).filter((i) => i.unit === "ML" && i.isActive !== false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const servings = toServings(rows);
    if (!servings?.length) return setError(t("Give every size a different name, an amount and a price."));
    setSaving(true);
    setError(null);
    try {
      await api.post(`/menu/drinks?branchId=${branchId}`, {
        name,
        categoryId,
        stockIngredientId: stockId || undefined,
        bottleSize: Number(bottleSize),
        openingBottles: Number(opening) || 0,
        reorderBottles: Number(reorder) || 0,
        taxRatePercent: Number(tax) || 0,
        servings,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["menu", "items", branchId] }),
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
      ]);
      setOpen(false);
      setName(""); setStockId(""); setOpening(""); setReorder(""); setRows(startingSizes());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("Could not save the item"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline">{t("New drink")}</Button>} />
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader><DialogTitle>{t("New drink")}</DialogTitle></DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="d-name">{t("Name")}</Label>
            <Input id="d-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="d-cat">{t("Category")}</Label>
            <select id="d-cat" className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              <option value="">{t("Choose…")}</option>
              {categories.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="d-stock">{t("Stock item")}</Label>
            <select id="d-stock" className={selectClass} value={stockId} onChange={(e) => setStockId(e.target.value)}>
              <option value="">{t("Create a new one with this name")}</option>
              {inMl.map((i) => (<option key={i.id} value={i.id}>{i.name}</option>))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="d-size">{t("Bottle size (mL)")}</Label>
              <Input id="d-size" inputMode="decimal" list="d-size-list" value={bottleSize} onChange={(e) => setBottleSize(e.target.value)} required />
              <datalist id="d-size-list">{BOTTLE_SIZES.map((s) => (<option key={s} value={s} />))}</datalist>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="d-tax">{t("Tax %")}</Label>
              <Input id="d-tax" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} />
            </div>
            {!stockId && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="d-open">{t("Bottles in stock now")}</Label>
                  <Input id="d-open" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="d-min">{t("Minimum bottles")}</Label>
                  <Input id="d-min" inputMode="decimal" value={reorder} onChange={(e) => setReorder(e.target.value)} />
                </div>
              </>
            )}
          </div>
          <ServingRows rows={rows} onChange={setRows} unit="mL" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button type="submit" disabled={saving}>{saving ? t("Saving…") : t("Add drink")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
