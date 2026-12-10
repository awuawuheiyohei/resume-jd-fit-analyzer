import { JsonAnalysisRepository } from "./json-store";
import { PostgresAnalysisRepository } from "./postgres";
import type { AnalysisRepository } from "./types";

export function getRepository(): AnalysisRepository {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    return new PostgresAnalysisRepository(databaseUrl);
  }
  return new JsonAnalysisRepository();
}

export type { AnalysisRepository };
