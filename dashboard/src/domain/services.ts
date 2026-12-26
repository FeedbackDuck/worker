import type { MessageKey } from "@/i18n";
import type { ChannelKind } from "./types";

export type FieldDef = {
  key: string;
  label: MessageKey;
  placeholder?: MessageKey;
  optional?: boolean;
};

export type ServiceDef = {
  secret: MessageKey;
  secretOptional?: boolean;
  fields: FieldDef[];
};

export const SERVICES: Record<ChannelKind, ServiceDef> = {
  github: {
    secret: "conn.github.secret",
    fields: [
      {
        key: "appId",
        label: "conn.github.appId",
        placeholder: "conn.placeholder.appId",
        optional: true,
      },
    ],
  },
  linear: { secret: "conn.linear.secret", fields: [] },
  jira: {
    secret: "conn.jira.secret",
    fields: [
      { key: "siteUrl", label: "conn.jira.siteUrl", placeholder: "conn.placeholder.siteUrl" },
      {
        key: "email",
        label: "conn.jira.email",
        placeholder: "conn.jira.emailPlaceholder",
      },
    ],
  },
  gitlab: {
    secret: "conn.gitlab.secret",
    fields: [
      {
        key: "baseUrl",
        label: "conn.gitlab.baseUrl",
        placeholder: "conn.placeholder.baseUrl",
        optional: true,
      },
    ],
  },
  webhook: {
    secret: "conn.webhook.secret",
    secretOptional: true,
    fields: [
      {
        key: "url",
        label: "conn.webhook.url",
        placeholder: "conn.webhook.urlPlaceholder",
        optional: true,
      },
    ],
  },
};

export const CHANNEL_KINDS: ChannelKind[] = ["github", "linear", "jira", "gitlab", "webhook"];

export const TARGET_FIELDS: Record<string, FieldDef[]> = {
  github: [
    {
      key: "repo",
      label: "routing.target.github.repo",
      placeholder: "routing.target.github.repoPlaceholder",
    },
  ],
  linear: [
    {
      key: "teamId",
      label: "routing.target.linear.teamId",
      placeholder: "routing.target.linear.teamIdPlaceholder",
    },
    { key: "labelIds", label: "routing.target.linear.labelIds", optional: true },
  ],
  jira: [
    {
      key: "projectKey",
      label: "routing.target.jira.projectKey",
      placeholder: "routing.target.jira.projectKeyPlaceholder",
    },
    {
      key: "issueType",
      label: "routing.target.jira.issueType",
      placeholder: "routing.target.jira.issueTypePlaceholder",
      optional: true,
    },
  ],
  gitlab: [
    {
      key: "projectId",
      label: "routing.target.gitlab.projectId",
      placeholder: "routing.target.gitlab.projectIdPlaceholder",
    },
  ],
  webhook: [
    {
      key: "url",
      label: "routing.target.webhook.url",
      placeholder: "conn.webhook.urlPlaceholder",
      optional: true,
    },
  ],
};
