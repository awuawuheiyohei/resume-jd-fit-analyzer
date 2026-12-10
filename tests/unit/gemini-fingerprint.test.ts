import { describe, expect, it } from "vitest";
import { computeGenerationFingerprint, type GeminiConfig } from "@/lib/gemini";

const baseConfig: GeminiConfig = {
  apiKey: "test-key",
  flashModel: "gemini-3.8-flash",
  proModel: "gemini-3.1-pro-preview",
  embeddingModel: "gemini-embedding-001",
  timeoutMs: 45000,
};

describe("computeGenerationFingerprint", () => {
  it("is deterministic for the same config", () => {
    const a = computeGenerationFingerprint(baseConfig);
    const b = computeGenerationFingerprint({ ...baseConfig });
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
  });

  it("changes when the extraction or reasoning model changes", () => {
    const original = computeGenerationFingerprint(baseConfig);
    const flashChanged = computeGenerationFingerprint({
      ...baseConfig,
      flashModel: "gemini-4.0-flash",
    });
    const proChanged = computeGenerationFingerprint({
      ...baseConfig,
      proModel: "gemini-4.0-pro",
    });
    expect(original).not.toBe(flashChanged);
    expect(original).not.toBe(proChanged);
  });
});
