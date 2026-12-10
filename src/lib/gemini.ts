import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { ZodError } from "zod";
import {
  ExtractedResumeSchema,
  ModelReasoningOutputSchema,
  type AllowedResumeMimeType,
  type AnalysisErrorCode,
  type ExtractedResume,
  type ModelReasoningOutput,
} from "./schemas";

export interface GeminiConfig {
  apiKey: string;
  flashModel: string;
  proModel: string;
  embeddingModel: string;
  timeoutMs: number;
}

export class AnalysisAppError extends Error {
  public readonly code: AnalysisErrorCode;
  public readonly retryable: boolean;

  constructor(
    code: AnalysisErrorCode,
    message: string,
    retryable: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AnalysisAppError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function getGeminiConfig(): GeminiConfig {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  const rawTimeout = Number(process.env.GEMINI_TIMEOUT_MS ?? "45000");
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 1000 ? rawTimeout : 45_000;

  return {
    apiKey,
    flashModel: process.env.GEMINI_FLASH_MODEL?.trim() || "gemini-3.8-flash",
    proModel: process.env.GEMINI_PRO_MODEL?.trim() || "gemini-3.1-pro-preview",
    embeddingModel:
      process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001",
    timeoutMs,
  };
}

export function classifyGeminiError(err: unknown): AnalysisAppError {
  if (err instanceof AnalysisAppError) {
    return err;
  }

  if (err instanceof ZodError || err instanceof SyntaxError) {
    return new AnalysisAppError(
      "MODEL_VALIDATION_FAILED",
      "The AI model returned a malformed or schema-invalid response. Please retry.",
      true,
      { cause: err },
    );
  }

  if (err instanceof DOMException && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new AnalysisAppError(
      "TIMEOUT",
      "Analysis timed out waiting for the Gemini API. Please retry.",
      true,
      { cause: err },
    );
  }

  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();

  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("aborted") ||
    lower.includes("etimedout")
  ) {
    return new AnalysisAppError(
      "TIMEOUT",
      "The Gemini request timed out. Please retry.",
      true,
      { cause: err },
    );
  }

  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("quota")) {
    return new AnalysisAppError(
      "RATE_LIMIT",
      "Gemini API rate limit reached. Please wait a moment and retry.",
      true,
      { cause: err },
    );
  }

  if (
    lower.includes("unable to process input") ||
    lower.includes("pdf") && (lower.includes("corrupt") || lower.includes("invalid") || lower.includes("password")) ||
    lower.includes("could not decode") ||
    lower.includes("unsupported")
  ) {
    return new AnalysisAppError(
      "UNREADABLE_DOCUMENT",
      "This PDF or image could not be read. Ensure it is not password-protected or corrupted, or export a fresh PDF/PNG.",
      false,
      { cause: err },
    );
  }

  if (lower.includes("api key") || lower.includes("401") || lower.includes("403")) {
    return new AnalysisAppError(
      "MISSING_API_KEY",
      "Server GEMINI_API_KEY is missing or unauthorized.",
      false,
      { cause: err },
    );
  }

  return new AnalysisAppError(
    "INTERNAL_ERROR",
    "Unexpected error during Gemini analysis. Please retry.",
    true,
    { cause: err },
  );
}

const EXTRACTED_RESUME_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    isReadable: { type: "boolean" },
    unreadableReason: { type: ["string", "null"] },
    candidateName: { type: ["string", "null"] },
    headline: { type: ["string", "null"] },
    canonicalResumeText: { type: "string" },
    extractedSkills: { type: "array", items: { type: "string" } },
    experience: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          company: { type: "string" },
          title: { type: "string" },
          period: { type: "string" },
          highlights: { type: "array", items: { type: "string" } },
        },
        required: ["company", "title", "period", "highlights"],
      },
    },
    education: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          institution: { type: "string" },
          degree: { type: "string" },
          period: { type: "string" },
        },
        required: ["institution", "degree", "period"],
      },
    },
  },
  required: [
    "isReadable",
    "unreadableReason",
    "candidateName",
    "headline",
    "canonicalResumeText",
    "extractedSkills",
    "experience",
    "education",
  ],
};

const RUBRIC_RATING_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    rating: { type: "integer", minimum: 0, maximum: 5 },
    rationale: { type: "string" },
  },
  required: ["rating", "rationale"],
};

