import type { ReviewItem } from "../review_api.ts";

type ReviewStatus = "Applied" | "Failed" | "Staged" | "Held" | "Rejected" | "To review";

/** An accepted decision is only staged until Anki confirms the write. */
export function reviewStatus(
  item: Pick<ReviewItem, "verdict" | "decision" | "applied" | "applyError">,
): ReviewStatus {
  if (item.applied) return "Applied";
  if (item.applyError) return "Failed";
  if (item.decision?.decision === "hold") return "Held";
  if (item.decision?.decision === "reject") return "Rejected";
  if (
    item.decision?.decision === "accept" || item.verdict === "routine" ||
    item.verdict === "normalize"
  ) {
    return "Staged";
  }
  return "To review";
}

export function statusSummary(items: ReviewItem[]): string {
  const groups = Object.groupBy(items, reviewStatus);
  const order: ReviewStatus[] = ["Failed", "To review", "Staged", "Applied", "Held", "Rejected"];
  return order.filter((status) => groups[status]).map((status) =>
    `${groups[status]!.length} ${status.toLowerCase()}`
  ).join(" · ");
}

export interface ApplyRestrictions {
  dryRun: boolean;
  limit: number | undefined;
}

/** Explains why a run cannot write to Anki, or returns `undefined` when Apply is allowed. */
export function applyRestrictionReason(restrictions: ApplyRestrictions): string | undefined {
  const reasons: string[] = [];
  if (restrictions.dryRun) {
    reasons.push("This run was started with --dry-run.");
  }
  if (restrictions.limit !== undefined) {
    reasons.push(
      `This run used --limit=${restrictions.limit}; duplicate-key safety requires a complete scan. Restart without --limit to apply.`,
    );
  }
  return reasons.length === 0 ? undefined : `Apply is disabled. ${reasons.join(" ")}`;
}
