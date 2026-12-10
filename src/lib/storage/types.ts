import type { PipelinePersistence } from "@/lib/pipeline";
import type { AnalysisResult, AnalysisSummary } from "@/lib/schemas";

export interface AnalysisRepository extends PipelinePersistence {
  findById(id: string): Promise<AnalysisResult | null>;
  listRecent(limit?: number): Promise<AnalysisSummary[]>;
  searchSimilar(params: {
    queryVector?: number[] | null;
    queryText?: string;
    limit?: number;
  }): Promise<AnalysisSummary[]>;
  deleteById(id: string): Promise<boolean>;
}

export function toAnalysisSummary(
  result: AnalysisResult,
  similarity?: number,
): AnalysisSummary {
  return {
    id: result.id,
    inputHash: result.inputHash,
    createdAt: result.createdAt,
    fileName: result.fileName,
    candidateName: result.candidateName,
    jdTitle: result.jdTitle,
    fitScore: result.fitScore,
    verdict: result.verdict,
    storageBackend: result.storageBackend,
    ...(similarity !== undefined ? { similarity } : {}),
  };
}

export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, Number((dot / denom).toFixed(4))));
}