const MODEL_REASONING_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    jdTitle: { type: "string" },
    verdict: { type: "string" },
    rubric: {
      type: "object",
      additionalProperties: false,
      properties: {
        requiredSkills: RUBRIC_RATING_JSON_SCHEMA,
        experienceImpact: RUBRIC_RATING_JSON_SCHEMA,
        domainArchitecture: RUBRIC_RATING_JSON_SCHEMA,
        roleAlignment: RUBRIC_RATING_JSON_SCHEMA,
      },
      required: [
        "requiredSkills",
        "experienceImpact",
        "domainArchitecture",
        "roleAlignment",
      ],
    },
    skills: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          skill: { type: "string" },
          importance: { type: "string", enum: ["required", "preferred"] },
          status: { type: "string", enum: ["matched", "partial", "missing"] },
          rationale: { type: "string" },
          jdQuotes: { type: "array", items: { type: "string" } },
          resumeQuotes: { type: "array", items: { type: "string" } },
        },
        required: [
          "skill",
          "importance",
          "status",
          "rationale",
          "jdQuotes",
          "resumeQuotes",
        ],
      },
    },
    rewrites: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          section: { type: "string" },
          targetGap: { type: "string" },
          beforeText: { type: "string" },
          afterText: { type: "string" },
          rationale: { type: "string" },
          resumeQuote: { type: "string" },
          jdQuote: { type: "string" },
        },
        required: [
          "section",
          "targetGap",
          "beforeText",
          "afterText",
          "rationale",
          "resumeQuote",
          "jdQuote",
        ],
      },
    },
    interviewQuestions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          question: { type: "string" },
          targetSkill: { type: "string" },
          difficulty: { type: "string", enum: ["core", "deep"] },
          rationale: { type: "string" },
          whatGoodLooksLike: { type: "string" },
          jdQuote: { type: "string" },
          resumeQuote: { type: ["string", "null"] },
        },
        required: [
          "question",
          "targetSkill",
          "difficulty",
          "rationale",
          "whatGoodLooksLike",
          "jdQuote",
          "resumeQuote",
        ],
      },
    },
  },
  required: ["jdTitle", "verdict", "rubric", "skills", "rewrites", "interviewQuestions"],
};

export interface GeminiClient {
  readonly modelNames: {
    extraction: string;
    reasoning: string;
    embedding: string;
  };
  /**
   * Stable hash of the active model names + system prompts. Included in the
   * analysis input hash so that changing a model or prompt invalidates the
   * cache instead of replaying stale results.
   */
  readonly generationFingerprint: string;
  extractResume(params: {
    resumeBytes: Uint8Array;
    mimeType: AllowedResumeMimeType;
    fileName: string;
    signal?: AbortSignal;
  }): Promise<ExtractedResume>;
  analyzeFit(params: {
    extractedResume: ExtractedResume;
    jdText: string;
    signal?: AbortSignal;
    onDelta?: (chunk: string) => void;
  }): Promise<ModelReasoningOutput>;
  embedText(params: {
    text: string;
    taskType?: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";
    signal?: AbortSignal;
  }): Promise<number[] | null>;
}

const EXTRACTION_SYSTEM_INSTRUCTION = `You are a high-precision multimodal resume extractor.
Read the attached PDF or image resume directly and output JSON matching the schema.
Rules:
1. If the document is blank, illegible, corrupted, password-protected, or not a resume/CV, set isReadable=false, explain clearly in unreadableReason, and return empty strings/arrays for the remaining fields.
2. Otherwise set isReadable=true and unreadableReason=null.
3. Produce canonicalResumeText as clean, faithful plain text preserving all headings, bullets, metrics, dates, and technical terms in natural reading order. Do NOT summarize or omit bullet points.
4. Preserve exact spellings and numbers in canonicalResumeText so downstream verbatim quotes match character-for-character.`;

