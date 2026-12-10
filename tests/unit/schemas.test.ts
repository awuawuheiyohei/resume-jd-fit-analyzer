import { describe, expect, it } from "vitest";
import {
  ExtractedResumeSchema,
  ModelReasoningOutputSchema,
  StreamEventSchema,
} from "@/lib/schemas";

describe("schemas", () => {
  it("validates a readable extracted resume payload", () => {
    const parsed = ExtractedResumeSchema.parse({
      isReadable: true,
      unreadableReason: null,
      candidateName: "Ada Lovelace",
      headline: "Staff Systems Engineer",
      canonicalResumeText: "Ada Lovelace\nStaff Systems Engineer",
      extractedSkills: ["TypeScript", "PostgreSQL"],
      experience: [
        {
          company: "Analytical Engines",
          title: "Staff Engineer",
          period: "2021–2025",
          highlights: ["Built query planner"],
        },
      ],
      education: [
        {
          institution: "University of London",
          degree: "B.S. Mathematics",
          period: "2017–2021",
        },
      ],
    });
    expect(parsed.isReadable).toBe(true);
    expect(parsed.extractedSkills).toContain("TypeScript");
  });

  it("rejects reasoning output missing required skills array items", () => {
    const result = ModelReasoningOutputSchema.safeParse({
      jdTitle: "Backend Engineer",
      verdict: "Good fit.",
      rubric: {
        requiredSkills: { rating: 4, rationale: "Strong." },
        experienceImpact: { rating: 4, rationale: "Solid." },
        domainArchitecture: { rating: 3, rationale: "Okay." },
        roleAlignment: { rating: 4, rationale: "Aligned." },
      },
      skills: [],
      rewrites: [],
      interviewQuestions: [],
    });
    expect(result.success).toBe(false);
  });

  it("validates discriminated union stream events", () => {
    const ev = StreamEventSchema.parse({
      type: "error",
      code: "UNREADABLE_DOCUMENT",
      message: "Uploaded PDF contains no legible text or graphics.",
      retryable: false,
    });
    expect(ev.type).toBe("error");
  });
});
