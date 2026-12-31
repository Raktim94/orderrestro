"use client";

import { registerSchema, type RegisterDto } from "@nodedr-restaurant/types";
import { useSetupStatus } from "@/hooks/use-setup-status";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { useRegister } from "@/hooks/use-auth";
import { useI18n } from "@/lib/i18n/context";
import { signupErrorKey } from "@/lib/signup-error";
import { formResolver } from "@/lib/form-validation";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { LOCALE_TAGS } from "@/lib/i18n/locales";

// The browser and the server can ship different ICU currency names and time zone lists.
const RegionalFields = dynamic(() => import("./regional-fields").then(module => module.RegionalFields), { ssr: false });

export default function SignupPage() {
  const { locale, t } = useI18n();
  const status = useSetupStatus();
  // Fail closed: an unreachable backend is never permission to show the form.
  if (status.isLoading) return <main lang={LOCALE_TAGS[locale]} className="flex flex-1 items-center justify-center" aria-busy="true" />;
  if (status.isError || !status.data) {
    return (
      <SignupNotice title={t("signup.closedTitle")} body={t("signup.statusError")}>
        <Button type="button" className="h-11" onClick={() => void status.refetch()}>{t("signup.retry")}</Button>
      </SignupNotice>
    );
  }
  if (!status.data.signupOpen) {
    return (
      <SignupNotice title={t("signup.closedTitle")} body={t("signup.closedBody")}>
        <Link href="/login" className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground">{t("signup.signIn")}</Link>
      </SignupNotice>
    );
  }
  return <SignupForm setupTokenRequired={status.data.setupTokenRequired} />;
}

