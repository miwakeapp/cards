import { assertEquals, assertStringIncludes } from "@std/assert";
import { applyRestrictionReason, reviewStatus } from "../src/client/apply_policy.ts";

Deno.test("an accepted decision is staged, not applied, and a write failure stays visible", () => {
  const item = {
    verdict: "retarget" as const,
    decision: {
      decision: "accept" as const,
      senses: [1],
      hint: null,
      resolvedBy: "human" as const,
      decidedAt: "2026-12-17T00:00:00Z",
    },
    applied: null,
  };
  assertEquals(reviewStatus({ ...item, decision: null }), "To review");
  assertEquals(reviewStatus(item), "Staged");
  assertEquals(reviewStatus({ ...item, applyError: "Note changed in Anki." }), "Failed");
  assertEquals(reviewStatus({ ...item, applied: { wroteFields: ["Key"] } }), "Applied");
});

Deno.test("applyRestrictionReason: unrestricted full scans can apply", () => {
  assertEquals(applyRestrictionReason({ dryRun: false, limit: undefined }), undefined);
});

Deno.test("applyRestrictionReason: limited scans explain why Apply is disabled", () => {
  const reason = applyRestrictionReason({ dryRun: false, limit: 50 });

  assertStringIncludes(reason!, "--limit");
  assertStringIncludes(reason!, "complete scan");
  assertStringIncludes(reason!, "Restart without --limit");
});
