// Registry mapping channel kinds to their Wave 1 adapter implementations.

import type { ChannelKind } from "../api/shared";
import { githubAdapter } from "./github";
import { gitlabAdapter } from "./gitlab";
import { jiraAdapter } from "./jira";
import { linearAdapter } from "./linear";
import type { ChannelAdapter } from "./types";
import { webhookAdapter } from "./webhook";

const ADAPTERS: Record<ChannelKind, ChannelAdapter> = {
  github: githubAdapter,
  linear: linearAdapter,
  jira: jiraAdapter,
  gitlab: gitlabAdapter,
  webhook: webhookAdapter,
};

export function getChannelAdapter(kind: ChannelKind): ChannelAdapter {
  return ADAPTERS[kind];
}
