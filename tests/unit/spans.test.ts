import { describe, expect, it } from "vitest";
import { auditSpans, resolveSourceSpan } from "@/lib/spans";

describe("resolveSourceSpan", () => {
  const sourceText =
    "Senior Software Engineer\nBuilt TypeScript   microservices with PostgreSQL and pgvector.\nReduced p99 latency by 42%.";

  it("resolves exact substring matches with exact character offsets", () => {
    const span = resolveSourceSpan("resume", "Reduced p99 latency by 42%.", sourceText);
    expect(span.verified).toBe(true);
    expect(sourceText.slice(span.startOffset, span.endOffset)).toBe(
      "Reduced p99 latency by 42%.",
    );
  });

  it("resolves case-insensitive matches and returns canonical slice", () => {
    const span = resolveSourceSpan("jd", "senior software engineer", sourceText);
    expect(span.verified).toBe(true);
    expect(span.quote).toBe("Senior Software Engineer");
    expect(span.startOffset).toBe(0);
    expect(span.endOffset).toBe("Senior Software Engineer".length);
  });

  it("resolves whitespace-normalized quotes back to original offsets", () => {
    const span = resolveSourceSpan(
      "resume",
      '"Built TypeScript microservices with PostgreSQL"',
      sourceText,
    );
    expect(span.verified).toBe(true);
    expect(sourceText.slice(span.startOffset, span.endOffset)).toBe(
      "Built TypeScript   microservices with PostgreSQL",
    );
  });

  it("marks fabricated quotes as unverified without inventing offsets", () => {
    const span = resolveSourceSpan("resume", "Led Kubernetes migration at NASA", sourceText);
    expect(span.verified).toBe(false);
    expect(span.startOffset).toBe(0);
    expect(span.endOffset).toBe(0);
  });

  it("computes span audit counts accurately", () => {
    const s1 = resolveSourceSpan("resume", "PostgreSQL", sourceText);
    const s2 = resolveSourceSpan("jd", "Nonexistent skill", sourceText);
    const audit = auditSpans([s1, s2]);
    expect(audit).toEqual({
      totalSpans: 2,
      verifiedSpans: 1,
      verificationRate: 0.5,
    });
  });
});
