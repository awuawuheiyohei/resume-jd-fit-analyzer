import { describe, expect, it } from "vitest";
import {
  computeDeterministicScore,
  computeInputHash,
  computeSkillCoverageRatio,
  normalizeJdText,
} from "@/lib/scoring";
import type { ModelReasoningOutput } from "@/lib/schemas";

const sampleReasoning: ModelReasoningOutput = {
  jdTitle: "Senior Backend Engineer",
  verdict: "Strong core TypeScript and Postgres match with minor distributed-tracing gaps.",
  rubric: {
    requiredSkills: { rating: 4, rationale: "Matches primary stack." },
    experienceImpact: { rating: 4, rationale: "Quantified latency wins." },
    domainArchitecture: { rating: 3, rationale: "Moderate event-driven scale." },
    roleAlignment: { rating: 5, rationale: "Senior IC scope matches." },
  },
  skills: [
    {
      skill: "TypeScript",
      importance: "required",
      status: "matched",
      rationale: "5 years building Node/TS APIs.",
      jdQuotes: ["TypeScript"],
      resumeQuotes: ["TypeScript"],
    },
    {
      skill: "PostgreSQL",
      importance: "required",
      status: "matched",
      rationale: "Designed Postgres schemas.",
      jdQuotes: ["PostgreSQL"],
      resumeQuotes: ["PostgreSQL"],
    },
    {
      skill: "OpenTelemetry",
      importance: "preferred",
      status: "missing",
      rationale: "No tracing experience listed.",
      jdQuotes: ["OpenTelemetry"],
      resumeQuotes: [],
    },
  ],
  rewrites: [],
  interviewQuestions: [
    {
      question: "How would you instrument distributed tracing with OpenTelemetry?",
      targetSkill: "OpenTelemetry",
      difficulty: "core",
      rationale: "Preferred skill gap.",
      whatGoodLooksLike: "Context propagation, span attributes, tail sampling.",
      jdQuote: "OpenTelemetry",
      resumeQuote: null,
    },
  ],
};

describe("scoring", () => {
  it("normalizes CRLF and trailing whitespace consistently", () => {
    expect(normalizeJdText("Line 1  \r\nLine 2\t\r\n")).toBe("Line 1\nLine 2");
  });

  it("produces identical SHA-256 input hashes for identical inputs", () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const h1 = computeInputHash({ resumeBytes: bytes, jdText: "Hello  \r\nWorld" });
    const h2 = computeInputHash({ resumeBytes: bytes, jdText: "Hello\nWorld" });
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });

  it("changes the input hash when the generation fingerprint changes", () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const base = {
      resumeBytes: bytes,
      jdText: "Hello World",
      rubricVersion: "v1.0",
    };
    const h1 = computeInputHash({ ...base, generationFingerprint: "model-a" });
    const h2 = computeInputHash({ ...base, generationFingerprint: "model-a" });
    const h3 = computeInputHash({ ...base, generationFingerprint: "model-b" });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("computes weighted skill coverage ratio with 2x required and 0.5x partial", () => {
    const ratio = computeSkillCoverageRatio(sampleReasoning.skills);
    // (2*1 + 2*1 + 1*0) / (2 + 2 + 1) = 4 / 5 = 0.8
    expect(ratio).toBeCloseTo(0.8, 5);
  });

  it("computes deterministic score and 4 rubric breakdown entries", () => {
    const first = computeDeterministicScore(sampleReasoning);
    const second = computeDeterministicScore(sampleReasoning);
    expect(first).toEqual(second);
    expect(first.fitScore).toBe(78);
    expect(first.rubricBreakdown).toHaveLength(4);
  });
});
