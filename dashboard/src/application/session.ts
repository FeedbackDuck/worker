import type { AuthMode } from "@/domain/types";

/** Accept only a single-slash relative path. Reject scheme-relative and absolute URLs. */
export function safeRedirect(value: string | undefined): string {
  if (value === undefined || value.length === 0) return "/";
  if (!value.startsWith("/")) return "/";
  if (value.startsWith("//") || value.startsWith("/\\")) return "/";
  const path = value.split("?")[0] ?? "";
  if (path === "/sign-in" || path.startsWith("/sign-in/")) return "/";
  return value;
}

export function showPasswordForm(mode: AuthMode): boolean {
  return mode === "password_env" || mode === "password_d1";
}

export function showSetupForm(mode: AuthMode): boolean {
  return mode === "setup_required";
}

export function logoutSupported(mode: AuthMode): boolean {
  return mode !== "access";
}
