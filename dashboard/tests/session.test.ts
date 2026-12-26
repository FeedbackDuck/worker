import { describe, expect, it } from "vitest";
import {
  logoutSupported,
  safeRedirect,
  showPasswordForm,
  showSetupForm,
} from "@/application/session";

describe("redirect safety", () => {
  it("accepts a single-slash relative path with search", () => {
    expect(safeRedirect("/apps/demo/routing?x=1")).toBe("/apps/demo/routing?x=1");
  });

  it("rejects absolute, scheme-relative, and backslash targets", () => {
    expect(safeRedirect("https://evil.example.com")).toBe("/");
    expect(safeRedirect("//evil.example.com")).toBe("/");
    expect(safeRedirect("/\\evil.example.com")).toBe("/");
    expect(safeRedirect(undefined)).toBe("/");
  });

  it("rejects the sign-in page as a post-login target", () => {
    expect(safeRedirect("/sign-in")).toBe("/");
    expect(safeRedirect("/sign-in?redirect=/reports")).toBe("/");
  });
});

describe("auth mode capabilities", () => {
  it("shows the password form only for password modes", () => {
    expect(showPasswordForm("password_env")).toBe(true);
    expect(showPasswordForm("password_d1")).toBe(true);
    expect(showPasswordForm("access")).toBe(false);
    expect(showPasswordForm("setup_required")).toBe(false);
  });

  it("shows the setup form only before setup", () => {
    expect(showSetupForm("setup_required")).toBe(true);
    expect(showSetupForm("password_env")).toBe(false);
  });

  it("supports logout on every mode except Cloudflare Access", () => {
    expect(logoutSupported("password_env")).toBe(true);
    expect(logoutSupported("password_d1")).toBe(true);
    expect(logoutSupported("access")).toBe(false);
  });
});
