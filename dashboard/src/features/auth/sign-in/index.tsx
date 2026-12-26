import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { authQueryOptions } from "@/application/queries";
import { safeRedirect, showPasswordForm, showSetupForm } from "@/application/session";
import { DuckMark } from "@/components/brand";
import { PasswordInput } from "@/components/password-input";
import { ThemeSwitch } from "@/components/theme-switch";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useDirection } from "@/context/direction-provider";
import { ApiError } from "@/domain/errors";
import type { AuthMode, Principal } from "@/domain/types";
import { DIRECTION } from "@/i18n";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { useAuthStore } from "@/stores/auth-store";

function LoginForm({
  onAuthenticated,
}: {
  onAuthenticated: (mode: AuthMode, principal: Principal) => void;
}) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ password: z.string().min(1, t("auth.password")) });
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { password: "" },
  });

  const onSubmit = form.handleSubmit(async ({ password }) => {
    setError(null);
    try {
      const res = await api.login(password);
      onAuthenticated(res.authMode, res.principal);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 429) setError(t("auth.errorRate"));
      else setError(t("auth.errorWrongPassword"));
    }
  });

  return (
    <form onSubmit={onSubmit} data-testid="login-form" className="space-y-4">
      <Form {...form}>
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="login-password">{t("auth.password")}</FormLabel>
              <FormControl>
                <PasswordInput
                  id="login-password"
                  autoComplete="current-password"
                  data-testid="login-password-input"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </Form>
      {error !== null && (
        <p role="alert" className="text-sm text-[var(--fd-bad)]" data-testid="login-error">
          {error}
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={form.formState.isSubmitting}
        data-testid="login-submit"
      >
        {t("auth.signInTitle")}
      </Button>
    </form>
  );
}

function SetupForm({
  onAuthenticated,
}: {
  onAuthenticated: (mode: AuthMode, principal: Principal) => void;
}) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const setupStatus = useQuery({
    queryKey: ["auth", "setup-status"],
    queryFn: api.setupStatus,
    retry: false,
  });
  const tokenRequired = setupStatus.data?.tokenRequired === true;
  const schema = z
    .object({
      setupToken: z.string().optional(),
      password: z.string().min(12, t("auth.errorMinLength")),
      confirm: z.string(),
    })
    .refine((data) => data.password === data.confirm, {
      message: t("auth.errorMismatch"),
      path: ["confirm"],
    });
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { setupToken: "", password: "", confirm: "" },
  });

  const onSubmit = form.handleSubmit(async ({ password, setupToken }) => {
    setError(null);
    try {
      const res = await api.completeSetup(password, tokenRequired ? setupToken : undefined);
      onAuthenticated(res.authMode, res.principal);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "invalid_setup_token") {
        setError(t("auth.errorSetupToken"));
      } else if (caught instanceof ApiError && caught.status === 404) {
        setError(t("auth.errorAlreadySet"));
      } else {
        setError(t("auth.errorSetupFailed"));
      }
    }
  });

  return (
    <form onSubmit={onSubmit} data-testid="setup-form" className="space-y-4">
      <Form {...form}>
        {tokenRequired && (
          <FormField
            control={form.control}
            name="setupToken"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="setup-token">{t("auth.setupToken")}</FormLabel>
                <FormControl>
                  <PasswordInput
                    id="setup-token"
                    autoComplete="off"
                    data-testid="setup-token-input"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="setup-password">{t("auth.passwordLong")}</FormLabel>
              <FormControl>
                <PasswordInput
                  id="setup-password"
                  autoComplete="new-password"
                  data-testid="setup-password-input"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="confirm"
          render={({ field }) => (
            <FormItem>
              <FormLabel htmlFor="setup-confirm">{t("auth.passwordAgain")}</FormLabel>
              <FormControl>
                <PasswordInput
                  id="setup-confirm"
                  autoComplete="new-password"
                  data-testid="setup-confirm-input"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </Form>
      {error !== null && (
        <p role="alert" className="text-sm text-[var(--fd-bad)]" data-testid="setup-error">
          {error}
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={form.formState.isSubmitting}
        data-testid="setup-submit"
      >
        {t("auth.savePassword")}
      </Button>
    </form>
  );
}

export function SignInPage({ redirect }: { redirect?: string | undefined }) {
  const { t, locale, setLocale } = useI18n();
  const { setDir } = useDirection();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const authQuery = useQuery(authQueryOptions);
  const target = safeRedirect(redirect);
  const navigateToTarget = useCallback(
    (href: string, replace: boolean) => {
      const [pathPart = "/", queryPart = ""] = href.split("?");
      const search = Object.fromEntries(new URLSearchParams(queryPart));
      return navigate({ to: pathPart as never, search: search as never, replace });
    },
    [navigate],
  );

  useEffect(() => {
    if (authQuery.data?.authenticated === true) {
      void navigateToTarget(target, true);
    }
  }, [authQuery.data?.authenticated, target, navigateToTarget]);

  const onAuthenticated = (mode: AuthMode, principal: Principal) => {
    useAuthStore.getState().setPrincipal(principal, mode);
    queryClient.setQueryData(authQueryOptions.queryKey, {
      authenticated: true,
      mode,
      principal,
      setupRequired: false,
    });
    void queryClient.invalidateQueries({ queryKey: ["console"] });
    void navigateToTarget(target, true);
  };

  const toggleLocale = () => {
    const next = locale === "en" ? "ar" : "en";
    setLocale(next);
    setDir(DIRECTION[next]);
  };

  return (
    <div className="relative flex min-h-svh items-center justify-center bg-background p-4">
      <div className="absolute top-3 end-3 flex items-center gap-1">
        <Button variant="ghost" size="sm" data-testid="sign-in-language" onClick={toggleLocale}>
          {locale === "en" ? "العربية" : "English"}
        </Button>
        <ThemeSwitch />
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-3">
          <div className="flex items-center gap-2.5">
            <DuckMark className="size-9" />
            <div>
              <CardTitle className="text-lg tracking-tight">{t("app.name")}</CardTitle>
              <CardDescription>{t("app.tagline")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {authQuery.isPending ? (
            <p className="text-sm text-muted-foreground" data-testid="auth-loading">
              {t("auth.checking")}
            </p>
          ) : authQuery.isError ? (
            <div className="space-y-3">
              <p role="alert" className="text-sm text-[var(--fd-bad)]">
                {t("common.errorUnknown")}
              </p>
              <Button
                variant="outline"
                data-testid="auth-retry-btn"
                onClick={() => void authQuery.refetch()}
              >
                {t("common.retry")}
              </Button>
            </div>
          ) : authQuery.data === undefined ? null : authQuery.data.mode === "access" ? (
            <div className="space-y-3" data-testid="access-auth-notice">
              <p className="text-sm text-muted-foreground">{t("auth.accessProtected")}</p>
              <Button data-testid="access-reload" onClick={() => window.location.reload()}>
                {t("auth.reload")}
              </Button>
            </div>
          ) : showSetupForm(authQuery.data.mode) ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t("auth.setupIntro")}</p>
              <SetupForm onAuthenticated={onAuthenticated} />
            </div>
          ) : showPasswordForm(authQuery.data.mode) ? (
            <LoginForm onAuthenticated={onAuthenticated} />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
