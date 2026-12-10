import { randomUUID } from "node:crypto";
import {
  AnalysisAppError,
  classifyGeminiError,
  createGeminiClient,
  createMockGeminiClient,
  type GeminiClient,
} from "./gemini";
import {
  ALLOWED_RESUME_MIME_TYPES,
  AnalysisResultSchema,
  MAX_JD_LENGTH,
  MAX_RESUME_BYTES,
  MIN_JD_LENGTH,
  RUBRIC_VERSION,
  type AllowedResumeMimeType,
  type AnalysisResult,
  type InterviewQuestion,
  type RewriteSuggestion,
  type SkillAssessment,
  type SourceSpan,
  type StorageBackend,
  type StreamEvent,
} from "./schemas";
import {
  computeDeterministicScore,
  computeInputHash,
  normalizeJdText,
} from "./scoring";
import { auditSpans, resolveSourceSpan } from "./spans";

export interface PipelinePersistence {
  readonly backend: StorageBackend;
  findByInputHash(inputHash: string): Promise<AnalysisResult | null>;
  save(result: AnalysisResult, embedding: number[] | null): Promise<AnalysisResult>;
}

export interface RunPipelineParams {
  resumeBytes: Uint8Array;
  fileName: string;
  mimeType: string;
  jdText: string;
  bypassCache?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
  geminiClient?: GeminiClient;
  persistence?: PipelinePersistence;
}

export function isAllowedResumeMimeType(
  mimeType: string,
): mimeType is AllowedResumeMimeType {
  return (ALLOWED_RESUME_MIME_TYPES as readonly string[]).includes(mimeType);
}

export function validateAnalyzeInput(params: {
  resumeBytes: Uint8Array;
  fileName: string;
  mimeType: string;
  jdText: string;
}): {
  normalizedJd: string;
  mimeType: AllowedResumeMimeType;
} {
  if (!params.fileName.trim()) {
    throw new AnalysisAppError("INVALID_INPUT", "Resume file name is required.", false);
  }
  if (!isAllowedResumeMimeType(params.mimeType)) {
    throw new AnalysisAppError(
      "INVALID_INPUT",
      `Unsupported file type "${params.mimeType}". Upload a PDF, PNG, JPEG, or WEBP resume.`,
      false,
    );
  }
  if (params.resumeBytes.byteLength === 0) {
    throw new AnalysisAppError("UNREADABLE_DOCUMENT", "Uploaded resume file is empty.", false);
  }
  if (params.resumeBytes.byteLength > MAX_RESUME_BYTES) {
    throw new AnalysisAppError(
      "INVALID_INPUT",
      `Resume exceeds maximum allowed size of ${MAX_RESUME_BYTES / (1024 * 1024)} MB.`,
      false,
    );
  }

  const normalizedJd = normalizeJdText(params.jdText);
  if (normalizedJd.length < MIN_JD_LENGTH) {
    throw new AnalysisAppError(
      "INVALID_INPUT",
      `Job description is too short (${normalizedJd.length} chars). Paste at least ${MIN_JD_LENGTH} characters.`,
      false,
    );
  }
  if (normalizedJd.length > MAX_JD_LENGTH) {
    throw new AnalysisAppError(
      "INVALID_INPUT",
      `Job description exceeds maximum length of ${MAX_JD_LENGTH} characters.`,
      false,
    );
  }

  return {
    normalizedJd,
    mimeType: params.mimeType,
  };
}

export function resolveDefaultGeminiClient(): GeminiClient {
  if (process.env.E2E_MOCK_GEMINI === "1") {
    return createMockGeminiClient();
  }
  return createGeminiClient();
}

