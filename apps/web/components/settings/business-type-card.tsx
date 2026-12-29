"use client";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { useUpdateBranchSettings, type BranchSettings } from "@/hooks/use-settings";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

export function BusinessTypeCard({ branchId, branch }: { branchId: string | null; branch: BranchSettings }) {
  const { t } = useI18n();
  const update = useUpdateBranchSettings(branchId);
  return (
    <Card className="flex flex-col gap-2 p-6">
      <Label htmlFor="business-type" className="text-[18px] font-medium text-foreground">{t("Business type")}</Label>
      <select
        id="business-type"
        className={`${selectClass} max-w-xs`}
        value={branch.businessType}
        disabled={update.isPending}
        onChange={(e) =>
          update.mutate(
            { businessType: e.target.value as BranchSettings["businessType"] },
            { onError: (err) => toast.error(err instanceof Error ? err.message : t("Could not save")) },
          )
        }
      >
        <option value="RESTAURANT">{t("Restaurant")}</option>
        <option value="BAR">{t("Bar")}</option>
        <option value="RESTAURANT_BAR">{t("Restaurant + Bar")}</option>
      </select>
    </Card>
  );
}
