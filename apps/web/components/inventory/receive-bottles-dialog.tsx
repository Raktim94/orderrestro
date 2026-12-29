"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Ingredient } from "@/hooks/use-inventory";
import { useReceiveStock } from "@/hooks/use-stock-journal";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { uuid } from "@/lib/uuid";

/** "2 cases of 12 bottles at this price per case" becomes a quantity and a cost per stock unit. */
export function ReceiveBottlesDialog({ branchId, ingredient }: { branchId: string | null; ingredient: Ingredient }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const receive = useReceiveStock(branchId);
  const [open, setOpen] = useState(false);
  const [cases, setCases] = useState("");
  const [perCase, setPerCase] = useState("12");
  const [casePrice, setCasePrice] = useState("");
  const [loose, setLoose] = useState("");
  const [error, setError] = useState<string | null>(null);
  // One key per delivery: a double tap or retry cannot receive it twice.
  const [key, setKey] = useState("");

  const size = Number(ingredient.bottleSize);
  const caseBottles = (Number(cases) || 0) * (Number(perCase) || 0);
  const bottles = caseBottles + (Number(loose) || 0);
  const quantity = Math.round(bottles * size * 1000) / 1000;
  const bottlePrice = casePrice.trim() !== "" && Number(perCase) > 0 ? Number(casePrice) / Number(perCase) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(quantity > 0)) return setError(t("Enter the cases or bottles received."));
    receive.mutate(
      {
        ingredientId: ingredient.id,
        quantity: String(quantity),
        unit: ingredient.unit,
        unitCost: bottlePrice == null ? undefined : (bottlePrice / size).toFixed(4),
        idempotencyKey: key,
      },
      {
        onSuccess: () => { setOpen(false); setCases(""); setLoose(""); setCasePrice(""); },
        onError: (err) => setError(err instanceof ApiError ? err.message : t("Could not save")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setKey(`web-${uuid()}`); setError(null); } setOpen(next); }}>
      <DialogTrigger render={<Button variant="outline" size="sm">{t("Receive")}</Button>} />
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader><DialogTitle>{ingredient.name}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5"><Label htmlFor="r-cases">{t("Cases")}</Label><Input id="r-cases" inputMode="numeric" value={cases} onChange={(e) => setCases(e.target.value)} autoFocus /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="r-per">{t("Bottles per case")}</Label><Input id="r-per" inputMode="numeric" value={perCase} onChange={(e) => setPerCase(e.target.value)} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="r-price">{t("Price per case")}</Label><Input id="r-price" inputMode="decimal" value={casePrice} onChange={(e) => setCasePrice(e.target.value)} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="r-loose">{t("Loose bottles")}</Label><Input id="r-loose" inputMode="numeric" value={loose} onChange={(e) => setLoose(e.target.value)} /></div>
          </div>
          <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
            {t("Adds {count} bottles ({amount})", { count: bottles, amount: `${fmt.quantity(quantity)} ${fmt.unit(ingredient.unit)}` })}
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button type="submit" disabled={receive.isPending}>{receive.isPending ? t("Saving…") : t("Receive stock")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
