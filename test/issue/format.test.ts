import { describe, expect, it } from "vitest";
import type { FeedbackV2 } from "../../src/contract";
import {
  BODY_MAX,
  durationLabel,
  formatIssue,
  mediaExpiryDate,
  TITLE_MAX,
} from "../../src/issue/format";
import { validBody, validInstallId } from "../fixtures";

const ZWJ = "\u200d";
const SHOT_URL = "https://feedback.example.com/v2/s/0123456789abcdef0123456789abcdef.jpg";
const AUDIO_URL = "https://feedback.example.com/v2/a/0123456789abcdef0123456789abcdef.m4a";
const VIDEO_URL = "https://feedback.example.com/v2/v/0123456789abcdef0123456789abcdef.mp4";
const NOW = new Date("2026-12-06T12:00:00Z");

function report(patch: Partial<FeedbackV2> = {}): FeedbackV2 {
  return { ...structuredClone(validBody), ...patch };
}

function withoutTitle(patch: Partial<FeedbackV2> = {}): FeedbackV2 {
  const value = report(patch);
  delete value.title;
  return value;
}

function audioOnly(patch: Partial<FeedbackV2> = {}): FeedbackV2 {
  return withoutTitle({ message: "", ...patch });
}

function videoOnly(patch: Partial<FeedbackV2> = {}): FeedbackV2 {
  return withoutTitle({ message: "", ...patch });
}

describe("durationLabel", () => {
  it("rounds up to whole seconds and formats M:SS", () => {
    expect(durationLabel(0.2)).toBe("0:01");
    expect(durationLabel(10)).toBe("0:10");
    expect(durationLabel(65.2)).toBe("1:06");
    expect(durationLabel(125)).toBe("2:05");
  });
});

describe("mediaExpiryDate", () => {
  it("adds 90 days in UTC", () => {
    expect(mediaExpiryDate(NOW)).toBe("2027-03-06");
  });
});

describe("formatIssue title", () => {
  it("uses the sanitized report title when present", () => {
    const draft = formatIssue(report({ title: "@octocat <b>crash</b>" }), { isPrivate: true });
    // Titles are plain text: no HTML escaping, but mentions stay neutral.
    expect(draft.title).toBe(`@${ZWJ}octocat <b>crash</b>`);
  });

  it("falls back to the type and the first message line", () => {
    const draft = formatIssue(withoutTitle({ type: "bug" }), { isPrivate: true });
    expect(draft.title).toBe("Bug: The app closes when I tap the first row.");
  });

  it("uses the first non-empty line of a multi-line message", () => {
    const draft = formatIssue(withoutTitle({ type: "idea", message: "\n\nSecond line\nthird" }), {
      isPrivate: true,
    });
    expect(draft.title).toBe("Idea: Second line");
  });

  it("names the type Other when the type is other", () => {
    const draft = formatIssue(withoutTitle({ type: "other" }), { isPrivate: true });
    expect(draft.title.startsWith("Other: ")).toBe(true);
  });

  it("uses the voice note duration for an audio-only report", () => {
    const draft = formatIssue(audioOnly({ type: "bug" }), { isPrivate: true, audioSeconds: 65.2 });
    expect(draft.title).toBe("Bug: Voice note (1:06)");
  });

  it("uses the video duration for a video-only report", () => {
    const draft = formatIssue(videoOnly({ type: "bug" }), { isPrivate: true, videoSeconds: 24 });
    expect(draft.title).toBe("Bug: Screen video (0:24)");
  });

  it("keeps the voice note title when audio and video exist", () => {
    const draft = formatIssue(videoOnly({ type: "bug" }), {
      isPrivate: true,
      audioSeconds: 65.2,
      videoSeconds: 24,
    });
    expect(draft.title).toBe("Bug: Voice note (1:06)");
  });

  it("cuts a long message summary at 80 chars with an ellipsis", () => {
    const draft = formatIssue(withoutTitle({ message: "x".repeat(200) }), { isPrivate: true });
    const summary = draft.title.slice("Bug: ".length);
    expect(summary.length).toBe(80);
    expect(summary.endsWith("\u2026")).toBe(true);
    expect(draft.title.length).toBeLessThanOrEqual(TITLE_MAX);
  });

  it("keeps a 120-char report title and cuts a longer one", () => {
    const exact = formatIssue(report({ title: "t".repeat(TITLE_MAX) }), { isPrivate: true });
    expect(exact.title.length).toBe(TITLE_MAX);

    const long = formatIssue(report({ title: "t".repeat(300) }), { isPrivate: true });
    expect(long.title.length).toBe(TITLE_MAX);
    expect(long.title.endsWith("\u2026")).toBe(true);
  });

  it("strips newlines from a report title", () => {
    const draft = formatIssue(report({ title: "first\nsecond" }), { isPrivate: true });
    expect(draft.title).toBe("first second");
  });

  it("falls back when the title sanitizes to nothing", () => {
    const draft = formatIssue(report({ title: "   " }), { isPrivate: true });
    expect(draft.title.startsWith("Bug: ")).toBe(true);
  });
});

