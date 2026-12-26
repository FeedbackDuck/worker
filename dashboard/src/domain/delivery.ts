import type { DeliveryState, ReportItem } from "./types";

export function deliveryState(summary: ReportItem["deliverySummary"]): DeliveryState {
  return summary.state;
}
