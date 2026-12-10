import { z } from "zod";

export const RUBRIC_VERSION = "v1.0" as const;

export const ALLOWED_RESUME_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export type AllowedResumeMimeType = (typeof ALLOWED_RESUME_MIME_TYPES)[number];

export const MAX_RESUME_BYTES = 10 * 1024 * 1024; // 10 MB
export const MIN_JD_LENGTH = 40;
export const MAX_JD_LENGTH = 30_000;

export const SourceDocSchema = z.enum(["resume", "jd"]);
export type SourceDoc = z.infer<typeof SourceDocSchema>;

export const SourceSpanSchema = z.object({
  doc: SourceDocSchema,
  quote: z.string().min(1),
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().nonnegative(),
  verified: z.boolean(),
});
export type SourceSpan = z.infer<typeof SourceSpanSchema>;

export const ModelQuoteSchema = z.object({
  doc: SourceDocSchema,
  quote: z.string().min(1),
});
export type ModelQuote = z.infer<typeof ModelQuoteSchema>;

export const ExtractedExperienceSchema = z.object({
  company: z.string(),
  title: z.string(),
  period: z.string(),
  highlights: z.array(z.string()),
});

export const ExtractedEducationSchema = z.object({
  institution: z.string(),
  degree: z.string(),
  period: z.string(),
});

export const ExtractedResumeSchema = z.object({
  isReadable: z.boolean(),
  unreadableReason: z.string().nullable(),
  candidateName: z.string().nullable(),
  headline: z.string().nullable(),
  canonicalResumeText: z.string(),
  extractedSkills: z.array(z.string()),
  experience: z.array(ExtractedExperienceSchema),
  education: z.array(ExtractedEducationSchema),
});
export type ExtractedResume = z.infer<typeof ExtractedResumeSchema>;

export const ModelSkillAssessmentSchema = z.object({
  skill: z.string().min(1),
  importance: z.enum(["required", "preferred"]),
  status: z.enum(["matched", "partial", "missing"]),
  rationale: z.string().min(1),
  jdQuotes: z.array(z.string().min(1)).min(1),
  resumeQuotes: z.array(z.string().min(1)),
});
export type ModelSkillAssessment = z.infer<typeof ModelSkillAssessmentSchema>;

export const ModelRewriteSuggestionSchema = z.object({
  section: z.string().min(1),
  targetGap: z.string().min(1),
  beforeText: z.string().min(1),
  afterText: z.string().min(1),
  rationale: z.string().min(1),
  resumeQuote: z.string().min(1),
  jdQuote: z.string().min(1),
});
export type ModelRewriteSuggestion = z.infer<typeof ModelRewriteSuggestionSchema>;

export const ModelInterviewQuestionSchema = z.object({
  question: z.string().min(1),
  targetSkill: z.string().min(1),
  difficulty: z.enum(["core", "deep"]),
  rationale: z.string().min(1),
  whatGoodLooksLike: z.string().min(1),
  jdQuote: z.string().min(1),
  resumeQuote: z.string().min(1).nullable(),
});
export type ModelInterviewQuestion = z.infer<typeof ModelInterviewQuestionSchema>;

export const RubricRatingSchema = z.object({
  rating: z.number().int().min(0).max(5),
  rationale: z.string().min(1),
});

export const ModelReasoningOutputSchema = z.object({
  jdTitle: z.string().min(1),
  verdict: z.string().min(1),
  rubric: z.object({
    requiredSkills: RubricRatingSchema,
    experienceImpact: RubricRatingSchema,
    domainArchitecture: RubricRatingSchema,
    roleAlignment: RubricRatingSchema,
  }),
  skills: z.array(ModelSkillAssessmentSchema).min(1),
  rewrites: z.array(ModelRewriteSuggestionSchema),
  interviewQuestions: z.array(ModelInterviewQuestionSchema).min(1),
});
export type ModelReasoningOutput = z.infer<typeof ModelReasoningOutputSchema>;

export const SkillAssessmentSchema = z.object({
  skill: z.string().min(1),
  importance: z.enum(["required", "preferred"]),
  status: z.enum(["matched", "partial", "missing"]),
  rationale: z.string().min(1),
  jdSpans: z.array(SourceSpanSchema).min(1),
  resumeSpans: z.array(SourceSpanSchema),
});
export type SkillAssessment = z.infer<typeof SkillAssessmentSchema>;