function SignupNotice({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  const { locale } = useI18n();
  return (
    <main lang={LOCALE_TAGS[locale]} className="relative flex flex-1 items-center justify-center bg-background px-4 py-10">
      <div className="absolute end-4 top-4 z-10">
        <LanguageSwitcher compact />
      </div>
      <div className="flex w-full max-w-md flex-col items-center gap-4 text-center">
        <Link href="/"><Logo size={44} /></Link>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p role="status" className="text-sm text-muted-foreground">{body}</p>
        {children}
      </div>
    </main>
  );
}

/** What people call their place. A café runs exactly like a restaurant, so it is saved as one. */
const PLACES = [
  { key: "RESTAURANT", value: "RESTAURANT", art: "restaurant" },
  { key: "CAFE", value: "RESTAURANT", art: "cafe" },
  { key: "BAR", value: "BAR", art: "bar" },
  { key: "RESTAURANT_BAR", value: "RESTAURANT_BAR", art: "both" },
] as const;

/** The fields each step checks before moving on. */
const STEP_FIELDS = {
  2: ["restaurantName", "branchName", "regionalSettings.country", "regionalSettings.currency", "regionalSettings.timezone"],
} as const;

function Scene({ name, className }: { name: string; className: string }) {
  // Decorative, self-animating SVG (it honours reduced motion itself); next/image would rasterise nothing useful.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/onboarding/${name}.svg`} alt="" width={240} height={180} className={className} />;
}

function SignupForm({ setupTokenRequired }: { setupTokenRequired: boolean }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const register = useRegister();
  const { note, clear, toast } = useNoteToast();
  const prefersReducedMotion = useReducedMotion();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const defaultBranch = t("signup.mainBranch");
  const form = useForm<RegisterDto>({
    resolver: formResolver(registerSchema),
    defaultValues: { businessType: "RESTAURANT", branchName: defaultBranch, regionalSettings: { country: "", currency: "", timezone: "", taxRegime: "CUSTOM" } },
  });
  const {
    register: field,
    handleSubmit,
    resetField,
    setValue,
    setError,
    setFocus,
    trigger,
    formState: { dirtyFields, errors },
  } = form;
  const [art, setArt] = useState<(typeof PLACES)[number]["art"]>("restaurant");

  useEffect(() => {
    if (!dirtyFields.branchName) resetField("branchName", { defaultValue: defaultBranch });
  }, [defaultBranch, dirtyFields.branchName, resetField]);

  // A new step is a new screen: put the reader and the keyboard at its start.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);

  const onSubmit = (dto: RegisterDto) => {
    register.mutate(dto, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: ["auth", "setup-status"] });
        router.push("/dashboard");
      },
      onError: (err) => {
        toast.error(signupErrorKey(err));
      },
    });
  };

  const nextFromPlace = async () => {
    if (!(await trigger(STEP_FIELDS[2], { shouldFocus: true }))) return;
    if (!form.getValues("regionalSettings.country")) {
      setError("regionalSettings.country", { type: "required" });
      setFocus("regionalSettings.country");
      return;
    }
    setStep(3);
  };

  const title = step === 1 ? t("signup.who") : step === 2 ? t("signup.place") : t("signup.you");

  return (
    <main lang={LOCALE_TAGS[locale]} className="relative flex flex-1 flex-col items-center bg-background px-4 pb-10 sm:justify-center">
      <div className="flex w-full max-w-4xl items-center justify-between py-4">
        <Link href="/" aria-label="OrderRestro"><Logo size={36} /></Link>
        <LanguageSwitcher compact />
      </div>

      <div className="w-full max-w-4xl">
        <ol className="mx-auto mb-6 flex w-40 gap-1.5" aria-label={t("signup.step", { n: step })}>
          {[1, 2, 3].map((n) => (
            <li key={n} aria-current={n === step ? "step" : undefined} className={`h-1 flex-1 rounded-full transition-colors duration-200 ${n <= step ? "bg-primary" : "bg-border"}`} />
          ))}
        </ol>

        <motion.div
          key={step}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={step === 1 ? "" : "grid items-center gap-6 md:grid-cols-2 md:gap-12"}
        >
          {step !== 1 && <Scene name={art} className="mx-auto h-auto w-56 md:w-full md:max-w-md" />}
          <div className={step === 1 ? "" : "mx-auto w-full max-w-sm"}>
            <h1 ref={heading} tabIndex={-1} className={`display-title mb-6 text-[2rem] leading-tight font-semibold text-balance text-foreground outline-none sm:text-[2.5rem] ${step === 1 ? "text-center" : "text-center md:text-start"}`}>
              {title}
            </h1>

            {step === 1 && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {PLACES.map((place) => (
                  <button
                    key={place.key}
                    type="button"
                    onClick={() => { setValue("businessType", place.value); setArt(place.art); setStep(2); }}
                    className="group flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-border bg-card p-3 text-start transition-[border-color,box-shadow,transform] duration-150 hover:border-primary hover:shadow-lg focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98] motion-safe:hover:-translate-y-1 sm:flex-col sm:gap-3 sm:p-4 sm:text-center"
                  >
                    <Scene name={place.art} className="h-auto w-24 shrink-0 sm:w-full" />
                    <span className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:items-stretch sm:self-stretch">
                      <span className="text-base font-semibold text-balance text-foreground sm:flex sm:min-h-12 sm:items-center sm:justify-center">{t(`signup.type.${place.key}`)}</span>
                      {/* The visible "where to click". Part of the card's button, not a second control. */}
                      <span aria-hidden="true" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                        {t("signup.choose")}
                        <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180" />
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Steps 2 and 3 stay mounted so nothing typed or suggested is lost. */}
            <form
              noValidate
              hidden={step === 1}
              onSubmit={(event) => {
                if (step === 2) { event.preventDefault(); void nextFromPlace(); return; }
                void handleSubmit(onSubmit)(event);
              }}
            >
              <div className={step === 2 ? "flex flex-col gap-4" : "hidden"}>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="restaurantName">{t("signup.restaurant")}</Label>
                  <Input id="restaurantName" className="h-11" autoComplete="organization" aria-invalid={!!errors.restaurantName} aria-describedby={errors.restaurantName ? "restaurant-error" : undefined} {...field("restaurantName")} />
                  {errors.restaurantName && <p id="restaurant-error" className="text-xs text-destructive">{t("signup.restaurantRequired")}</p>}
                </div>
                <RegionalFields form={form}>
                  <div className="grid gap-2">
                    <Label htmlFor="branchName">{t("signup.branch")}</Label>
                    <Input id="branchName" className="h-11" aria-invalid={!!errors.branchName} {...field("branchName")} />
                    {errors.branchName && <p role="alert" className="text-xs text-destructive">{t("signup.branchRequired")}</p>}
                  </div>
                </RegionalFields>
              </div>

              <div className={step === 3 ? "flex flex-col gap-4" : "hidden"}>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="ownerName">{t("signup.owner")}</Label>
                  <Input id="ownerName" className="h-11" autoComplete="name" aria-invalid={!!errors.ownerName} aria-describedby={errors.ownerName ? "owner-error" : undefined} {...field("ownerName")} />
                  {errors.ownerName && <p id="owner-error" className="text-xs text-destructive">{t("signup.ownerRequired")}</p>}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="email">{t("signup.email")}</Label>
                  <Input id="email" type="email" className="h-11" autoComplete="email" placeholder={t("signup.emailHint")} aria-invalid={!!errors.email} aria-describedby={errors.email ? "email-error" : undefined} {...field("email")} />
                  {errors.email && <p id="email-error" className="text-xs text-destructive">{t("signup.invalidEmail")}</p>}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="password">{t("signup.password")}</Label>
                  <PasswordInput id="password" className="h-11" autoComplete="new-password" placeholder={t("signup.passwordHint")} aria-invalid={!!errors.password} aria-describedby={errors.password ? "password-error" : undefined} {...field("password")} />
                  {errors.password && <p id="password-error" className="text-xs text-destructive">{t("signup.passwordHint")}</p>}
                </div>
                {setupTokenRequired && (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="setupToken">{t("signup.setupToken")}</Label>
                    <PasswordInput id="setupToken" className="h-11" autoComplete="off" spellCheck={false} aria-describedby="setup-token-hint" {...field("setupToken")} />
                    <p id="setup-token-hint" className="text-xs text-muted-foreground">{t("signup.setupTokenHint")}</p>
                  </div>
                )}
              </div>

              <StatusNote note={note && { ...note, text: t(note.text) }} onClear={clear} />
              <div className="mt-4 flex gap-3">
                <Button type="button" variant="outline" className="h-11 px-5" onClick={() => setStep(step === 3 ? 2 : 1)}>{t("signup.back")}</Button>
                <Button type="submit" className="h-11 flex-1" disabled={register.isPending}>
                  {step === 2 ? t("signup.next") : register.isPending ? t("signup.creating") : t("signup.create")}
                </Button>
              </div>
            </form>
          </div>
        </motion.div>

        <p className="mt-8 text-center text-sm text-muted-foreground">
          {t("signup.haveAccount")}{" "}
          <Link href="/login" className="font-medium text-foreground hover:underline">{t("signup.signIn")}</Link>
        </p>
      </div>
    </main>
  );
}
