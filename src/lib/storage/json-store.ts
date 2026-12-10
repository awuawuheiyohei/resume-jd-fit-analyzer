import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  AnalysisResultSchema,
  type AnalysisResult,
  type AnalysisSummary,
} from "@/lib/schemas";
import {
  cosineSimilarity,
  toAnalysisSummary,
  type AnalysisRepository,
} from "./types";

const StoredRecordSchema = z.object({
  result: AnalysisResultSchema,
  embedding: z.array(z.number()).nullable(),
});

const StoreFileSchema = z.object({
  version: z.literal(1),
  items: z.array(StoredRecordSchema),
});

type StoredRecord = z.infer<typeof StoredRecordSchema>;

export function resolveLocalStorePath(): string {
  const custom = process.env.LOCAL_STORE_PATH?.trim();
  if (custom) {
    // Turbopack cannot statically scope this runtime path; the value comes from
    // LOCAL_STORE_PATH (dev/test override) and never affects route bundling.
    return path.isAbsolute(custom)
      ? custom
      : path.resolve(/* turbopackIgnore: true */ process.cwd(), custom);
  }
  return path.join(process.cwd(), "data", "analyses.json");
}

export class JsonAnalysisRepository implements AnalysisRepository {
  public readonly backend = "json" as const;
  private readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string = resolveLocalStorePath()) {
    this.filePath = filePath;
  }

  private async readRecords(): Promise<StoredRecord[]> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const json: unknown = JSON.parse(raw);
      const parsed = StoreFileSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data.items;
      }
      return [];
    } catch {
      return [];
    }
  }

  private async writeRecords(items: StoredRecord[]): Promise<void> {
    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const payload = JSON.stringify({ version: 1 as const, items }, null, 2);
    await writeFile(tmpPath, payload, "utf8");
    await rename(tmpPath, this.filePath);
  }

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async findById(id: string): Promise<AnalysisResult | null> {
    const records = await this.readRecords();
    const match = records.find((r) => r.result.id === id);
    return match ? match.result : null;
  }

  async findByInputHash(inputHash: string): Promise<AnalysisResult | null> {
    const records = await this.readRecords();
    const match = records.find((r) => r.result.inputHash === inputHash);
    return match ? match.result : null;
  }

  async save(
    result: AnalysisResult,
    embedding: number[] | null,
  ): Promise<AnalysisResult> {
    return this.withWriteLock(async () => {
      const records = await this.readRecords();
      const storedResult: AnalysisResult = {
        ...result,
        storageBackend: "json",
      };
      const existingIdx = records.findIndex(
        (r) => r.result.inputHash === storedResult.inputHash,
      );
      const nextRecord: StoredRecord = {
        result: storedResult,
        embedding,
      };
      if (existingIdx >= 0) {
        records[existingIdx] = nextRecord;
      } else {
        records.unshift(nextRecord);
      }
      await this.writeRecords(records.slice(0, 200));
      return storedResult;
    });
  }

  async listRecent(limit = 20): Promise<AnalysisSummary[]> {
    const records = await this.readRecords();
    return records
      .slice()
      .sort((a, b) => b.result.createdAt.localeCompare(a.result.createdAt))
      .slice(0, limit)
      .map((r) => toAnalysisSummary(r.result));
  }

  async searchSimilar(params: {
    queryVector?: number[] | null;
    queryText?: string;
    limit?: number;
  }): Promise<AnalysisSummary[]> {
    const limit = params.limit ?? 20;
    const records = await this.readRecords();
    const queryVector = params.queryVector ?? null;

    if (queryVector && queryVector.length > 0) {
      const withVectors = records.filter((r) => r.embedding && r.embedding.length > 0);
      if (withVectors.length > 0) {
        return withVectors
          .map((r) => ({
            record: r,
            similarity: cosineSimilarity(queryVector, r.embedding ?? []),
          }))
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, limit)
          .map((entry) => toAnalysisSummary(entry.record.result, entry.similarity));
      }
    }

    const q = (params.queryText ?? "").trim().toLowerCase();
    if (!q) {
      return this.listRecent(limit);
    }

    return records
      .filter((r) => {
        const haystack = [
          r.result.jdTitle,
          r.result.candidateName ?? "",
          r.result.verdict,
          r.result.fileName,
          ...r.result.skills.map((s) => s.skill),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      })
      .sort((a, b) => b.result.createdAt.localeCompare(a.result.createdAt))
      .slice(0, limit)
      .map((r) => toAnalysisSummary(r.result));
  }

  async deleteById(id: string): Promise<boolean> {
    return this.withWriteLock(async () => {
      const records = await this.readRecords();
      const filtered = records.filter((r) => r.result.id !== id);
      if (filtered.length === records.length) {
        return false;
      }
      await this.writeRecords(filtered);
      return true;
    });
  }
}