export const RewriteSuggestionSchema = z.object({
  id: z.string().min(1),
  section: z.string().min(1),
  targetGap: z.string().min(1),
  beforeText: z.string().min(1),
  afterText: z.string().min(1),
  rationale: z.string().min(1),
  resumeSpan: SourceSpanSchema,
  jdSpan: SourceSpanSchema,
});
export type RewriteSuggestion = z.infer<typeof RewriteSuggestionSchema>;

export const InterviewQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  targetSkill: z.string().min(1),
  difficulty: z.enum(["core", "deep"]),
  rationale: z.string().min(1),
  whatGoodLooksLike: z.string().min(1),
  jdSpan: SourceSpanSchema,
  resumeSpan: SourceSpanSchema.nullable(),
});
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;

export const RubricBreakdownItemSchema = z.object({
  dimension: z.enum([
    "requiredSkills",
    "experienceImpact",
    "domainArchitecture",
    "roleAlignment",
  ]),
  label: z.string().min(1),
  weight: z.number().min(0).max(1),
  rating: z.number().min(0).max(5),
  weightedScore: z.number().min(0).max(100),
  rationale: z.string().min(1),
});
export type RubricBreakdownItem = z.infer<typeof RubricBreakdownItemSchema>;

export const SpanAuditSchema = z.object({
  totalSpans: z.number().int().nonnegative(),
  verifiedSpans: z.number().int().nonnegative(),
  verificationRate: z.number().min(0).max(1),
});
export type SpanAudit = z.infer<typeof SpanAuditSchema>;

export const StorageBackendSchema = z.enum(["postgres", "json"]);
export type StorageBackend = z.infer<typeof StorageBackendSchema>;

export const AnalysisResultSchema = z.object({
  id: z.string().min(1),
  inputHash: z.string().min(1),
  rubricVersion: z.string().min(1),
  createdAt: z.string().min(1),
  storageBackend: StorageBackendSchema,
  fileName: z.string().min(1),
  fileMimeType: z.string().min(1),
  jdTitle: z.string().min(1),
  jdText: z.string().min(1),
  canonicalResumeText: z.string().min(1),
  candidateName: z.string().nullable(),
  fitScore: z.number().int().min(0).max(100),
  verdict: z.string().min(1),
  rubricBreakdown: z.array(RubricBreakdownItemSchema).length(4),
  skills: z.array(SkillAssessmentSchema),
  rewrites: z.array(RewriteSuggestionSchema),
  interviewQuestions: z.array(InterviewQuestionSchema),
  spanAudit: SpanAuditSchema,
  models: z.object({
    extraction: z.string(),
    reasoning: z.string(),
    embedding: z.string().nullable(),
  }),
  cached: z.boolean(),
});
export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;

export const AnalysisSummarySchema = z.object({
  id: z.string(),
  inputHash: z.string(),
  createdAt: z.string(),
  fileName: z.string(),
  candidateName: z.string().nullable(),
  jdTitle: z.string(),
  fitScore: z.number().int().min(0).max(100),
  verdict: z.string(),
  storageBackend: StorageBackendSchema,
  similarity: z.number().min(0).max(1).optional(),
});
export type AnalysisSummary = z.infer<typeof AnalysisSummarySchema>;

export const AnalysisErrorCodeSchema = z.enum([
  "INVALID_INPUT",
  "MISSING_API_KEY",
  "UNREADABLE_DOCUMENT",
  "TIMEOUT",
  "RATE_LIMIT",
  "MODEL_VALIDATION_FAILED",
  "INTERNAL_ERROR",
]);
export type AnalysisErrorCode = z.infer<typeof AnalysisErrorCodeSchema>;

export const StreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stage"),
    stage: z.enum(["validating", "extracting", "scoring", "verifying", "persisting"]),
    message: z.string(),
    progress: z.number().min(0).max(100),
  }),
  z.object({
    type: z.literal("extraction_preview"),
    candidateName: z.string().nullable(),
    skillCount: z.number().int().nonnegative(),
    charCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("delta"),
    stage: z.enum(["extracting", "scoring"]),
    text: z.string(),
  }),
  z.object({
    type: z.literal("result"),
    data: AnalysisResultSchema,
  }),
  z.object({
    type: z.literal("error"),
    code: AnalysisErrorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
  }),
]);
export type StreamEvent = z.infer<typeof StreamEventSchema>;
