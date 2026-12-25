import type { Report } from "./Experience";

// A stale cache or a late monitoring probe cannot establish a data gap.
export function coverageWarning(r?: Pick<Report,
  "incompleteDates" | "receipts" | "partialToday" | "refusedToday"
>) {
  if (!r) return;
  if (r.incompleteDates?.length) return "Daily delivery checks are incomplete.";
  if (r.receipts?.liveGap) return "Today’s delivery totals don’t match or reached the reporting limit.";
  if (r.partialToday || r.refusedToday?.limited || r.refusedToday?.unavailable)
    return "Some events could not be accepted today.";
  if (r.receipts?.correctionGap) return "The follow-up delivery check is incomplete.";
  if (r.receipts?.overdue || r.receipts?.previousLoss)
    return "Yesterday’s delivery could not be verified.";
}
