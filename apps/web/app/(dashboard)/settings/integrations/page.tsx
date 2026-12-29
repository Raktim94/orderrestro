"use client";

import { copyText } from "@/lib/copy";
import { useStaffFormat, type StaffFormat } from "@/hooks/use-staff-format";
import { type Translate, useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { AlertTriangle, CheckCircle2, CircleDashed, Copy, KeyRound, Link2, PauseCircle, ShieldAlert, Webhook } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import { Switch } from "@/components/ui/switch";
import {
  useIntegrationActions,
  useIntegrationHub,
  useIntegrationLogs,
  type IntegrationProviderInfo,
  type IntegrationStatus,
} from "@/hooks/use-integration-hub";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

// Status is always words plus an icon, never colour alone.
const STATUS: Record<IntegrationStatus, { label: string; Icon: typeof CheckCircle2; tone: string }> = {
  NOT_CONNECTED: { label: "Not connected", Icon: CircleDashed, tone: "text-muted-foreground" },
  PENDING_CONFIGURATION: { label: "Pending configuration", Icon: AlertTriangle, tone: "text-warning" },
  CONNECTED: { label: "Connected", Icon: CheckCircle2, tone: "text-success" },
  SYNC_ERROR: { label: "Synchronization error", Icon: ShieldAlert, tone: "text-destructive" },
  AUTH_EXPIRED: { label: "Authentication expired", Icon: ShieldAlert, tone: "text-destructive" },
  DISABLED: { label: "Disabled", Icon: PauseCircle, tone: "text-muted-foreground" },
};

const when = (t: Translate, fmt: StaffFormat, s: string | null) => (s ? new Date(s).toLocaleString(fmt.localeTag) : t("Never"));

function StatusBadge({ status, waiting }: { status: IntegrationStatus; waiting?: boolean }) {
  const { t } = useI18n();
  const { label: plain, Icon, tone } = STATUS[status];
  const label = waiting && status === "PENDING_CONFIGURATION" ? "Waiting for first order" : plain;
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${tone}`}>
      <Icon className="h-4 w-4" aria-hidden />
      {t(label)}
    </span>
  );
}

const SAMPLE_PAYLOAD = `{
  "event": "order.created",
  "orderId": "ZOM-10231",
  "paymentMode": "PREPAID",
  "customer": { "name": "Asha", "phone": "9876500011" },
  "delivery": { "address": "12 MG Road", "pincode": "560001" },
  "items": [{ "name": "Paneer Tikka", "quantity": 2 }]
}`;

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={t("Copy {label}", { label })}
      onClick={() => {
        void copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }).catch(() => toast.error(t("Could not copy")));
      }}
    >
      <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden />
      {done ? t("Copied") : t("Copy")}
    </Button>
  );
}

// A home or shop network address, which no delivery partner can reach.
const isLocalOnly = (host: string) =>
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])|\.local$/.test(host);

const webhookUrl = (p: IntegrationProviderInfo) =>
  `${typeof window === "undefined" ? "" : window.location.origin}${p.webhookPath}`;

function NextSteps({ p }: { p: IntegrationProviderInfo }) {
  const { t } = useI18n();
  const url = webhookUrl(p);
  const local = typeof window !== "undefined" && isLocalOnly(window.location.hostname);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm text-foreground">
      <p className="font-medium">{t("Saved. Two steps are left:")}</p>
      <ol className="flex list-decimal flex-col gap-2 pl-5">
        <li>
          {t("Give your delivery partner this web address and your secret.")}
          <span className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-secondary px-2 py-1 text-xs">{url}</code>
            <CopyButton text={url} label={t("webhook URL")} />
          </span>
        </li>
        <li>{t("Ask them to send a test order. This card turns Connected when it arrives.")}</li>
      </ol>
      {local && (
        <p role="alert" className="flex items-start gap-2 text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t("This address only works inside your restaurant, so your delivery partner cannot reach it. Open OrderRestro from a public https address first.")}
        </p>
      )}
      <p className="text-muted-foreground">{t("Until it is connected, keep accepting orders in the delivery app.")}</p>
    </div>
  );
}

function WebhookDetails({ p }: { p: IntegrationProviderInfo }) {
  const { t } = useI18n();
  if (!p.webhookPath) return null;
  const url = webhookUrl(p);
  const urbanpiper = p.key === "urbanpiper";
  return (
    <details className="rounded-lg border border-border bg-secondary/40 p-3 text-xs">
      <summary className="cursor-pointer font-medium text-foreground">{t("Technical details for your delivery partner")}</summary>
      {urbanpiper ? (
        <div className="mt-2 flex flex-col gap-2 text-muted-foreground">
          <p>{t("In UrbanPiper, add a webhook for each event type below with this address and this header. The header value is your secret.")}</p>
          <code className="break-all rounded bg-background px-2 py-1 text-foreground">{url}</code>
          <code className="rounded bg-background px-2 py-1 text-foreground">order_placed, order_status_update</code>
          <code className="rounded bg-background px-2 py-1 text-foreground">X-OrderRestro-Secret</code>
          <p>{t("Dish and option names in UrbanPiper must match your menu. With more than one branch, set each store's merchant reference ID to the branch ID.")}</p>
        </div>
      ) : (
      <div className="mt-2 flex flex-col gap-2 text-muted-foreground">
        <p>{t("This connection needs signed requests. The server must be reachable from the internet (a Cloudflare Tunnel works).")}</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1 text-foreground">{url}</code>
          <CopyButton text={url} label={t("webhook URL")} />
        </div>
        <p>
          {t("Send")} <code>POST</code> {t("JSON with headers")} <code>X-OrderRestro-Timestamp</code> {t("(unix seconds) and")} <code>X-OrderRestro-Signature: sha256=HMAC_SHA256(secret, timestamp + &quot;.&quot; + body)</code>{t(". Items are matched by menu item name or id; prices always come from your menu. Send")} <code>{`{"event":"ping"}`}</code> {t("to test — this card turns Connected only when a correctly signed event arrives.")}
        </p>
        <pre className="overflow-x-auto rounded bg-background p-2 text-foreground">{SAMPLE_PAYLOAD}</pre>
        <p>{t("Orders arrive as online orders waiting for acceptance. Cancel with")} <code>order.cancelled</code>{t(". Full reference: docs/INTEGRATIONS.md.")}</p>
      </div>
      )}
    </details>
  );
}

function ProviderCard({ p, onConfigure }: { p: IntegrationProviderInfo; onConfigure: () => void }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
  const { test, setEnabled, disconnect } = useIntegrationActions();
  const { note, clear, toast } = useNoteToast();
  const [showLog, setShowLog] = useState(false);
  const logs = useIntegrationLogs(showLog ? p.key : null);
  const c = p.connection;
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : t("Something went wrong"));
  const unsupported = !p.capabilities.receiveOrders && !p.capabilities.webhooks;

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[18px] font-medium text-foreground">{t(p.name)}</h3>
          <p className="text-sm text-muted-foreground">{t(p.description)}</p>
        </div>
        {c && (
          <div className="flex shrink-0 items-center gap-2">
            <Label htmlFor={`en-${p.key}`} className="text-xs text-muted-foreground">
              {c.enabled ? t("Enabled") : t("Disabled")}
            </Label>
            <Switch
              id={`en-${p.key}`}
              checked={c.enabled}
              disabled={setEnabled.isPending}
              onCheckedChange={(enabled) => setEnabled.mutate({ provider: p.key, enabled }, { onError: fail })}
            />
          </div>
        )}
      </div>

      <StatusBadge status={c?.status ?? "NOT_CONNECTED"} waiting={Boolean(p.webhookPath)} />

      {p.webhookPath && c?.enabled && c.status !== "CONNECTED" && <NextSteps p={p} />}

      {unsupported && (
        <p className="rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">{t("Live order sync is not active for {name}. {requirements}", { name: t(p.name), requirements: p.requirements ? t(p.requirements) : "" })}</p>
      )}

      <WebhookDetails p={p} />

      {c && (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
          <div className="flex gap-1.5"><dt className="text-muted-foreground">{p.accountIdLabel ? t(p.accountIdLabel) : t("Account")}:</dt><dd className="min-w-0 break-words text-foreground">{c.externalAccountId ?? "—"}</dd></div>
          <div className="flex gap-1.5"><dt className="text-muted-foreground">{t("Last checked:")}</dt><dd className="text-foreground">{when(t, fmt, c.lastSyncAt)}</dd></div>
          <div className="flex gap-1.5"><dt className="text-muted-foreground">{t("Last success:")}</dt><dd className="text-foreground">{when(t, fmt, c.lastSuccessAt)}</dd></div>
          {c.lastError && (
            <div className="flex gap-1.5 sm:col-span-2"><dt className="text-muted-foreground">{t("Last error:")}</dt><dd className="min-w-0 break-words text-destructive">{c.lastError}</dd></div>
          )}
        </dl>
      )}

      <StatusNote note={note} onClear={clear} />

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={onConfigure}>{c ? t("Configure") : t("Connect")}</Button>
        {c && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!c.enabled || test.isPending}
              onClick={() =>
                test.mutate(p.key, {
                  onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.warning(r.message)),
                  onError: fail,
                })
              }
            >
              {test.isPending ? t("Checking…") : p.webhookPath ? t("Check status") : t("Test connection")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
              {t("Activity")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={disconnect.isPending}
              onClick={() => {
                confirm({
                  title: t("Disconnect {name}? The saved credentials and activity log are deleted.", { name: t(p.name) }),
                  destructive: true,
                  confirmLabel: t("Confirm"),
                  onConfirm: () => disconnect.mutate(p.key, { onError: fail }),
                });
              }}
            >
              {t("Disconnect")}
            </Button>
          </>
        )}
      </div>

      {showLog && (
        <ul className="flex max-h-48 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
          {logs.isLoading && <li className="p-2 text-muted-foreground">{t("Loading…")}</li>}
          {logs.data?.length === 0 && <li className="p-2 text-muted-foreground">{t("No activity yet.")}</li>}
          {logs.data?.map((l) => (
            <li key={l.id} className="flex gap-2 p-2">
              <span className="shrink-0 text-muted-foreground">{new Date(l.createdAt).toLocaleString(fmt.localeTag)}</span>
              <Badge variant="secondary" className="shrink-0">{l.level}</Badge>
              <span className="min-w-0 break-words text-foreground">{l.message}</span>
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </Card>
  );
}

function ConfigureDialog({ p, onClose }: { p: IntegrationProviderInfo; onClose: () => void }) {
  const { t } = useI18n();
  const { save } = useIntegrationActions();
  const { note, clear, toast } = useNoteToast();
  const [account, setAccount] = useState(p.connection?.externalAccountId ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // Blank secret fields are not sent, so a saved secret is kept unless replaced.
    const credentials = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ""));
    save.mutate(
      { provider: p.key, externalAccountId: account || undefined, credentials },
      { onSuccess: onClose, onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not save")) },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{p.connection ? t("Configure") : t("Connect")} {t(p.name)}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          {p.webhookPath
            ? t("{name} does not give you this secret. Create it here, copy it, and give it to your delivery partner. It is stored encrypted and is not shown again.", { name: t(p.name) })
            : t("Enter the details {name} gave your restaurant. They are stored encrypted and are never shown again.", { name: t(p.name) })}
        </p>
        <form onSubmit={submit} className="flex flex-col gap-3" autoComplete="off">
          {p.accountIdLabel && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hub-account">{t(p.accountIdLabel)}</Label>
              <Input id="hub-account" value={account} maxLength={120} onChange={(e) => setAccount(e.target.value)} />
            </div>
          )}
          {p.credentialFields.map((f) => {
            const isSet = p.connection?.credentialsSet[f.key];
            return (
              <div key={f.key} className="flex flex-col gap-1.5">
                <Label htmlFor={`hub-${f.key}`}>
                  {t(f.label)}
                  {f.required ? "" : t(" (optional)")}
                </Label>
                {f.help && <p className="text-xs text-muted-foreground">{t(f.help)}</p>}
                {f.key === "webhookSecret" && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const b = new Uint8Array(24);
                        crypto.getRandomValues(b);
                        const v = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
                        setValues({ ...values, [f.key]: v });
                      }}
                    >
                      {t("Generate secret")}
                    </Button>
                    {values[f.key] && <CopyButton text={values[f.key]} label={t("secret")} />}
                  </div>
                )}
                <Input
                  id={`hub-${f.key}`}
                  type={f.secret && f.key !== "webhookSecret" ? "password" : "text"}
                  autoComplete="off"
                  maxLength={500}
                  placeholder={isSet ? t("Saved — leave blank to keep") : ""}
                  value={values[f.key] ?? ""}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                />
              </div>
            );
          })}
          <StatusNote note={note} onClear={clear} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t("Cancel")}</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? t("Saving…") : t("Save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkCard({ href, icon: Icon, title, text }: { href: string; icon: typeof Webhook; title: string; text: string }) {
  const { t } = useI18n();
  return (
    <Link
      href={href}
      className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-5 outline-none transition hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary"
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <h3 className="text-[18px] font-medium text-foreground">{title}</h3>
        <p className="text-sm text-muted-foreground">{text}</p>
        <span className="mt-2 inline-block text-sm font-medium text-primary group-hover:underline">{t("Open")}</span>
      </div>
    </Link>
  );
}

export default function IntegrationsPage() {
  const { t } = useI18n();
  const { data, isLoading, isError, error } = useIntegrationHub();
  const [configuring, setConfiguring] = useState<string | null>(null);
  const delivery = data?.filter((p) => p.category === "FOOD_DELIVERY") ?? [];
  const requirements = delivery.find((provider) => provider.webhookPath)?.requirements;
  const current = data?.find((p) => p.key === configuring);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Settings")}</h1>
        <p className="text-sm text-muted-foreground">{t("Connect OrderRestro to the platforms you use")}</p>
      </div>
      <SettingsTabs />

      <section aria-labelledby="int-delivery" className="flex flex-col gap-3">
        <h2 id="int-delivery" className="text-[20px] font-medium text-foreground">{t("Food delivery platforms")}</h2>
        {requirements && (
          <p className="text-sm text-muted-foreground">{t(requirements)}</p>
        )}
        {isLoading ? (
          <Skeleton className="h-40 rounded-2xl" />
        ) : isError ? (
          <p role="alert" className="text-sm text-destructive">
            {error instanceof ApiError ? error.message : t("Could not load integrations")}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {delivery.map((p) => (
              <ProviderCard key={p.key} p={p} onConfigure={() => setConfiguring(p.key)} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="int-dev" className="flex flex-col gap-3">
        <h2 id="int-dev" className="text-[20px] font-medium text-foreground">{t("Automation, webhooks and custom API")}</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <LinkCard href="/settings/webhooks" icon={Webhook} title={t("Outgoing webhooks")} text={t("Send signed order and reservation events to your own systems, with delivery history and retries.")} />
          <LinkCard href="/settings/api-keys" icon={KeyRound} title={t("API access")} text={t("Create scoped, expiring API keys so your website or other software can place and read orders.")} />
        </div>
      </section>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("Payment gateway, accounting, marketing and messaging connectors are not built yet, so they are not listed here.")}
      </p>

      {current && <ConfigureDialog key={current.key} p={current} onClose={() => setConfiguring(null)} />}
    </div>
  );
}
