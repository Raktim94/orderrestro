"use client";

import { useDisplaySettings } from "@/hooks/use-settings";

/** True for bar and restaurant + bar branches. A plain restaurant sees none of the bar fields. */
export function useIsBar(branchId: string | null) {
  const type = useDisplaySettings(branchId).data?.branch.businessType;
  return type === "BAR" || type === "RESTAURANT_BAR";
}
