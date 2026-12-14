// Linear GraphQL API adapter (`POST https://api.linear.app/graphql`).

import { formatReportMarkdown } from "./format";
import { fetchSafeOutbound } from "./ssrf";
import type {
  ChannelAdapter,
  DeliveryInput,
  DeliveryResult,
  TestConnectionInput,
  TestResult,
} from "./types";

const LINEAR_ENDPOINT = "https://api.linear.app/graphql";

const ISSUE_CREATE_MUTATION = `
mutation FeedbackDuckCreateIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      id
      identifier
      url
    }
  }
}
`;

const TEST_VIEWER_QUERY = `
query FeedbackDuckTestViewer {
  viewer {
    id
    name
  }
}
`;

const TEST_TEAM_QUERY = `
query FeedbackDuckTestTeam($teamId: String!) {
  team(id: $teamId) {
    id
    name
    key
  }
}
`;

function isRetryableHttp(status: number): boolean {
  return status === 429 || status >= 500;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  return items.length > 0 ? items : undefined;
}

export const linearAdapter: ChannelAdapter = {
  kind: "linear",

  async deliver(input: DeliveryInput): Promise<DeliveryResult> {
    const apiKey = input.connection.secret?.trim() ?? "";
    if (apiKey.length === 0) {
      return { ok: false, error: "linear_api_key_missing", retryable: false };
    }
    const teamId =
      typeof input.channel.target.teamId === "string" ? input.channel.target.teamId.trim() : "";
    if (teamId.length === 0) {
      return { ok: false, error: "linear_team_id_missing", retryable: false };
    }

    const draft = formatReportMarkdown(input.report, { isPrivate: true });
    const issueInput: Record<string, unknown> = {
      teamId,
      title: draft.title,
      description: draft.body,
    };

    const labelIds = readStringArray(input.channel.target.labelIds);
    if (labelIds !== undefined) {
      issueInput.labelIds = labelIds;
    }
    if (
      typeof input.channel.target.priority === "number" &&
      Number.isInteger(input.channel.target.priority) &&
      input.channel.target.priority >= 0 &&
      input.channel.target.priority <= 4
    ) {
      issueInput.priority = input.channel.target.priority;
    }

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, LINEAR_ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: apiKey,
        },
        body: JSON.stringify({
          query: ISSUE_CREATE_MUTATION,
          variables: { input: issueInput },
        }),
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `linear_http_${response.status}`,
          httpStatus: response.status,
          retryable: isRetryableHttp(response.status),
        };
      }

      const payload = (await response.json()) as {
        data?: {
          issueCreate?: {
            success?: boolean;
            issue?: { id?: string; identifier?: string; url?: string };
          };
        };
        errors?: { message?: string }[];
      };

      if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        const msg = payload.errors[0]?.message ?? "linear_graphql_error";
        return {
          ok: false,
          error: msg.slice(0, 300),
          httpStatus: response.status,
          retryable: false,
        };
      }

      const issue = payload.data?.issueCreate?.issue;
      if (payload.data?.issueCreate?.success !== true || issue === undefined) {
        return {
          ok: false,
          error: "linear_create_failed",
          httpStatus: response.status,
          retryable: false,
        };
      }

      return {
        ok: true,
        externalId: issue.identifier ?? issue.id,
        externalUrl: issue.url,
        httpStatus: response.status,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "linear_network_error",
        retryable: true,
      };
    }
  },

  async test(input: TestConnectionInput): Promise<TestResult> {
    const apiKey = input.connection.secret?.trim() ?? "";
    if (apiKey.length === 0) {
      return { ok: false, detail: "Linear API key is missing." };
    }
    const teamId = typeof input.target?.teamId === "string" ? input.target.teamId.trim() : "";

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, LINEAR_ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: apiKey,
        },
        body: JSON.stringify(
          teamId.length > 0
            ? { query: TEST_TEAM_QUERY, variables: { teamId } }
            : { query: TEST_VIEWER_QUERY },
        ),
      });

      if (!response.ok) {
        return {
          ok: false,
          detail: `Linear API returned HTTP ${response.status}.`,
          httpStatus: response.status,
        };
      }

      const payload = (await response.json()) as {
        data?: {
          viewer?: { name?: string };
          team?: { name?: string; key?: string } | null;
        };
        errors?: { message?: string }[];
      };

      if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        return {
          ok: false,
          detail: (payload.errors[0]?.message ?? "Linear GraphQL error.").slice(0, 250),
          httpStatus: response.status,
        };
      }

      if (teamId.length > 0) {
        const team = payload.data?.team;
        if (team === null || team === undefined) {
          return { ok: false, detail: `Linear team "${teamId}" was not found.`, httpStatus: 200 };
        }
        return {
          ok: true,
          detail: `Connected to Linear team ${team.name ?? teamId} (${team.key ?? teamId}).`,
          httpStatus: 200,
        };
      }

      return {
        ok: true,
        detail: `Connected to Linear as ${payload.data?.viewer?.name ?? "authenticated user"}.`,
        httpStatus: 200,
      };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 250) : "Linear test failed.",
      };
    }
  },
};
