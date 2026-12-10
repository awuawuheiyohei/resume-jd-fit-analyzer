import { describe, expect, it, vi } from "vitest";
import {
  AnalysisAppError,
  classifyGeminiError,
  createMockGeminiClient,
  type GeminiClient,
} from "@/lib/gemini";
import { runAnalysisPipeline, type PipelinePersistence } from "@/lib/pipeline";
import type { AnalysisResult, StreamEvent } from "@/lib/schemas";

const SAMPLE_JD = [
  "Senior Full-Stack Engineer",
  "We are looking for an engineer experienced with TypeScript, PostgreSQL, and pgvector.",
  "You will build reliable Next.js applications, streaming APIs, and strict Zod boundaries.",
].join("\n");

const SAMPLE_RESUME = [
  "Alex Rivera",
  "Senior Full-Stack Engineer",
  "Built TypeScript REST APIs and React dashboards serving 120k monthly active users.",
  "Designed PostgreSQL schemas and reduced slow query p95 latency by 38%.",
].join("\n");

describe("Gemini pipeline", () => {
  it("runs two-tier extraction + reasoning with verified spans and deterministic scoring", async () => {
    const events: StreamEvent[] = [];
    const client = createMockGeminiClient();
    const savedRecords: AnalysisResult[] = [];

    const persistence: PipelinePersistence = {
      backend: "json",
      async findByInputHash() {
        return null;
      },
      async save(result) {
        savedRecords.push(result);
        return result;
      },
    };

    const bytes = new TextEncoder().encode(SAMPLE_RESUME);
    const r1 = await runAnalysisPipeline({
      resumeBytes: bytes,
      fileName: "alex-resume.pdf",
      mimeType: "application/pdf",
      jdText: SAMPLE_JD,
      geminiClient: client,
      persistence,
      onEvent: (ev) => events.push(ev),
    });

    const r2 = await runAnalysisPipeline({
      resumeBytes: bytes,
      fileName: "alex-resume.pdf",
      mimeType: "application/pdf",
      jdText: SAMPLE_JD,
      geminiClient: client,
      persistence,
    });

    expect(r1.fitScore).toBe(r2.fitScore);
    expect(r1.inputHash).toBe(r2.inputHash);
    expect(r1.spanAudit.totalSpans).toBeGreaterThan(0);
    expect(r1.spanAudit.verifiedSpans).toBe(r1.spanAudit.totalSpans);
    expect(events.some((e) => e.type === "stage" && e.stage === "extracting")).toBe(true);
    expect(events.some((e) => e.type === "stage" && e.stage === "scoring")).toBe(true);
    expect(events.some((e) => e.type === "result")).toBe(true);
    expect(savedRecords).toHaveLength(2);
  });

  it("short-circuits via deterministic cache when matching inputHash exists", async () => {
    const mockClient = createMockGeminiClient();
    const extractSpy = vi.spyOn(mockClient, "extractResume");

    const cachedResult = await runAnalysisPipeline({
      resumeBytes: new TextEncoder().encode(SAMPLE_RESUME),
      fileName: "alex-resume.pdf",
      mimeType: "application/pdf",
      jdText: SAMPLE_JD,
      geminiClient: createMockGeminiClient(),
    });

    const persistence: PipelinePersistence = {
      backend: "postgres",
      async findByInputHash(hash) {
        return hash === cachedResult.inputHash ? cachedResult : null;
      },
      async save(result) {
        return result;
      },
    };

    const hit = await runAnalysisPipeline({
      resumeBytes: new TextEncoder().encode(SAMPLE_RESUME),
      fileName: "alex-resume.pdf",
      mimeType: "application/pdf",
      jdText: SAMPLE_JD,
      geminiClient: mockClient,
      persistence,
    });

    expect(hit.cached).toBe(true);
    expect(hit.fitScore).toBe(cachedResult.fitScore);
    expect(extractSpy).not.toHaveBeenCalled();
  });

  it("emits non-retryable UNREADABLE_DOCUMENT error for unreadable PDFs", async () => {
    const events: StreamEvent[] = [];
    await expect(
      runAnalysisPipeline({
        resumeBytes: new TextEncoder().encode("not-enough-bytes"),
        fileName: "corrupt.pdf",
        mimeType: "application/pdf",
        jdText: SAMPLE_JD,
        geminiClient: createMockGeminiClient(),
        onEvent: (ev) => events.push(ev),
      }),
    ).rejects.toMatchObject({
      code: "UNREADABLE_DOCUMENT",
      retryable: false,
    });

    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent).toMatchObject({
      type: "error",
      code: "UNREADABLE_DOCUMENT",
      retryable: false,
    });
  });

  it("classifies timeouts as retryable TIMEOUT errors", async () => {
    const timeoutClient: GeminiClient = {
      ...createMockGeminiClient(),
      async extractResume() {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    };

    const events: StreamEvent[] = [];
    await expect(
      runAnalysisPipeline({
        resumeBytes: new TextEncoder().encode(SAMPLE_RESUME),
        fileName: "resume.png",
        mimeType: "image/png",
        jdText: SAMPLE_JD,
        geminiClient: timeoutClient,
        onEvent: (ev) => events.push(ev),
      }),
    ).rejects.toBeInstanceOf(AnalysisAppError);

    const errEv = events.find((e) => e.type === "error");
    expect(errEv).toMatchObject({
      type: "error",
      code: "TIMEOUT",
      retryable: true,
    });

    expect(classifyGeminiError(new Error("429 Rate Limit exceeded"))).toMatchObject({
      code: "RATE_LIMIT",
      retryable: true,
    });
  });
});
