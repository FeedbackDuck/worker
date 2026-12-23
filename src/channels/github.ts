// GitHub Issues channel adapter.
// Supports env-default GitHub App secrets, per-connection encrypted GitHub App PEM,
// or fine-grained PAT. Preserves live public-repo PII/media stripping and 401 token retry.

import type { Env } from "../env";
import { evictInstallationToken, getInstallationToken } from "../github/app-auth";
import {
  createIssue,
  createIssueComment,
  GitHubApiError,
  getRepoVisibility,
} from "../github/issues";
import { formatReportMarkdown } from "./format";
import type {
  ChannelAdapter,
  DeliveryInput,
  DeliveryResult,
  ResolvedConnection,
  TestConnectionInput,
  TestResult,
} from "./types";

type RepoTarget = { owner: string; repo: string };

function parseRepoTarget(target: Record<string, unknown> | undefined): RepoTarget | null {
  const raw = target?.repo;
  if (typeof raw !== "string") {
    return null;
  }
  const parts = raw.trim().split("/");
  if (parts.length !== 2) {
    return null;
  }
  const [owner, repo] = parts;
  if (
    owner === undefined ||
    repo === undefined ||
    !/^[A-Za-z0-9_.-]+$/.test(owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(repo)
  ) {
    return null;
  }
  return { owner, repo };
}

type GitHubAuth =
  | { kind: "app"; appId: string; privateKeyPem: string }
  | { kind: "pat"; token: string };

function resolveGitHubAuth(
  connection: ResolvedConnection,
  envAppId: string,
  envPrivateKey: string,
): GitHubAuth | null {
  if (connection.isEnvDefault) {
    if (envAppId.trim().length === 0 || envPrivateKey.trim().length === 0) {
      return null;
    }
    return { kind: "app", appId: envAppId.trim(), privateKeyPem: envPrivateKey };
  }
  const secret = connection.secret?.trim() ?? "";
  if (secret.length === 0) {
    return null;
  }
  const configAppId =
    typeof connection.config.appId === "string" ? connection.config.appId.trim() : "";
  if (connection.config.authType === "app" || configAppId.length > 0) {
    if (configAppId.length === 0) {
      return null;
    }
    return { kind: "app", appId: configAppId, privateKeyPem: secret };
  }
  return { kind: "pat", token: secret };
}

async function resolveToken(
  auth: GitHubAuth,
  target: RepoTarget,
  fetchImpl: typeof fetch,
  waitUntil?: DeliveryInput["waitUntil"],
): Promise<string> {
  if (auth.kind === "pat") {
    return auth.token;
  }
  return getInstallationToken({
    appId: auth.appId,
    privateKeyPem: auth.privateKeyPem,
    owner: target.owner,
    repo: target.repo,
    fetchImpl,
    waitUntil,
  });
}

function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) {
    return true;
  }
  return status === 429 || status >= 500;
}

// Run one GitHub call. A 401 from a cached App token gets one try with a new token.
async function withToken<T>(
  auth: GitHubAuth,
  target: RepoTarget,
  fetchImpl: typeof fetch,
  waitUntil: DeliveryInput["waitUntil"],
  call: (token: string) => Promise<T>,
): Promise<T> {
  try {
    return await call(await resolveToken(auth, target, fetchImpl, waitUntil));
  } catch (error) {
    if (auth.kind === "app" && error instanceof GitHubApiError && error.status === 401) {
      await evictInstallationToken({ appId: auth.appId, owner: target.owner, repo: target.repo });
      return call(await resolveToken(auth, target, fetchImpl, waitUntil));
    }
    throw error;
  }
}

export type IssueCommentInput = {
  connection: ResolvedConnection;
  target: Record<string, unknown>;
  issueNumber: number;
  body: string;
  env: Env;
  fetchImpl: typeof fetch;
};

export async function commentOnGitHubIssue(input: IssueCommentInput): Promise<boolean> {
  const target = parseRepoTarget(input.target);
  const auth = resolveGitHubAuth(
    input.connection,
    input.env.GITHUB_APP_ID,
    input.env.GITHUB_APP_PRIVATE_KEY,
  );
  if (target === null || auth === null) {
    return false;
  }
  try {
    await withToken(auth, target, input.fetchImpl, undefined, (token) =>
      createIssueComment(
        token,
        target.owner,
        target.repo,
        input.issueNumber,
        input.body,
        input.fetchImpl,
      ),
    );
    return true;
  } catch {
    return false;
  }
}

async function deliverOnce(
  token: string,
  target: RepoTarget,
  input: DeliveryInput,
): Promise<DeliveryResult> {
  const { isPrivate } = await getRepoVisibility(token, target.owner, target.repo, input.fetchImpl);

  // Public GitHub repos strip all media and email. Skip cleanly if no text remains.
  if (!isPrivate && input.report.message.trim().length === 0) {
    return {
      ok: false,
      error: "public_repo_empty_message",
      retryable: false,
      skipped: true,
    };
  }

  const draft = formatReportMarkdown(input.report, { isPrivate });
  const issue = await createIssue(token, target.owner, target.repo, draft, input.fetchImpl);
  return {
    ok: true,
    externalId: `#${issue.number}`,
    externalUrl: issue.htmlUrl,
    httpStatus: 201,
  };
}

export const githubAdapter: ChannelAdapter = {
  kind: "github",

  async deliver(input: DeliveryInput): Promise<DeliveryResult> {
    const target = parseRepoTarget(input.channel.target);
    if (target === null) {
      return { ok: false, error: "invalid_github_repo", retryable: false };
    }
    const auth = resolveGitHubAuth(
      input.connection,
      input.env.GITHUB_APP_ID,
      input.env.GITHUB_APP_PRIVATE_KEY,
    );
    if (auth === null) {
      return { ok: false, error: "github_auth_not_configured", retryable: false };
    }

    try {
      return await withToken(auth, target, input.fetchImpl, input.waitUntil, (token) =>
        deliverOnce(token, target, input),
      );
    } catch (error) {
      if (error instanceof GitHubApiError) {
        return {
          ok: false,
          error: error.message.slice(0, 300),
          httpStatus: error.status,
          retryable: isRetryableStatus(error.status),
        };
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "github_delivery_failed",
        retryable: true,
      };
    }
  },

  async test(input: TestConnectionInput): Promise<TestResult> {
    const auth = resolveGitHubAuth(
      input.connection,
      input.env.GITHUB_APP_ID,
      input.env.GITHUB_APP_PRIVATE_KEY,
    );
    if (auth === null) {
      return { ok: false, detail: "GitHub credentials are not configured." };
    }
    const target = parseRepoTarget(input.target);
    if (target === null) {
      return {
        ok: true,
        detail:
          auth.kind === "app"
            ? `GitHub App ${auth.appId} credentials loaded. Attach a repo channel to verify repo access.`
            : "GitHub PAT loaded. Attach a repo channel to verify repo access.",
      };
    }
    try {
      const token = await resolveToken(auth, target, input.fetchImpl, input.waitUntil);
      const { isPrivate } = await getRepoVisibility(
        token,
        target.owner,
        target.repo,
        input.fetchImpl,
      );
      return {
        ok: true,
        detail: `Connected to ${target.owner}/${target.repo} (${isPrivate ? "private" : "public"}).`,
        httpStatus: 200,
      };
    } catch (error) {
      if (error instanceof GitHubApiError) {
        return {
          ok: false,
          detail: error.message.slice(0, 250),
          httpStatus: error.status,
        };
      }
      return {
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 250) : "GitHub connection failed.",
      };
    }
  },
};
