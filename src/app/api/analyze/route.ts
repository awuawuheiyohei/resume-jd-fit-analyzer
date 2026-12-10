import { runAnalysisPipeline } from "@/lib/pipeline";
import { StreamEventSchema, type StreamEvent } from "@/lib/schemas";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";

function encodeNdjsonEvent(event: StreamEvent): Uint8Array {
  const validated = StreamEventSchema.parse(event);
  return new TextEncoder().encode(`${JSON.stringify(validated)}\n`);
}

export async function POST(request: Request): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json(
      {
        type: "error",
        code: "INVALID_INPUT",
        message: "Request must be multipart/form-data containing a resume file and jdText.",
        retryable: false,
      },
      { status: 400 },
    );
  }

  const fileEntry = formData.get("resume");
  const jdEntry = formData.get("jdText");
  const bypassCacheEntry = formData.get("bypassCache");

  if (!(fileEntry instanceof File)) {
    return Response.json(
      {
        type: "error",
        code: "INVALID_INPUT",
        message: "Missing resume file in form field 'resume'.",
        retryable: false,
      },
      { status: 400 },
    );
  }

  if (typeof jdEntry !== "string") {
    return Response.json(
      {
        type: "error",
        code: "INVALID_INPUT",
        message: "Missing job description string in form field 'jdText'.",
        retryable: false,
      },
      { status: 400 },
    );
  }

  const resumeBuffer = new Uint8Array(await fileEntry.arrayBuffer());
  const fileName = fileEntry.name || "resume";
  const mimeType = fileEntry.type || "application/pdf";
  const bypassCache = bypassCacheEntry === "true";

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const safeEnqueue = (event: StreamEvent) => {
        if (closed || request.signal.aborted) return;
        controller.enqueue(encodeNdjsonEvent(event));
      };

      try {
        const persistence = getRepository();
        await runAnalysisPipeline({
          resumeBytes: resumeBuffer,
          fileName,
          mimeType,
          jdText: jdEntry,
          bypassCache,
          signal: request.signal,
          persistence,
          onEvent: safeEnqueue,
        });
      } catch {
        // Structured error event already emitted by runAnalysisPipeline.
      } finally {
        if (!closed) {
          closed = true;
          controller.close();
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
