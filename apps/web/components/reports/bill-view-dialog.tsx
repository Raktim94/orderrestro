"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Printer } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { openReceiptPrint } from "@/lib/print";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/lib/toast";
import { api, ApiError } from "@/lib/api";

interface Bill {
  orderNumber: string;
  type: string;
  status: string;
  billedAt: string | null;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  tipAmount: string;
  totalAmount: string;
  guestName: string | null;
  guestPhone: string | null;
  customer: { name: string; phone: string | null } | null;
  table: { number: string; name: string | null } | null;
  createdBy: { name: string } | null;
  items: { id: string; quantity: number; nameSnapshot: string; lineTotal: string; status: string }[];
  payments: { id: string; method: string; amount: string; reference: string | null }[];
  refunds: { id: string; amount: string; method: string; reason: string | null }[];
}

const EDITABLE_METHODS = ["CASH", "CARD", "UPI", "OTHER"];

// One bill opened from a report: view it, print it or save it as PDF, and (owner and administrators only) correct the
// guest details or how it was paid. Items and totals never change here; money is corrected with a refund.
export function BillViewDialog({
  branchId,
  orderId,
  onClose,
  onOpenOrder,
}: {
  branchId: string | null;
  orderId: string | null;
  onClose: () => void;
  /** Till staff: jump to the full order window (refunds and so on). */
  onOpenOrder?: (orderId: string) => void;
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "bill", branchId, orderId],
    queryFn: () => api.get<Bill>(`/reports/bills/${orderId}?branchId=${branchId}`),
    enabled: !!branchId && !!orderId,
    retry: false,
  });
  const money = (v: string) => fmt.currency(Number(v));
  const { data: me } = useCurrentUser();
  const role = me?.user.roleName;
  const canEdit = (role === "OWNER" || role === "ADMINISTRATOR") && data?.status === "PAID";
  const canPrint = hasPermission(me?.user, "bills.print");
  // Keyed by bill, so opening another one never shows a half-edited form.
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Dialog open={!!orderId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t("Bill")} {data?.orderNumber ?? ""}
            {data && <Badge variant="secondary" className="font-normal">{fmt.code(data.status)}</Badge>}
          </DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <Skeleton className="h-40" />
        ) : error ? (
          <p className="text-sm text-destructive">{error instanceof ApiError ? error.message : t("Could not load this bill")}</p>
        ) : data && editing === orderId && branchId && orderId ? (
          <EditBillForm bill={data} branchId={branchId} orderId={orderId} onDone={() => setEditing(null)} />
        ) : data ? (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-muted-foreground">
              {data.billedAt ? new Date(data.billedAt).toLocaleString(fmt.localeTag) : t("Not billed")} · {fmt.code(data.type)}
              {data.table && t(" · table {number}", { number: data.table.number })} · {data.guestName ?? data.customer?.name ?? t("Walk-in")}
              {data.createdBy && t(" · billed by {name}", { name: data.createdBy.name })}
            </p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {data.items.map((i) => (
                <li key={i.id} className="flex justify-between px-3 py-2">
                  <span className={i.status === "CANCELLED" ? "text-muted-foreground line-through" : ""}>{i.quantity}× {i.nameSnapshot}</span>
                  <span className="tabular-nums">{money(i.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <dl className="flex flex-col gap-1 rounded-lg bg-secondary/40 px-3 py-2 tabular-nums">
              <div className="flex justify-between"><dt>{t("Subtotal")}</dt><dd>{money(data.subtotal)}</dd></div>
              {Number(data.discountAmount) > 0 && <div className="flex justify-between"><dt>{t("Discount")}</dt><dd>−{money(data.discountAmount)}</dd></div>}
              {Number(data.taxAmount) > 0 && <div className="flex justify-between"><dt>{t("Tax included")}</dt><dd>{money(data.taxAmount)}</dd></div>}
              {Number(data.tipAmount) > 0 && <div className="flex justify-between"><dt>{t("Tip")}</dt><dd>{money(data.tipAmount)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>{t("Total")}</dt><dd>{money(data.totalAmount)}</dd></div>
            </dl>
            {data.payments.length > 0 && (
              <p className="text-muted-foreground">{t("Paid: {join}", { join: data.payments.map((p) => `${fmt.code(p.method)} ${money(p.amount)}${p.reference ? ` (${p.reference})` : ""}`).join(" + ") })}</p>
            )}
            {data.refunds.length > 0 && (
              <p className="text-muted-foreground">{t("Refunded: {join}", { join: data.refunds.map((r) => `${money(r.amount)} by ${fmt.code(r.method)}${r.reason ? ` — ${r.reason}` : ""}`).join("; ") })}</p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {onOpenOrder && orderId && (
                <Button type="button" variant="ghost" className="mr-auto" onClick={() => onOpenOrder(orderId)}>{t("Open order")}</Button>
              )}
              {canEdit && (
                <Button type="button" variant="outline" onClick={() => setEditing(orderId)}>
                  <Pencil className="h-4 w-4" /> {t("Edit bill")}
                </Button>
              )}
              {canPrint && branchId && orderId && (
                <Button type="button" onClick={() => openReceiptPrint(t, orderId, branchId, { locale: fmt.localeTag })}>
                  <Printer className="h-4 w-4" /> {t("Print / Save PDF")}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EditBillForm({ bill, branchId, orderId, onDone }: { bill: Bill; branchId: string; orderId: string; onDone: () => void }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const qc = useQueryClient();
  const [guestName, setGuestName] = useState(bill.guestName ?? "");
  const [guestPhone, setGuestPhone] = useState(bill.guestPhone ?? "");
  const [methods, setMethods] = useState<Record<string, string>>(() => Object.fromEntries(bill.payments.map((p) => [p.id, p.method])));
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/reports/bills/${orderId}?branchId=${branchId}`, {
        guestName,
        guestPhone,
        payments: bill.payments.filter((p) => methods[p.id] !== p.method).map((p) => ({ id: p.id, method: methods[p.id] })),
        reason,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : t("Could not save changes")),
  });
  return (
    <form
      className="flex flex-col gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="bill-guest">{t("Guest name")}</Label>
        <Input id="bill-guest" value={guestName} maxLength={120} onChange={(e) => setGuestName(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="bill-phone">{t("Guest phone")}</Label>
        <Input id="bill-phone" type="tel" value={guestPhone} maxLength={30} onChange={(e) => setGuestPhone(e.target.value)} />
      </div>
      {bill.payments.map((p) =>
        EDITABLE_METHODS.includes(p.method) ? (
          <div key={p.id} className="flex items-center justify-between gap-3">
            <Label htmlFor={`bill-pay-${p.id}`}>{t("Payment method")} · {fmt.currency(Number(p.amount))}</Label>
            <select
              id={`bill-pay-${p.id}`}
              className="h-10 rounded-lg border border-border bg-card px-2"
              value={methods[p.id]}
              onChange={(e) => setMethods((m) => ({ ...m, [p.id]: e.target.value }))}
            >
              {EDITABLE_METHODS.map((m) => (
                <option key={m} value={m}>{fmt.code(m)}</option>
              ))}
            </select>
          </div>
        ) : null,
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="bill-reason">{t("Reason for the change")}</Label>
        <Input id="bill-reason" required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t("Items and totals cannot be changed on a paid bill. Use a refund to correct money.")}</p>
      {save.isError && <p className="text-destructive" role="alert">{save.error instanceof ApiError ? save.error.message : t("That change could not be saved.")}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>{t("Cancel")}</Button>
        <Button type="submit" disabled={save.isPending || reason.trim().length < 3}>{t("Save changes")}</Button>
      </div>
    </form>
  );
}
