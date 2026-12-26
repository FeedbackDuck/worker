import type { TranslateFn } from "@/i18n";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const ERROR_KEYS = {
  confirm_required: "error.confirm_required",
  connection_in_use: "error.connection_in_use",
  cannot_delete_env_default: "error.cannot_delete_env_default",
  app_already_exists: "error.app_already_exists",
  invalid_app_id: "error.invalid_app_id",
  invalid_name: "error.invalid_name",
  invalid_product_id: "error.invalid_product_id",
  invalid_origins: "error.invalid_origins",
  invalid_channel_ids: "error.invalid_channel_ids",
  invalid_channel_id: "error.invalid_channel_id",
  invalid_conditions: "error.invalid_conditions",
  no_destination: "error.no_destination",
  nothing_to_send: "error.nothing_to_send",
  delivery_exists: "error.delivery_exists",
  different_product: "error.different_product",
  same_report: "error.same_report",
  rules_changed: "error.rules_changed",
  rule_limit_reached: "error.rule_limit_reached",
  channel_limit_reached: "error.channel_limit_reached",
  vault_not_configured: "error.vault_not_configured",
  invalid_retention_days: "error.invalid_retention_days",
  not_found: "error.not_found",
  unauthorized: "error.unauthorized",
  cross_origin_forbidden: "error.cross_origin_forbidden",
} as const;

export function errorText(error: unknown, t: TranslateFn): string {
  if (error instanceof ApiError) {
    const key = ERROR_KEYS[error.code as keyof typeof ERROR_KEYS];
    if (key !== undefined) return t(key);
    return t("common.errorRequest", {
      code: error.code.replaceAll("_", " "),
      status: error.status,
    });
  }
  return t("common.errorUnknown");
}
