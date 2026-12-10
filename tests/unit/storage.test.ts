import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMockGeminiClient } from "@/lib/gemini";
import { runAnalysisPipeline } from "@/lib/pipeline";
import { getRepository } from "@/lib/storage";
import { JsonAnalysisRepository } from "@/lib/storage/json-store";
import { cosineSimilarity } from "@/lib/storage/types";

describe("storage layer", () => {
  let tmpDir = "";
  const originalDbUrl = process.env.DATABASE_URL;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "resume-fit-store-"));
    delete process.env.DATABASE_URL;
  });

  afterEach(async () => {
    if (originalDbUrl) {
      process.env.DATABASE_URL = originalDbUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("falls back to JsonAnalysisRepository when DATABASE_URL is unset", () => {
    const repo = getRepository();
    expect(repo.backend).toBe("json");
  });

  it("computes bounded cosine similarity", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBe(1);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it("persists, retrieves, searches by vector similarity, and deletes records atomically", async () => {
    const storePath = path.join(tmpDir, "analyses.json");
    const repo = new JsonAnalysisRepository(storePath);
    const client = createMockGeminiClient();

    const first = await runAnalysisPipeline({
      resumeBytes: new TextEncoder().encode("Resume A with TypeScript and PostgreSQL"),
      fileName: "resume-a.pdf",
      mimeType: "application/pdf",
      jdText: "Senior TypeScript Backend Engineer building PostgreSQL APIs and microservices.",
      geminiClient: client,
    });
    await repo.save(first, [1, 0, 0]);

    const second = await runAnalysisPipeline({
      resumeBytes: new TextEncoder().encode("Resume B with PyTorch and Kubernetes"),
      fileName: "resume-b.pdf",
      mimeType: "application/pdf",
      jdText: "Staff Machine Learning Infrastructure Engineer building PyTorch and Kubernetes clusters.",
      geminiClient: client,
    });
    await repo.save(second, [0, 1, 0]);

    const loaded = await repo.findById(first.id);
    expect(loaded?.fileName).toBe("resume-a.pdf");

    const recent = await repo.listRecent(10);
    expect(recent).toHaveLength(2);

    const similar = await repo.searchSimilar({
      queryVector: [0.95, 0.05, 0],
      queryText: "TypeScript",
      limit: 5,
    });
    expect(similar[0]?.id).toBe(first.id);
    expect(similar[0]?.similarity).toBeGreaterThan(similar[1]?.similarity ?? 0);

    const textSearch = await repo.searchSimilar({
      queryVector: null,
      queryText: "resume-b.pdf",
      limit: 5,
    });
    expect(textSearch).toHaveLength(1);
    expect(textSearch[0]?.id).toBe(second.id);

    expect(await repo.deleteById(first.id)).toBe(true);
    expect(await repo.findById(first.id)).toBeNull();
    expect(await repo.deleteById("missing-id")).toBe(false);
  });
});
