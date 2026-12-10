import { Pool } from "pg";
import {
  AnalysisResultSchema,
  type AnalysisResult,
  type AnalysisSummary,
} from "@/lib/schemas";
import { toAnalysisSummary, type AnalysisRepository } from "./types";

interface SummaryRow {
  id: string;
  input_hash: string;
  created_at: Date | string;
  file_name: string;
  candidate_name: string | null;
  jd_title: string;
  fit_score: number;
  verdict: string;
  similarity?: number;
}

interface PayloadRow {
  payload: unknown;
}

declare global {
  var __resumeFitPgPool: Pool | undefined;
  var __resumeFitPgSchemaReady: Promise<void> | undefined;
}

function getPool(connectionString: string): Pool {
  if (!globalThis.__resumeFitPgPool) {
    globalThis.__resumeFitPgPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalThis.__resumeFitPgPool;
}

function formatVectorLiteral(values: readonly number[]): string {
  const sanitized = values.map((v) => (Number.isFinite(v) ? v : 0));
  return `[${sanitized.join(",")}]`;
}

function rowToSummary(row: SummaryRow): AnalysisSummary {
  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at);
  return {
    id: row.id,
    inputHash: row.input_hash,
    createdAt,
    fileName: row.file_name,
    candidateName: row.candidate_name,
    jdTitle: row.jd_title,
    fitScore: row.fit_score,
    verdict: row.verdict,
    storageBackend: "postgres",
    ...(row.similarity !== undefined
      ? { similarity: Math.max(0, Math.min(1, Number(row.similarity.toFixed(4)))) }
      : {}),
  };
}

export class PostgresAnalysisRepository implements AnalysisRepository {
  public readonly backend = "postgres" as const;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = getPool(connectionString);
  }

  private async ensureSchema(): Promise<void> {
    if (!globalThis.__resumeFitPgSchemaReady) {
      globalThis.__resumeFitPgSchemaReady = (async () => {
        await this.pool.query("CREATE EXTENSION IF NOT EXISTS vector;");
        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS analyses (
            id TEXT PRIMARY KEY,
            input_hash TEXT UNIQUE NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            file_name TEXT NOT NULL,
            candidate_name TEXT,
            jd_title TEXT NOT NULL,
            fit_score INTEGER NOT NULL,
            verdict TEXT NOT NULL,
            payload JSONB NOT NULL,
            embedding vector(768)
          );
        `);
        await this.pool.query(
          "CREATE INDEX IF NOT EXISTS analyses_created_at_idx ON analyses (created_at DESC);",
        );
      })();
    }
    try {
      await globalThis.__resumeFitPgSchemaReady;
    } catch (err) {
      globalThis.__resumeFitPgSchemaReady = undefined;
      throw err;
    }
  }

  async findById(id: string): Promise<AnalysisResult | null> {
    await this.ensureSchema();
    const res = await this.pool.query<PayloadRow>(
      "SELECT payload FROM analyses WHERE id = $1 LIMIT 1;",
      [id],
    );
    const row = res.rows[0];
    if (!row) return null;
    const parsed = AnalysisResultSchema.safeParse(row.payload);
    return parsed.success ? { ...parsed.data, storageBackend: "postgres" } : null;
  }

  async findByInputHash(inputHash: string): Promise<AnalysisResult | null> {
    await this.ensureSchema();
    const res = await this.pool.query<PayloadRow>(
      "SELECT payload FROM analyses WHERE input_hash = $1 LIMIT 1;",
      [inputHash],
    );
    const row = res.rows[0];
    if (!row) return null;
    const parsed = AnalysisResultSchema.safeParse(row.payload);
    return parsed.success ? { ...parsed.data, storageBackend: "postgres" } : null;
  }

  async save(
    result: AnalysisResult,
    embedding: number[] | null,
  ): Promise<AnalysisResult> {
    await this.ensureSchema();
    const stored: AnalysisResult = {
      ...result,
      storageBackend: "postgres",
    };
    const vectorLiteral =
      embedding && embedding.length === 768
        ? formatVectorLiteral(embedding)
        : null;

    await this.pool.query(
      `
      INSERT INTO analyses (
        id, input_hash, created_at, file_name, candidate_name,
        jd_title, fit_score, verdict, payload, embedding
      ) VALUES ($1, $2, $3::timestamptz, $4, $5, $6, $7, $8, $9::jsonb, $10::vector)
      ON CONFLICT (input_hash) DO UPDATE SET
        created_at = EXCLUDED.created_at,
        file_name = EXCLUDED.file_name,
        candidate_name = EXCLUDED.candidate_name,
        jd_title = EXCLUDED.jd_title,
        fit_score = EXCLUDED.fit_score,
        verdict = EXCLUDED.verdict,
        payload = EXCLUDED.payload,
        embedding = COALESCE(EXCLUDED.embedding, analyses.embedding);
      `,
      [
        stored.id,
        stored.inputHash,
        stored.createdAt,
        stored.fileName,
        stored.candidateName,
        stored.jdTitle,
        stored.fitScore,
        stored.verdict,
        JSON.stringify(stored),
        vectorLiteral,
      ],
    );
    return stored;
  }

  async listRecent(limit = 20): Promise<AnalysisSummary[]> {
    await this.ensureSchema();
    const res = await this.pool.query<SummaryRow>(
      `
      SELECT id, input_hash, created_at, file_name, candidate_name, jd_title, fit_score, verdict
      FROM analyses
      ORDER BY created_at DESC
      LIMIT $1;
      `,
      [limit],
    );
    return res.rows.map(rowToSummary);
  }

  async searchSimilar(params: {
    queryVector?: number[] | null;
    queryText?: string;
    limit?: number;
  }): Promise<AnalysisSummary[]> {
    await this.ensureSchema();
    const limit = params.limit ?? 20;
    const queryVector = params.queryVector ?? null;

    if (queryVector && queryVector.length === 768) {
      const vectorLiteral = formatVectorLiteral(queryVector);
      const res = await this.pool.query<SummaryRow>(
        `
        SELECT
          id, input_hash, created_at, file_name, candidate_name, jd_title, fit_score, verdict,
          (1 - (embedding <=> $1::vector))::float8 AS similarity
        FROM analyses
        WHERE embedding IS NOT NULL
        ORDER BY embedding <=> $1::vector ASC
        LIMIT $2;
        `,
        [vectorLiteral, limit],
      );
      if (res.rows.length > 0) {
        return res.rows.map(rowToSummary);
      }
    }

    const q = (params.queryText ?? "").trim();
    if (!q) {
      return this.listRecent(limit);
    }

    const res = await this.pool.query<SummaryRow>(
      `
      SELECT id, input_hash, created_at, file_name, candidate_name, jd_title, fit_score, verdict
      FROM analyses
      WHERE jd_title ILIKE $1
         OR COALESCE(candidate_name, '') ILIKE $1
         OR verdict ILIKE $1
         OR file_name ILIKE $1
      ORDER BY created_at DESC
      LIMIT $2;
      `,
      [`%${q}%`, limit],
    );
    return res.rows.map(rowToSummary);
  }

  async deleteById(id: string): Promise<boolean> {
    await this.ensureSchema();
    const res = await this.pool.query("DELETE FROM analyses WHERE id = $1;", [id]);
    return (res.rowCount ?? 0) > 0;
  }
}

export { toAnalysisSummary };