export async function runAnalysisPipeline(
  params: RunPipelineParams,
): Promise<AnalysisResult> {
  const emit = params.onEvent ?? (() => undefined);

  try {
    emit({
      type: "stage",
      stage: "validating",
      message: "Validating resume file and job description...",
      progress: 10,
    });

    const { normalizedJd, mimeType } = validateAnalyzeInput({
      resumeBytes: params.resumeBytes,
      fileName: params.fileName,
      mimeType: params.mimeType,
      jdText: params.jdText,
    });

    const client = params.geminiClient ?? resolveDefaultGeminiClient();

    const inputHash = computeInputHash({
      resumeBytes: params.resumeBytes,
      jdText: normalizedJd,
      rubricVersion: RUBRIC_VERSION,
      generationFingerprint: client.generationFingerprint,
    });

    if (!params.bypassCache && params.persistence) {
      const cached = await params.persistence.findByInputHash(inputHash);
      if (cached) {
        const cachedResponse = AnalysisResultSchema.parse({
          ...cached,
          cached: true,
        });
        emit({ type: "result", data: cachedResponse });
        return cachedResponse;
      }
    }

    emit({
      type: "stage",
      stage: "extracting",
      message: `Reading multimodal resume with ${client.modelNames.extraction}...`,
      progress: 28,
    });

    const extracted = await client.extractResume({
      resumeBytes: params.resumeBytes,
      mimeType,
      fileName: params.fileName,
      signal: params.signal,
    });

    if (!extracted.isReadable || extracted.canonicalResumeText.trim().length < 20) {
      throw new AnalysisAppError(
        "UNREADABLE_DOCUMENT",
        extracted.unreadableReason ||
          "Could not extract readable text from this PDF or image. Please upload a clearer file.",
        false,
      );
    }

    emit({
      type: "extraction_preview",
      candidateName: extracted.candidateName,
      skillCount: extracted.extractedSkills.length,
      charCount: extracted.canonicalResumeText.length,
    });

    emit({
      type: "stage",
      stage: "scoring",
      message: `Scoring rubric & grounding evidence with ${client.modelNames.reasoning}...`,
      progress: 55,
    });

    const reasoning = await client.analyzeFit({
      extractedResume: extracted,
      jdText: normalizedJd,
      signal: params.signal,
      onDelta: (chunk) => {
        emit({ type: "delta", stage: "scoring", text: chunk });
      },
    });

    emit({
      type: "stage",
      stage: "verifying",
      message: "Computing deterministic score & verifying character-offset spans...",
      progress: 82,
    });

    const { fitScore, rubricBreakdown } = computeDeterministicScore(reasoning);
    const canonicalResumeText = extracted.canonicalResumeText;
    const allSpans: SourceSpan[] = [];

    const skills: SkillAssessment[] = reasoning.skills.map((item) => {
      const jdSpans = item.jdQuotes.map((q) => {
        const span = resolveSourceSpan("jd", q, normalizedJd);
        allSpans.push(span);
        return span;
      });
      const resumeSpans = item.resumeQuotes.map((q) => {
        const span = resolveSourceSpan("resume", q, canonicalResumeText);
        allSpans.push(span);
        return span;
      });
      return {
        skill: item.skill,
        importance: item.importance,
        status: item.status,
        rationale: item.rationale,
        jdSpans,
        resumeSpans,
      };
    });

    const rewrites: RewriteSuggestion[] = reasoning.rewrites.map((item, idx) => {
      const resumeSpan = resolveSourceSpan("resume", item.resumeQuote, canonicalResumeText);
      const jdSpan = resolveSourceSpan("jd", item.jdQuote, normalizedJd);
      allSpans.push(resumeSpan, jdSpan);
      return {
        id: `rw-${idx + 1}`,
        section: item.section,
        targetGap: item.targetGap,
        beforeText: item.beforeText,
        afterText: item.afterText,
        rationale: item.rationale,
        resumeSpan,
        jdSpan,
      };
    });

    const interviewQuestions: InterviewQuestion[] = reasoning.interviewQuestions.map(
      (item, idx) => {
        const jdSpan = resolveSourceSpan("jd", item.jdQuote, normalizedJd);
        allSpans.push(jdSpan);
        const resumeSpan = item.resumeQuote
          ? resolveSourceSpan("resume", item.resumeQuote, canonicalResumeText)
          : null;
        if (resumeSpan) {
          allSpans.push(resumeSpan);
        }
        return {
          id: `iq-${idx + 1}`,
          question: item.question,
          targetSkill: item.targetSkill,
          difficulty: item.difficulty,
          rationale: item.rationale,
          whatGoodLooksLike: item.whatGoodLooksLike,
          jdSpan,
          resumeSpan,
        };
      },
    );

    const spanAudit = auditSpans(allSpans);

    emit({
      type: "stage",
      stage: "persisting",
      message: "Generating embedding & saving evaluation...",
      progress: 94,
    });

    const summaryForEmbedding = [
      reasoning.jdTitle,
      extracted.candidateName ?? "",
      reasoning.verdict,
      `Skills: ${skills.map((s) => `${s.skill} (${s.status})`).join(", ")}`,
      normalizedJd.slice(0, 1500),
    ]
      .filter(Boolean)
      .join("\n");

    const embedding = await client.embedText({
      text: summaryForEmbedding,
      taskType: "RETRIEVAL_DOCUMENT",
      signal: params.signal,
    });

    const backend: StorageBackend = params.persistence?.backend ?? "json";
    const candidateResult = AnalysisResultSchema.parse({
      id: randomUUID(),
      inputHash,
      rubricVersion: RUBRIC_VERSION,
      createdAt: new Date().toISOString(),
      storageBackend: backend,
      fileName: params.fileName,
      fileMimeType: mimeType,
      jdTitle: reasoning.jdTitle,
      jdText: normalizedJd,
      canonicalResumeText,
      candidateName: extracted.candidateName,
      fitScore,
      verdict: reasoning.verdict,
      rubricBreakdown,
      skills,
      rewrites,
      interviewQuestions,
      spanAudit,
      models: {
        extraction: client.modelNames.extraction,
        reasoning: client.modelNames.reasoning,
        embedding: embedding ? client.modelNames.embedding : null,
      },
      cached: false,
    });

    const saved = params.persistence
      ? await params.persistence.save(candidateResult, embedding)
      : candidateResult;

    emit({ type: "result", data: saved });
    return saved;
  } catch (err) {
    const appError = classifyGeminiError(err);
    emit({
      type: "error",
      code: appError.code,
      message: appError.message,
      retryable: appError.retryable,
    });
    throw appError;
  }
}