describe("formatIssue labels", () => {
  it("maps each type to its label", () => {
    expect(formatIssue(report({ type: "bug" }), { isPrivate: true }).labels).toEqual([
      "bug",
      "from-app",
      "platform:ios",
    ]);
    expect(formatIssue(report({ type: "idea" }), { isPrivate: true }).labels).toEqual([
      "enhancement",
      "from-app",
      "platform:ios",
    ]);
    expect(formatIssue(report({ type: "other" }), { isPrivate: true }).labels).toEqual([
      "feedback",
      "from-app",
      "platform:ios",
    ]);
  });
});

describe("formatIssue body", () => {
  it("starts with the hidden report marker", () => {
    const draft = formatIssue(report(), { isPrivate: true });
    const firstLine = draft.body.split("\n")[0];
    expect(firstLine).toBe(`<!-- feedback-relay report:${validBody.reportId} v1 -->`);
  });

  it("adds the dictated marker only when the report is dictated", () => {
    const plain = formatIssue(report(), { isPrivate: true });
    expect(plain.body).not.toContain("<!-- feedback-duck dictated -->");

    const dictated = formatIssue(report({ dictated: true }), { isPrivate: true });
    expect(dictated.body).toContain("<!-- feedback-duck dictated -->");
  });

  it("contains the message, a table, and the contact line for a private repo", () => {
    const draft = formatIssue(report(), { isPrivate: true });
    expect(draft.body).toContain("The app closes when I tap the first row.");
    expect(draft.body).toContain("| Platform | OS | App | Build | Locale |");
    expect(draft.body).toContain("| ios | 18.1 | 1.2.3 | 45 | en-US |");
    expect(draft.body).toContain("---");
    expect(draft.body).toContain("Contact: `user@example.com`");
  });

  it("drops the contact line for a public repo", () => {
    const draft = formatIssue(report(), { isPrivate: false });
    expect(draft.body).not.toContain("Contact:");
    expect(draft.body).not.toContain("user@example.com");
  });

  it("omits the contact line when the report has no email", () => {
    const value = report();
    delete value.email;
    const draft = formatIssue(value, { isPrivate: true });
    expect(draft.body).not.toContain("Contact:");
  });

  it("never includes the installId", () => {
    const draft = formatIssue(report(), { isPrivate: true });
    expect(draft.title).not.toContain(validInstallId);
    expect(draft.body).not.toContain(validInstallId);
  });

  it("neutralizes mentions and HTML in the message", () => {
    const draft = formatIssue(report({ message: "hi @octocat\n<img src=x>" }), {
      isPrivate: true,
    });
    expect(draft.body).not.toContain("@octocat");
    expect(draft.body).not.toContain("<img");
    expect(draft.body).toContain(`@${ZWJ}octocat`);
    expect(draft.body).toContain("&lt;img src=x&gt;");
  });

  it("escapes pipes and newlines in table cells", () => {
    const value = report();
    value.diagnostics.osVersion = "18.1 | beta";
    value.diagnostics.locale = "<b>\nen-US";
    const draft = formatIssue(value, { isPrivate: true });

    expect(draft.body).toContain("18.1 \\| beta");
    expect(draft.body).toContain("&lt;b&gt; en-US");
    expect(draft.body).not.toContain("| 18.1 | beta |");
  });

  it("keeps the body at or under the size cap", () => {
    const draft = formatIssue(withoutTitle({ message: "m".repeat(200000) }), { isPrivate: true });
    expect(draft.body.length).toBeLessThanOrEqual(BODY_MAX);
    expect(
      draft.body.endsWith(
        "\u2026\n\n---\n\n| Platform | OS | App | Build | Locale |\n| --- | --- | --- | --- | --- |\n| ios | 18.1 | 1.2.3 | 45 | en-US |\n\nContact: `user@example.com`\n",
      ),
    ).toBe(true);
  });

  it("keeps the contact address inside a code span", () => {
    const draft = formatIssue(withoutTitle({ email: "a.b+c@example.co" }), { isPrivate: true });
    expect(draft.body).toContain("Contact: `a.b+c@example.co`");
  });

  it("cuts long titles by code point without splitting emoji", () => {
    const draft = formatIssue(report({ title: "\u{1F600}".repeat(120) }), { isPrivate: true });
    expect([...draft.title].length).toBe(120);
    expect(draft.title).not.toMatch(/[\uD800-\uDBFF]\u2026/);
  });

  it("renders the server screenshot after the message and before the table", () => {
    const draft = formatIssue(
      report({ message: "Look at ![x](http://evil.example/track.png) here" }),
      { isPrivate: true, screenshotUrl: SHOT_URL },
    );

    expect(draft.body).toContain("`![x](http://evil.example/track.png)`");
    expect(draft.body).toContain(`\n\n**Screenshot**\n\n![Screenshot](${SHOT_URL})\n\n---\n\n|`);

    const msgIdx = draft.body.indexOf("`![x](http://evil.example/track.png)`");
    const shotIdx = draft.body.indexOf("**Screenshot**");
    const tableIdx = draft.body.indexOf("| Platform |");
    expect(msgIdx).toBeGreaterThan(-1);
    expect(shotIdx).toBeGreaterThan(msgIdx);
    expect(tableIdx).toBeGreaterThan(shotIdx);
  });

  it("omits the screenshot section when no screenshotUrl is given", () => {
    const draft = formatIssue(report(), { isPrivate: true });
    expect(draft.body).not.toContain("**Screenshot**");
    expect(draft.body).not.toContain("![Screenshot]");
  });

  it("adds the voice note line after the message", () => {
    const draft = formatIssue(report(), {
      isPrivate: true,
      audioUrl: AUDIO_URL,
      audioSeconds: 65.2,
      now: NOW,
    });

    expect(draft.body).toContain(
      `\u{1F399} [Voice note (1:06)](${AUDIO_URL}) \u2014 expires 2027-03-06`,
    );
    const msgIdx = draft.body.indexOf("The app closes");
    const audioIdx = draft.body.indexOf("Voice note (1:06)");
    const ruleIdx = draft.body.indexOf("\n---\n");
    expect(audioIdx).toBeGreaterThan(msgIdx);
    expect(ruleIdx).toBeGreaterThan(audioIdx);
  });

  it("omits the message section for an audio-only report", () => {
    const draft = formatIssue(audioOnly(), {
      isPrivate: true,
      audioUrl: AUDIO_URL,
      audioSeconds: 3,
      now: NOW,
    });

    expect(draft.body).not.toContain("The app closes");
    expect(draft.body).toContain("Voice note (0:03)");
    expect(draft.body.indexOf("Voice note")).toBeLessThan(draft.body.indexOf("\n---\n"));
  });

  it("adds a short note when the voice note could not be stored", () => {
    const draft = formatIssue(audioOnly(), {
      isPrivate: true,
      audioUnavailable: true,
      audioSeconds: 3,
    });

    expect(draft.body).toContain("_The app sent a voice note, but it could not be stored._");
    expect(draft.body).not.toContain("\u{1F399}");
  });

  it("adds the video line after the message with the 90-day date", () => {
    const draft = formatIssue(report(), {
      isPrivate: true,
      videoUrl: VIDEO_URL,
      videoSeconds: 24,
      now: NOW,
    });

    expect(draft.body).toContain(
      `\u{1F3AC} [Screen video (0:24)](${VIDEO_URL}) \u2014 expires 2027-03-06`,
    );
    const msgIdx = draft.body.indexOf("The app closes");
    const videoIdx = draft.body.indexOf("Screen video (0:24)");
    const ruleIdx = draft.body.indexOf("\n---\n");
    expect(videoIdx).toBeGreaterThan(msgIdx);
    expect(ruleIdx).toBeGreaterThan(videoIdx);
  });

  it("places the video line after the voice line and before the screenshot", () => {
    const draft = formatIssue(report(), {
      isPrivate: true,
      screenshotUrl: SHOT_URL,
      audioUrl: AUDIO_URL,
      audioSeconds: 3,
      videoUrl: VIDEO_URL,
      videoSeconds: 24,
      now: NOW,
    });

    const audioIdx = draft.body.indexOf("Voice note (0:03)");
    const videoIdx = draft.body.indexOf("Screen video (0:24)");
    const shotIdx = draft.body.indexOf("**Screenshot**");
    expect(audioIdx).toBeGreaterThan(-1);
    expect(videoIdx).toBeGreaterThan(audioIdx);
    expect(shotIdx).toBeGreaterThan(videoIdx);
  });

  it("omits the message section for a video-only report", () => {
    const draft = formatIssue(videoOnly(), {
      isPrivate: true,
      videoUrl: VIDEO_URL,
      videoSeconds: 24,
      now: NOW,
    });

    expect(draft.body).not.toContain("The app closes");
    expect(draft.body).toContain("Screen video (0:24)");
    expect(draft.body.indexOf("Screen video")).toBeLessThan(draft.body.indexOf("\n---\n"));
  });

  it("adds a short note when the screen video could not be stored", () => {
    const draft = formatIssue(videoOnly(), {
      isPrivate: true,
      videoUnavailable: true,
      videoSeconds: 24,
    });

    expect(draft.body).toContain("_The app sent a screen video, but it could not be stored._");
    expect(draft.body).not.toContain("\u{1F3AC}");
  });
});
