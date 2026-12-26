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

export interface ConfirmRequest {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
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
              } finally {
                setBusy(false);
                setRequest(null);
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
