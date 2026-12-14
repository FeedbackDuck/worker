// GitLab REST API v4 adapter (`POST /api/v4/projects/:id/issues`).
// Supports gitlab.com and SSRF-checked self-hosted HTTPS GitLab instances.

import { formatReportMarkdown } from "./format";
import { assertSafeHttpsUrl, fetchSafeOutbound, SsrfError } from "./ssrf";
import type {
  ChannelAdapter,
  DeliveryInput,
  DeliveryResult,
  ResolvedConnection,
  TestConnectionInput,
  TestResult,
} from "./types";

const DEFAULT_GITLAB_BASE = "https://gitlab.com";

function resolveGitLabBase(connection: ResolvedConnection): string {
  const raw =
    typeof connection.config.baseUrl === "string" && connection.config.baseUrl.trim().length > 0
      ? connection.config.baseUrl.trim()
      : DEFAULT_GITLAB_BASE;
  return assertSafeHttpsUrl(raw).origin;
}

export const gitlabAdapter: ChannelAdapter = {
  kind: "gitlab",

  async deliver(input: DeliveryInput): Promise<DeliveryResult> {
    const token = input.connection.secret?.trim() ?? "";
    if (token.length === 0) {
      return { ok: false, error: "gitlab_token_missing", retryable: false };
    }
    const rawProjectId = input.channel.target.projectId;
    const projectId =
      typeof rawProjectId === "number"
        ? String(rawProjectId)
        : typeof rawProjectId === "string"
          ? rawProjectId.trim()
          : "";
    if (projectId.length === 0) {
      return { ok: false, error: "gitlab_project_id_missing", retryable: false };
    }

    let baseUrl: string;
    try {
      baseUrl = resolveGitLabBase(input.connection);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof SsrfError ? error.message : "invalid_gitlab_url",
        retryable: false,
      };
    }

    const draft = formatReportMarkdown(input.report, { isPrivate: true });
    const endpoint = `${baseUrl}/api/v4/projects/${encodeURIComponent(projectId)}/issues`;

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "private-token": token,
        },
        body: JSON.stringify({
          title: draft.title,
          description: draft.body,
          labels: draft.labels.join(","),
        }),
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `gitlab_http_${response.status}`,
          httpStatus: response.status,
          retryable: response.status === 429 || response.status >= 500,
        };
      }

      const payload = (await response.json()) as { iid?: number; web_url?: string };
      return {
        ok: true,
        externalId: payload.iid !== undefined ? `#${payload.iid}` : undefined,
        externalUrl: payload.web_url,
        httpStatus: response.status,
      };
    } catch (error) {
      if (error instanceof SsrfError) {
        return { ok: false, error: error.message, retryable: false };
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "gitlab_network_error",
        retryable: true,
      };
    }
  },

  async test(input: TestConnectionInput): Promise<TestResult> {
    const token = input.connection.secret?.trim() ?? "";
    if (token.length === 0) {
      return { ok: false, detail: "GitLab token is missing." };
    }
    let baseUrl: string;
    try {
      baseUrl = resolveGitLabBase(input.connection);
    } catch (error) {
      return {
        ok: false,
        detail:
          error instanceof SsrfError ? `Blocked URL: ${error.message}` : "Invalid GitLab URL.",
      };
    }

    const rawProjectId = input.target?.projectId;
    const projectId =
      typeof rawProjectId === "number"
        ? String(rawProjectId)
        : typeof rawProjectId === "string"
          ? rawProjectId.trim()
          : "";

    const endpoint =
      projectId.length > 0
        ? `${baseUrl}/api/v4/projects/${encodeURIComponent(projectId)}`
        : `${baseUrl}/api/v4/user`;

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, endpoint, {
        method: "GET",
        headers: { "private-token": token },
      });
      if (!response.ok) {
        return {
          ok: false,
          detail: `GitLab API returned HTTP ${response.status}.`,
          httpStatus: response.status,
        };
      }
      const data = (await response.json()) as {
        username?: string;
        path_with_namespace?: string;
      };
      return {
        ok: true,
        detail:
          projectId.length > 0
            ? `Connected to GitLab project ${data.path_with_namespace ?? projectId}.`
            : `Connected to GitLab as ${data.username ?? "authenticated user"}.`,
        httpStatus: 200,
      };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 250) : "GitLab test failed.",
      };
    }
  },
};
