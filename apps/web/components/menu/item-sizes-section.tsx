"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ServingRows, toServings, type ServingDraft } from "@/components/menu/serving-rows";
import type { MenuItem } from "@/hooks/use-menu";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";

/** Pour sizes of an item that is already linked to a stock item. Saved on its own button. */
export function ItemSizesSection({ branchId, item }: { branchId: string | null; item: MenuItem }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<ServingDraft[]>(() =>
    (item.servings ?? []).map((s) => ({ name: s.name, quantity: String(Number(s.quantity)), price: String(Number(s.price)) })),
  );
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const servings = toServings(rows);
    if (!servings) return setMessage({ error: true, text: t("Give every size a different name, an amount and a price.") });
    setSaving(true);
    try {
      await api.put(`/menu/items/${item.id}/servings?branchId=${branchId}`, { servings });
      await queryClient.invalidateQueries({ queryKey: ["menu", "items", branchId] });
      setMessage({ error: false, text: t("Saved") });
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError ? err.message : t("Could not save") });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/70 p-3.5">
      <p className="text-sm font-medium text-foreground">{t("Sizes")}</p>
      <ServingRows rows={rows} onChange={(next) => { setRows(next); setMessage(null); }} unit={t("Stock used")} />
      {message && <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p>}
      <div><Button type="button" variant="outline" size="sm" disabled={saving} onClick={save}>{t("Save sizes")}</Button></div>
    </div>
  );
}