const REASONING_SYSTEM_INSTRUCTION = `You are an exacting staff technical interviewer and hiring bar calibration evaluator.
Evaluate the candidate's canonicalResumeText against the job description (jdText) strictly following this fixed rubric:
- requiredSkills (0-5): 0=no overlap, 1=<25% required skills, 2=25-49%, 3=50-74%, 4=75-94%, 5=95-100% with depth.
- experienceImpact (0-5): 0=irrelevant, 2=task-based bullets without outcomes, 4=clear ownership and quantified impact, 5=multi-system impact at target scale.
- domainArchitecture (0-5): alignment on distributed systems, data/ML, frontend, or domain complexity requested by the JD.
- roleAlignment (0-5): seniority, leadership, cross-functional scope, and tenure alignment.

Strict Grounding Rules:
1. EVERY quote in jdQuotes, jdQuote must be an EXACT verbatim substring from jdText.
2. EVERY quote in resumeQuotes, resumeQuote, and beforeText (when rewriting an existing bullet/line) must be an EXACT verbatim substring from canonicalResumeText.
3. Never invent skills, metrics, or employment history. For missing skills, set resumeQuotes to [].
4. Provide 1-sentence verdict summarizing overall fit and key gap.
5. Provide 3-6 actionable rewrites targeting real gaps where existing resume bullets can be sharpened truthfully (or clearly marked placeholder metrics like "[X%]" if a metric is missing).
6. Provide 5-8 targeted interview questions specifically probing identified missing or partial skills.`;

/**
 * Derives a deterministic fingerprint from everything that can change model
 * output for the same input: the three model names and both system prompts.
 * Folded into the cache key so a model/prompt change always busts the cache.
 */
export function computeGenerationFingerprint(config: GeminiConfig): string {
  const hash = createHash("sha256");
  hash.update("GENERATION_FINGERPRINT_V1\n", "utf8");
  hash.update(`extract:${config.flashModel}\n`, "utf8");
  hash.update(`reason:${config.proModel}\n`, "utf8");
  hash.update(`embed:${config.embeddingModel}\n`, "utf8");
  hash.update("--EXTRACT-SYSTEM--\n", "utf8");
  hash.update(EXTRACTION_SYSTEM_INSTRUCTION, "utf8");
  hash.update("\n--REASON-SYSTEM--\n", "utf8");
  hash.update(REASONING_SYSTEM_INSTRUCTION, "utf8");
  return hash.digest("hex");
}

export function createGeminiClient(config: GeminiConfig = getGeminiConfig()): GeminiClient {
  if (!config.apiKey) {
    throw new AnalysisAppError(
      "MISSING_API_KEY",
      "GEMINI_API_KEY is not configured on the server. Add it to .env.local and restart.",
      false,
    );
  }

  const ai = new GoogleGenAI({ apiKey: config.apiKey });

  return {
    modelNames: {
      extraction: config.flashModel,
      reasoning: config.proModel,
      embedding: config.embeddingModel,
    },
    generationFingerprint: computeGenerationFingerprint(config),

    async extractResume({ resumeBytes, mimeType, fileName, signal }) {
      try {
        const base64Data = Buffer.from(resumeBytes).toString("base64");
        const filePart =
          mimeType === "application/pdf"
            ? {
                type: "document" as const,
                mime_type: "application/pdf" as const,
                data: base64Data,
              }
            : {
                type: "image" as const,
                mime_type: mimeType,
                data: base64Data,
              };

        const interaction = await ai.interactions.create(
          {
            model: config.flashModel,
            store: false,
            system_instruction: EXTRACTION_SYSTEM_INSTRUCTION,
            input: [
              {
                type: "text",
                text: `Extract structured fields and canonical plain text from resume file "${fileName}".`,
              },
              filePart,
            ],
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: EXTRACTED_RESUME_JSON_SCHEMA,
            },
            generation_config: {
              temperature: 0,
              seed: 42,
              max_output_tokens: 8192,
            },
          },
          {
            timeout_ms: config.timeoutMs,
            fetchOptions: signal ? { signal } : undefined,
          },
        );

        const rawText = interaction.output_text ?? "";
        const parsedJson: unknown = JSON.parse(rawText);
        return ExtractedResumeSchema.parse(parsedJson);
      } catch (err) {
        throw classifyGeminiError(err);
      }
    },

    async analyzeFit({ extractedResume, jdText, signal, onDelta }) {
      try {
        const prompt = [
          "### JOB DESCRIPTION (jdText)",
          jdText,
          "",
          "### CANONICAL RESUME TEXT (canonicalResumeText)",
          extractedResume.canonicalResumeText,
          "",
          "### EXTRACTED RESUME METADATA",
          JSON.stringify({
            candidateName: extractedResume.candidateName,
            headline: extractedResume.headline,
            extractedSkills: extractedResume.extractedSkills,
          }),
        ].join("\n");

        const stream = await ai.interactions.create(
          {
            model: config.proModel,
            store: false,
            stream: true,
            system_instruction: REASONING_SYSTEM_INSTRUCTION,
            input: prompt,
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: MODEL_REASONING_JSON_SCHEMA,
            },
            generation_config: {
              temperature: 0,
              seed: 42,
              max_output_tokens: 8192,
            },
          },
          {
            timeout_ms: config.timeoutMs,
            fetchOptions: signal ? { signal } : undefined,
          },
        );

        let accumulated = "";
        for await (const event of stream) {
          if (event.event_type === "error") {
            throw new AnalysisAppError(
              "INTERNAL_ERROR",
              event.error?.message || "Gemini stream emitted an error event.",
              true,
            );
          }
          if (event.event_type === "step.delta" && event.delta.type === "text") {
            accumulated += event.delta.text;
            onDelta?.(event.delta.text);
          }
        }

        const parsedJson: unknown = JSON.parse(accumulated);
        return ModelReasoningOutputSchema.parse(parsedJson);
      } catch (err) {
        throw classifyGeminiError(err);
      }
    },

    async embedText({ text, taskType = "RETRIEVAL_DOCUMENT", signal }) {
      try {
        const response = await ai.models.embedContent({
          model: config.embeddingModel,
          contents: text,
          config: {
            outputDimensionality: 768,
            taskType,
            abortSignal: signal,
          },
        });
        const values = response.embeddings?.[0]?.values;
        return values && values.length > 0 ? values : null;
      } catch {
        // Embeddings enhance history search but should never block the primary evaluation.
        return null;
      }
    },
  };
}

