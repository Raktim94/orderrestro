"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";
import { ApiError } from "@/lib/api";

export interface ConfirmRequest {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  dismissKey?: string;
  onConfirm: () => void | Promise<void>;
}

/**
 * In-app replacement for window.confirm(), which kiosk/PWA tablets may
 * silently suppress (see cancel-order-dialog.tsx and #611). Render {dialog}
 * once in the component, then call confirm({ ... }) instead of the browser
 * prompt.
 */
export function useConfirm() {
  const { t } = useI18n();
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [dontShow, setDontShow] = useState(false);

  const STORAGE_KEY = "nodedr-confirm-dismissed";

  const isDismissed = (key: string): boolean => {
    if (typeof window === "undefined") return false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const set = new Set(JSON.parse(raw));
      return set.has(key);
    } catch {
      return false;
    }
  };

  const dismiss = (key: string): void => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const set = raw ? new Set(JSON.parse(raw)) : new Set();
      set.add(key);
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
    } catch {
      // storage may be blocked in private mode; ignore
    }
  };
  const [busy, setBusy] = useState(false);

  const dialog = (
    <Dialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open && !busy) setRequest(null);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{request?.title}</DialogTitle>
          {request?.description && (
            <DialogDescription>{request.description}</DialogDescription>
          )}
            {request?.dismissKey && !isDismissed(request.dismissKey) && (
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <input id="dont-show-again" type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
                <label htmlFor="dont-show-again" className="cursor-pointer select-none">{t("confirm.dontShowAgain")}</label>
              </div>
            )}
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setRequest(null)}
            disabled={busy}
          >
            {request?.cancelLabel ?? t("Cancel")}
          </Button>
          <Button
            variant={request?.destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={async () => {
              if (!request) return;
              try {
                setBusy(true);
                await request.onConfirm();
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : t("Something went wrong"));
              } finally {
                setBusy(false);
                setRequest(null);
                if (dontShow && request.dismissKey) dismiss(request.dismissKey);
              }
            }}
          >
            {request?.confirmLabel ?? t("Confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { confirm: setRequest, dialog };
}
