import { useEffect, useMemo, useRef } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { COUNTRY_CODES, TAX_REGIMES, type RegisterDto, type TaxRegime } from "@nodedr-restaurant/types";
import { Label } from "@/components/ui/label";
import { countryOptions } from "@/lib/countries";
import { useI18n } from "@/lib/i18n/context";
import { dialCode, suggestCurrency, suggestRegion } from "../../../../mobile/www/pos/lib/region-currency.js";

const EU_COUNTRIES = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI SE".split(" ");

function taxPreset(country: string): TaxRegime {
  if (country === "IN") return "INDIA_GST";
  if (country === "US") return "US_SALES_TAX";
  if (country === "ES") return "ES_IVA";
  return EU_COUNTRIES.includes(country) ? "EU_VAT" : "CUSTOM";
}

const selectClass = "h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-base text-foreground focus-visible:outline-ring aria-invalid:border-destructive md:text-sm";

/** The value already chosen always stays selectable, even if this browser's list spells it differently. */
function including(list: string[], value: string | undefined): string[] {
  return value && !list.includes(value) ? [value, ...list] : list;
}

export function RegionalFields({ form, children }: { form: UseFormReturn<RegisterDto>; children?: React.ReactNode }) {
  const { locale, t } = useI18n();
  const { register, setValue, getFieldState, control, formState: { errors } } = form;
  const [country, currency, timezone, taxRegime] = useWatch({
    control,
    name: ["regionalSettings.country", "regionalSettings.currency", "regionalSettings.timezone", "regionalSettings.taxRegime"],
  });
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const currencyNames = useMemo(() => new Intl.DisplayNames([locale], { type: "currency" }), [locale]);
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const suggested = suggestRegion(navigator.languages?.length ? navigator.languages : [navigator.language]);
    if (COUNTRY_CODES.includes(suggested) && !getFieldState("regionalSettings.country").isDirty) {
      setValue("regionalSettings.country", suggested);
      setValue("regionalSettings.currency", suggestCurrency(suggested));
      setValue("regionalSettings.taxRegime", taxPreset(suggested));
    }
    if (!getFieldState("regionalSettings.timezone").isDirty) {
      setValue("regionalSettings.timezone", Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    }
  }, [getFieldState, setValue]);

  const regional = errors.regionalSettings;
  // A problem inside the folded part must be visible.
  useEffect(() => {
    if ((regional?.currency || regional?.timezone || errors.branchName) && details.current) details.current.open = true;
  }, [regional?.currency, regional?.timezone, errors.branchName]);

  const currencies = including(Intl.supportedValuesOf?.("currency") ?? [], currency);
  const zones = including(["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])], timezone);

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="country">{t("signup.country")}</Label>
      <select id="country" className={selectClass} required aria-invalid={!!regional?.country} {...register("regionalSettings.country", {
        onChange: (event) => {
          const next: string = event.target.value;
          if (!getFieldState("regionalSettings.currency").isDirty) setValue("regionalSettings.currency", suggestCurrency(next));
          if (!getFieldState("regionalSettings.taxRegime").isDirty) setValue("regionalSettings.taxRegime", taxPreset(next));
        },
      })}>
        <option value="">{t("signup.chooseCountry")}</option>
        {countries.map(({ code, name }) => <option key={code} value={code}>{`${name} ${dialCode(code)}`.trim()}</option>)}
      </select>
      {regional?.country && <p role="alert" className="text-xs text-destructive">{t("signup.chooseCountry")}</p>}

      <details ref={details} className="group text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 text-muted-foreground [&::-webkit-details-marker]:hidden">
          {country && <span className="tabular-nums">{[currency, timezone?.replaceAll("_", " "), t(`signup.tax.${taxRegime}`)].filter(Boolean).join(" · ")}</span>}
          <span className="font-medium text-foreground underline underline-offset-4">{t("signup.change")}</span>
        </summary>
        <div className="grid gap-3 pt-2">
          {children}
          <div className="grid gap-2">
            <Label htmlFor="currency">{t("signup.currency")}</Label>
            <select id="currency" className={selectClass} aria-invalid={!!regional?.currency} {...register("regionalSettings.currency")}>
              {currencies.map((code) => <option key={code} value={code}>{`${code} · ${currencyNames.of(code)}`}</option>)}
            </select>
            {regional?.currency && <p role="alert" className="text-xs text-destructive">{t("signup.invalidCurrency")}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="timezone">{t("signup.timezone")}</Label>
            <select id="timezone" className={selectClass} aria-invalid={!!regional?.timezone} {...register("regionalSettings.timezone")}>
              {zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </select>
            {regional?.timezone && <p role="alert" className="text-xs text-destructive">{t("signup.invalidTimezone")}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="taxRegime">{t("signup.tax")}</Label>
            <select id="taxRegime" className={selectClass} {...register("regionalSettings.taxRegime")}>
              {TAX_REGIMES.map((regime) => <option key={regime} value={regime}>{t(`signup.tax.${regime}`)}</option>)}
            </select>
          </div>
        </div>
      </details>
    </div>
  );
}
