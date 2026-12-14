// Registry mapping channel kinds to their adapter implementations.

import type { ChannelKind } from "../api/shared";
import { githubAdapter } from "./github";
import type { ChannelAdapter } from "./types";

const ADAPTERS: Partial<Record<ChannelKind, ChannelAdapter>> = {
  github: githubAdapter,
};

export function getChannelAdapter(kind: ChannelKind): ChannelAdapter | null {
  return ADAPTERS[kind] ?? null;
}
