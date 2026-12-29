"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";

export interface ServingDraft {
  name: string;
  quantity: string;
  price: string;
}

export const emptyServing = (): ServingDraft => ({ name: "", quantity: "", price: "" });

/** Null when a row is incomplete or two sizes share a name. */
export function toServings(rows: ServingDraft[]) {
  const names = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  const complete = rows.every((r) => r.name.trim() && Number(r.quantity) > 0 && r.price.trim() !== "" && Number(r.price) >= 0);
  if (!complete || names.size !== rows.length) return null;
  return rows.map((r) => ({ name: r.name.trim(), quantity: Number(r.quantity), price: Number(r.price) }));
}

export function ServingRows({ rows, onChange, unit }: { rows: ServingDraft[]; onChange: (rows: ServingDraft[]) => void; unit: string }) {
  const { t } = useI18n();
  const set = (index: number, patch: Partial<ServingDraft>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_5rem_6rem_2rem] gap-2 text-xs text-muted-foreground">
        <span>{t("Size")}</span>
        <span>{unit}</span>
        <span>{t("Price")}</span>
      </div>
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-[1fr_5rem_6rem_2rem] items-center gap-2">
          <Input aria-label={t("Size")} maxLength={40} value={row.name} onChange={(e) => set(i, { name: e.target.value })} />
          <Input aria-label={unit} inputMode="decimal" value={row.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
          <Input aria-label={t("Price")} inputMode="decimal" value={row.price} onChange={(e) => set(i, { price: e.target.value })} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Remove size")} onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="ghost" size="sm" disabled={rows.length >= 12} onClick={() => onChange([...rows, emptyServing()])}>{t("+ Add a size")}</Button>
      </div>
    </div>
  );
}
