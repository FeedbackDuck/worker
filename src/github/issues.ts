// Repository visibility and issue creation over the GitHub REST API.
// Errors carry status only. Tokens and keys never enter a message.

import { githubFetch } from "./client";

export class GitHubApiError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
  }
}

export type RepoVisibility = {
  isPrivate: boolean;
};

export type CreateIssueInput = {
  title: string;
  body: string;
  labels: string[];
};

export type CreatedIssue = {
  number: number;
  htmlUrl: string;
  labels: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

// A missing `private` field means the repo is treated as public. That is the
// safe default: the caller drops the contact email.
export async function getRepoVisibility(
  token: string,
  owner: string,
  repo: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RepoVisibility> {
  const response = await githubFetch(
    `/repos/${owner}/${repo}`,
    { method: "GET" },
    token,
    "Bearer",
    fetchImpl,
  );

  if (!response.ok) {
    throw new GitHubApiError(
      `GitHub repository lookup failed with status ${response.status}`,
      response.status,
    );
  }

  const body = await readJson(response);
  return { isPrivate: isRecord(body) && body.private === true };
}

function readLabels(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.labels)) {
    return [];
  }

  const names: string[] = [];
  for (const entry of body.labels) {
    if (typeof entry === "string") {
      names.push(entry);
      continue;
    }
    if (isRecord(entry) && typeof entry.name === "string") {
      names.push(entry.name);
    }
  }
  return names;
}

// Best effort. The issue already exists, so a label failure must not fail the
// request. The GitHub App needs push access to set labels.
async function addLabels(
  token: string,
  owner: string,
  repo: string,
  issueNumber: number,
  labels: string[],
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    await githubFetch(
      `/repos/${owner}/${repo}/issues/${issueNumber}/labels`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ labels }),
      },
      token,
      "Bearer",
      fetchImpl,
    );
  } catch {
    // The issue exists. Labels are cosmetic.
  }
}

export async function createIssue(
  token: string,
  owner: string,
  repo: string,
  input: CreateIssueInput,
  fetchImpl: typeof fetch = fetch,
): Promise<CreatedIssue> {
  const response = await githubFetch(
    `/repos/${owner}/${repo}/issues`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: input.title, body: input.body, labels: input.labels }),
    },
    token,
    "Bearer",
    fetchImpl,
  );

  if (!response.ok) {
    throw new GitHubApiError(
      `GitHub issue creation failed with status ${response.status}`,
      response.status,
    );
  }

  const body = await readJson(response);
  const number = isRecord(body) ? body.number : undefined;
  const htmlUrl = isRecord(body) ? body.html_url : undefined;

  if (typeof number !== "number" || !Number.isInteger(number) || number <= 0) {
    throw new GitHubApiError("GitHub issue response has no issue number", response.status);
  }
  if (typeof htmlUrl !== "string" || htmlUrl.length === 0) {
    throw new GitHubApiError("GitHub issue response has no issue URL", response.status);
  }

  const labels = readLabels(body);
  const missing = input.labels.filter((label) => !labels.includes(label));
  if (missing.length > 0) {
    await addLabels(token, owner, repo, number, missing, fetchImpl);
  }

  return { number, htmlUrl, labels };
}

export async function createIssueComment(
  token: string,
  owner: string,
  repo: string,
  issueNumber: number,
  body: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await githubFetch(
    `/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    },
    token,
    "Bearer",
    fetchImpl,
  );
  if (!response.ok) {
    throw new GitHubApiError(
      `GitHub comment failed with status ${response.status}`,
      response.status,
    );
  }
}
