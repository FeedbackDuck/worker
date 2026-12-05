import { describe, expect, it } from "vitest";
import { createIssue, GitHubApiError, getRepoVisibility } from "../../src/github/issues";
import { createFetchMock, jsonResponse } from "../helpers/github";

const TOKEN = "ghs_test_token";
const OWNER = "acme";
const REPO = "widgets";

function issueResponse(overrides: Record<string, unknown> = {}): Response {
  return jsonResponse(201, {
    number: 7,
    html_url: "https://github.com/acme/widgets/issues/7",
    labels: [],
    ...overrides,
  });
}

describe("getRepoVisibility", () => {
  it("returns true when the repo is private", async () => {
    const mock = createFetchMock(() => jsonResponse(200, { private: true }));
    const result = await getRepoVisibility(TOKEN, OWNER, REPO, mock.fetchImpl);

    expect(result).toEqual({ isPrivate: true });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("GET");
    expect(mock.calls[0]?.url).toBe("https://api.github.com/repos/acme/widgets");
    expect(mock.calls[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("returns false when the repo is public", async () => {
    const mock = createFetchMock(() => jsonResponse(200, { private: false }));
    await expect(getRepoVisibility(TOKEN, OWNER, REPO, mock.fetchImpl)).resolves.toEqual({
      isPrivate: false,
    });
  });

  it("treats a missing private field as public", async () => {
    const mock = createFetchMock(() => jsonResponse(200, { full_name: "acme/widgets" }));
    await expect(getRepoVisibility(TOKEN, OWNER, REPO, mock.fetchImpl)).resolves.toEqual({
      isPrivate: false,
    });
  });

  it("treats an unreadable body as public", async () => {
    const mock = createFetchMock(() => new Response("not json", { status: 200 }));
    await expect(getRepoVisibility(TOKEN, OWNER, REPO, mock.fetchImpl)).resolves.toEqual({
      isPrivate: false,
    });
  });

  it("throws GitHubApiError on a non-2xx response", async () => {
    const mock = createFetchMock(() => jsonResponse(500, { message: "boom" }));
    const error = await getRepoVisibility(TOKEN, OWNER, REPO, mock.fetchImpl).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubApiError);
    expect((error as GitHubApiError).status).toBe(500);
    expect((error as GitHubApiError).message).not.toContain(TOKEN);
  });
});

describe("createIssue", () => {
  const input = { title: "Crash on open", body: "Body text", labels: ["bug", "from-app"] };

  it("posts title, body, and labels and parses the response", async () => {
    const mock = createFetchMock(() => issueResponse({ labels: ["bug", "from-app"] }));
    const issue = await createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl);

    expect(issue).toEqual({
      number: 7,
      htmlUrl: "https://github.com/acme/widgets/issues/7",
      labels: ["bug", "from-app"],
    });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("POST");
    expect(mock.calls[0]?.url).toBe("https://api.github.com/repos/acme/widgets/issues");
    expect(JSON.parse(mock.calls[0]?.body ?? "{}")).toEqual(input);
  });

  it("parses labels returned as objects", async () => {
    const mock = createFetchMock(() =>
      issueResponse({ labels: [{ name: "bug" }, { name: "from-app" }] }),
    );
    const issue = await createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl);
    expect(issue.labels).toEqual(["bug", "from-app"]);
    expect(mock.calls).toHaveLength(1);
  });

  it("adds missing labels with the fallback endpoint", async () => {
    const mock = createFetchMock((url) =>
      url.pathname.endsWith("/labels")
        ? jsonResponse(200, [{ name: "bug" }])
        : issueResponse({ labels: ["bug"] }),
    );

    await createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl);

    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[1]?.method).toBe("POST");
    expect(mock.calls[1]?.url).toBe("https://api.github.com/repos/acme/widgets/issues/7/labels");
    expect(JSON.parse(mock.calls[1]?.body ?? "{}")).toEqual({ labels: ["from-app"] });
  });

  it("does not call the fallback when all labels are present", async () => {
    const mock = createFetchMock(() => issueResponse({ labels: ["bug", "from-app"] }));
    await createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl);
    expect(mock.calls).toHaveLength(1);
  });

  it("ignores a rejected fallback call", async () => {
    const mock = createFetchMock((url) => {
      if (url.pathname.endsWith("/labels")) {
        throw new TypeError("network down");
      }
      return issueResponse({ labels: [] });
    });

    await expect(createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl)).resolves.toMatchObject({
      number: 7,
    });
  });

  it("ignores a non-2xx fallback response", async () => {
    const mock = createFetchMock((url) =>
      url.pathname.endsWith("/labels") ? jsonResponse(403, { message: "nope" }) : issueResponse(),
    );

    await expect(createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl)).resolves.toMatchObject({
      number: 7,
    });
    expect(mock.calls).toHaveLength(2);
  });

  it("throws GitHubApiError on a non-2xx create response", async () => {
    const mock = createFetchMock(() => jsonResponse(403, { message: "secondary rate limit" }));
    const error = await createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubApiError);
    expect((error as GitHubApiError).status).toBe(403);
    expect((error as GitHubApiError).message).not.toContain(TOKEN);
  });

  it("throws when the response has no issue number", async () => {
    const mock = createFetchMock(() => jsonResponse(201, { html_url: "https://example.com" }));
    await expect(createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl)).rejects.toBeInstanceOf(
      GitHubApiError,
    );
  });

  it("throws when the response has no issue URL", async () => {
    const mock = createFetchMock(() => jsonResponse(201, { number: 7 }));
    await expect(createIssue(TOKEN, OWNER, REPO, input, mock.fetchImpl)).rejects.toBeInstanceOf(
      GitHubApiError,
    );
  });
});