/**
 * Deterministic test fixture client used exclusively when E2E_MOCK_GEMINI=1
 * so Playwright E2E runs deterministically offline without live API quota.
 */
export function createMockGeminiClient(): GeminiClient {
  return {
    modelNames: {
      extraction: "gemini-3.8-flash (mock)",
      reasoning: "gemini-3.1-pro-preview (mock)",
      embedding: "gemini-embedding-001 (mock)",
    },
    generationFingerprint: "mock-gemini-v1",
    async extractResume({ resumeBytes, fileName }) {
      const decoded = Buffer.from(resumeBytes).toString("utf8");
      if (fileName.toLowerCase().includes("corrupt") || resumeBytes.length < 16) {
        return {
          isReadable: false,
          unreadableReason: "Document appears empty or corrupted.",
          candidateName: null,
          headline: null,
          canonicalResumeText: "",
          extractedSkills: [],
          experience: [],
          education: [],
        };
      }
      const canonical =
        decoded.includes("TypeScript") || decoded.includes("PostgreSQL")
          ? decoded.replace(/[^\x20-\x7E\n]/g, " ").trim()
          : [
              "Alex Rivera",
              "Senior Full-Stack Engineer",
              "Summary: Built production TypeScript and Next.js applications backed by PostgreSQL.",
              "Experience:",
              "Acme Cloud — Senior Software Engineer (2022–2025)",
              "- Built TypeScript REST APIs and React dashboards serving 120k monthly active users.",
              "- Designed PostgreSQL schemas and reduced slow query p95 latency by 38%.",
              "Skills: TypeScript, React, Next.js, Node.js, PostgreSQL, Docker",
              "Education: B.S. Computer Science, State University (2018)",
            ].join("\n");

      return {
        isReadable: true,
        unreadableReason: null,
        candidateName: "Alex Rivera",
        headline: "Senior Full-Stack Engineer",
        canonicalResumeText: canonical,
        extractedSkills: ["TypeScript", "React", "Next.js", "PostgreSQL", "Docker"],
        experience: [
          {
            company: "Acme Cloud",
            title: "Senior Software Engineer",
            period: "2022–2025",
            highlights: [
              "Built TypeScript REST APIs and React dashboards serving 120k monthly active users.",
              "Designed PostgreSQL schemas and reduced slow query p95 latency by 38%.",
            ],
          },
        ],
        education: [
          {
            institution: "State University",
            degree: "B.S. Computer Science",
            period: "2018",
          },
        ],
      };
    },
    async analyzeFit({ extractedResume, jdText, onDelta }) {
      onDelta?.('{"verdict":"Strong TypeScript and PostgreSQL alignment');
      const hasPgvector = extractedResume.canonicalResumeText
        .toLowerCase()
        .includes("pgvector");
      const firstLine = jdText.split("\n")[0]?.trim() || "Target Role";
      const jdTs = jdText.includes("TypeScript") ? "TypeScript" : firstLine.slice(0, 30);
      const jdPg = jdText.includes("PostgreSQL") ? "PostgreSQL" : firstLine.slice(0, 30);
      const jdVec = jdText.includes("pgvector") ? "pgvector" : firstLine.slice(0, 30);

      const resumeBullet =
        "Built TypeScript REST APIs and React dashboards serving 120k monthly active users.";
      const resumeQuote = extractedResume.canonicalResumeText.includes(resumeBullet)
        ? resumeBullet
        : extractedResume.canonicalResumeText.slice(0, 60);

      return {
        jdTitle: firstLine.slice(0, 80),
        verdict:
          "Strong TypeScript and PostgreSQL alignment with an actionable gap in vector search and streaming observability.",
        rubric: {
          requiredSkills: {
            rating: hasPgvector ? 5 : 4,
            rationale: "Core TypeScript and PostgreSQL requirements are evidenced in production.",
          },
          experienceImpact: {
            rating: 4,
            rationale: "Quantified latency reduction and MAU scale reported.",
          },
          domainArchitecture: {
            rating: 3,
            rationale: "Solid API and database fundamentals; vector indexing is missing.",
          },
          roleAlignment: {
            rating: 4,
            rationale: "Senior engineering scope aligns with role expectations.",
          },
        },
        skills: [
          {
            skill: "TypeScript",
            importance: "required",
            status: "matched",
            rationale: "Production TypeScript API and UI ownership demonstrated.",
            jdQuotes: [jdTs],
            resumeQuotes: [
              extractedResume.canonicalResumeText.includes("TypeScript")
                ? "TypeScript"
                : resumeQuote,
            ],
          },
          {
            skill: "PostgreSQL",
            importance: "required",
            status: "matched",
            rationale: "Schema design and p95 latency optimization demonstrated.",
            jdQuotes: [jdPg],
            resumeQuotes: [
              extractedResume.canonicalResumeText.includes("PostgreSQL")
                ? "PostgreSQL"
                : resumeQuote,
            ],
          },
          {
            skill: "pgvector",
            importance: "required",
            status: hasPgvector ? "matched" : "missing",
            rationale: hasPgvector
              ? "Vector indexing experience found."
              : "No pgvector or semantic embedding storage experience mentioned.",
            jdQuotes: [jdVec],
            resumeQuotes: [],
          },
        ],
        rewrites: [
          {
            section: "Experience — Acme Cloud",
            targetGap: "Highlight schema design and high-throughput API validation",
            beforeText: resumeQuote,
            afterText:
              "Architected strict TypeScript REST and streaming endpoints validated with Zod, serving 120k monthly active users with 99.95% uptime.",
            rationale:
              "Connects existing API experience directly to strict schema validation and streaming reliability.",
            resumeQuote,
            jdQuote: jdTs,
          },
        ],
        interviewQuestions: [
          {
            question:
              "How would you design a pgvector similarity index in PostgreSQL while keeping exact relational filtering fast?",
            targetSkill: "pgvector",
            difficulty: "deep",
            rationale: "Directly probes the missing pgvector requirement.",
            whatGoodLooksLike:
              "Discusses HNSW vs IVFFlat trade-offs, cosine distance (<=>), pre/post-filtering selectivity, and embedding dimensionality.",
            jdQuote: jdVec,
            resumeQuote: null,
          },
        ],
      };
    },
    async embedText({ text }) {
      const vec = new Array<number>(768).fill(0);
      for (let i = 0; i < text.length; i += 1) {
        const idx = i % 768;
        vec[idx] = (vec[idx] ?? 0) + (text.charCodeAt(i) % 31) / 100;
      }
      return vec;
    },
  };
}
