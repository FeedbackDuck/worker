// Jira Cloud REST API v3 adapter (`POST /rest/api/3/issue`) using ADF descriptions.

import { buildJiraAdf } from "./jira-adf";
import { assertSafeHttpsUrl, fetchSafeOutbound, SsrfError } from "./ssrf";
import type {
  ChannelAdapter,
  DeliveryInput,
  DeliveryResult,
  ResolvedConnection,
  TestConnectionInput,
  TestResult,
} from "./types";

function resolveJiraSiteUrl(connection: ResolvedConnection): string | null {
  const raw =
    typeof connection.config.siteUrl === "string"
      ? connection.config.siteUrl.trim()
      : typeof connection.config.site === "string"
        ? `https://${connection.config.site.trim().replace(/^https?:\/\//, "")}`
        : "";
  if (raw.length === 0) {
    return null;
  }
  const url = assertSafeHttpsUrl(raw);
  return url.origin;
}

function buildBasicAuth(email: string, apiToken: string): string {
  return `Basic ${btoa(`${email}:${apiToken}`)}`;
}

function defaultIssueType(reportType: DeliveryInput["report"]["type"]): string {
  return reportType === "bug" ? "Bug" : "Task";
}

export const jiraAdapter: ChannelAdapter = {
  kind: "jira",

  async deliver(input: DeliveryInput): Promise<DeliveryResult> {
    const email =
      typeof input.connection.config.email === "string" ? input.connection.config.email.trim() : "";
    const apiToken = input.connection.secret?.trim() ?? "";
    if (email.length === 0 || apiToken.length === 0) {
      return { ok: false, error: "jira_credentials_missing", retryable: false };
    }

    let siteOrigin: string | null;
    try {
      siteOrigin = resolveJiraSiteUrl(input.connection);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof SsrfError ? error.message : "invalid_jira_site",
        retryable: false,
      };
    }
    if (siteOrigin === null) {
      return { ok: false, error: "jira_site_missing", retryable: false };
    }

    const projectKey =
      typeof input.channel.target.projectKey === "string"
        ? input.channel.target.projectKey.trim()
        : "";
    if (projectKey.length === 0) {
      return { ok: false, error: "jira_project_key_missing", retryable: false };
    }

    const issueType =
      typeof input.channel.target.issueType === "string" &&
      input.channel.target.issueType.trim().length > 0
        ? input.channel.target.issueType.trim()
        : defaultIssueType(input.report.type);

    const labels = [input.report.type, "from-app", `platform-${input.report.diagnostics.platform}`];

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, `${siteOrigin}/rest/api/3/issue`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: buildBasicAuth(email, apiToken),
        },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            summary: input.report.title.slice(0, 255),
            description: buildJiraAdf(input.report),
            issuetype: { name: issueType },
            labels,
          },
        }),
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `jira_http_${response.status}`,
          httpStatus: response.status,
          retryable: response.status === 429 || response.status >= 500,
        };
      }

      const payload = (await response.json()) as { id?: string; key?: string };
      const key = payload.key ?? payload.id;
      return {
        ok: true,
        externalId: key,
        externalUrl: key !== undefined ? `${siteOrigin}/browse/${key}` : undefined,
        httpStatus: response.status,
      };
    } catch (error) {
      if (error instanceof SsrfError) {
        return { ok: false, error: error.message, retryable: false };
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "jira_network_error",
        retryable: true,
      };
    }
  },

  async test(input: TestConnectionInput): Promise<TestResult> {
    const email =
      typeof input.connection.config.email === "string" ? input.connection.config.email.trim() : "";
    const apiToken = input.connection.secret?.trim() ?? "";
    if (email.length === 0 || apiToken.length === 0) {
      return { ok: false, detail: "Jira email or API token is missing." };
    }

    let siteOrigin: string | null;
    try {
      siteOrigin = resolveJiraSiteUrl(input.connection);
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof SsrfError ? `Blocked URL: ${error.message}` : "Invalid Jira site.",
      };
    }
    if (siteOrigin === null) {
      return { ok: false, detail: "Jira siteUrl is required." };
    }

    const projectKey =
      typeof input.target?.projectKey === "string" ? input.target.projectKey.trim() : "";
    const endpoint =
      projectKey.length > 0
        ? `${siteOrigin}/rest/api/3/project/${encodeURIComponent(projectKey)}`
        : `${siteOrigin}/rest/api/3/myself`;

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, endpoint, {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: buildBasicAuth(email, apiToken),
        },
      });
      if (!response.ok) {
        return {
          ok: false,
          detail: `Jira API returned HTTP ${response.status}.`,
          httpStatus: response.status,
        };
      }
      const data = (await response.json()) as { name?: string; displayName?: string; key?: string };
      return {
        ok: true,
        detail:
          projectKey.length > 0
            ? `Connected to Jira project ${data.name ?? projectKey} (${data.key ?? projectKey}).`
            : `Connected to Jira Cloud as ${data.displayName ?? email}.`,
        httpStatus: 200,
      };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 250) : "Jira test failed.",
      };
    }
  },
};
