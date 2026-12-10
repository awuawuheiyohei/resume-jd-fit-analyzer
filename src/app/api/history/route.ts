import { resolveDefaultGeminiClient } from "@/lib/pipeline";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim() ?? "";
  const rawLimit = Number(url.searchParams.get("limit") ?? "20");
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
    : 20;

  try {
    const repo = getRepository();

    if (!query) {
      const items = await repo.listRecent(limit);
      return Response.json({ backend: repo.backend, items });
    }

    let queryVector: number[] | null = null;
    try {
      const gemini = resolveDefaultGeminiClient();
      queryVector = await gemini.embedText({
        text: query,
        taskType: "RETRIEVAL_QUERY",
        signal: request.signal,
      });
    } catch {
      queryVector = null;
    }

    const items = await repo.searchSimilar({
      queryVector,
      queryText: query,
      limit,
    });
    return Response.json({ backend: repo.backend, items });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load saved analyses.";
    return Response.json({ error: message }, { status: 500 });
  }
}
