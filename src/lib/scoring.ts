import { createHash } from "node:crypto";
import {
  RUBRIC_VERSION,
  type ModelReasoningOutput,
  type ModelSkillAssessment,
  type RubricBreakdownItem,
} from "./schemas";

export const RUBRIC_WEIGHTS = {
  requiredSkills: 0.45,
  experienceImpact: 0.25,
  domainArchitecture: 0.2,
  roleAlignment: 0.1,
} as const;

export const RUBRIC_LABELS = {
  requiredSkills: "Required & Preferred Skills",
  experienceImpact: "Experience & Measurable Impact",
  domainArchitecture: "Domain & System Architecture",
  roleAlignment: "Role & Seniority Alignment",
} as const;

const STATUS_POINTS: Record<ModelSkillAssessment["status"], number> = {
  matched: 1,
  partial: 0.5,
  missing: 0,
};

const IMPORTANCE_WEIGHT: Record<ModelSkillAssessment["importance"], number> = {
  required: 2,
  preferred: 1,
};

/**
 * Normalizes line endings and trailing spaces so identical JD text produces
 * identical character offsets and SHA-256 cache keys across platforms.
 */
export function normalizeJdText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

/**
 * Computes a deterministic SHA-256 hash of resume bytes, normalized JD text,
 * the active rubric version, and the generation fingerprint (model names +
 * system prompts). Including the fingerprint means a model or prompt change
 * produces a different key, so stale cached results are never replayed.
 */
export function computeInputHash(params: {
  resumeBytes: Uint8Array;
  jdText: string;
  rubricVersion?: string;
  generationFingerprint?: string;
}): string {
  const hash = createHash("sha256");
  hash.update(params.resumeBytes);
  hash.update("\n--JD--\n");
  hash.update(normalizeJdText(params.jdText), "utf8");
  hash.update("\n--RUBRIC--\n");
  hash.update(params.rubricVersion ?? RUBRIC_VERSION, "utf8");
  hash.update("\n--GENERATION--\n");
  hash.update(params.generationFingerprint ?? "default", "utf8");
  return hash.digest("hex");
}

/**
 * Computes deterministic 0..1 coverage ratio from verified skill statuses.
 * Required skills weigh 2x preferred skills; partial credit is 0.5.
 */
export function computeSkillCoverageRatio(skills: readonly ModelSkillAssessment[]): number {
  if (skills.length === 0) return 0;

  let earned = 0;
  let total = 0;
  for (const item of skills) {
    const w = IMPORTANCE_WEIGHT[item.importance];
    total += w;
    earned += w * STATUS_POINTS[item.status];
  }

  return total === 0 ? 0 : earned / total;
}

/**
 * Computes the deterministic 0–100 fit score and 4-row rubric breakdown from
 * the fixed rubric ratings and observed skill match ratio.
 */
export function computeDeterministicScore(reasoning: ModelReasoningOutput): {
  fitScore: number;
  rubricBreakdown: RubricBreakdownItem[];
} {
  const coverageRatio = computeSkillCoverageRatio(reasoning.skills);
  // Blend empirical skill coverage (65%) with the anchored rubric rating (35%)
  // so skill classifications directly constrain the top-weighted dimension.
  const blendedSkillRating =
    coverageRatio * 5 * 0.65 + reasoning.rubric.requiredSkills.rating * 0.35;

  const dimensions: Array<{
    key: keyof typeof RUBRIC_WEIGHTS;
    rating: number;
    rationale: string;
  }> = [
    {
      key: "requiredSkills",
      rating: Number(blendedSkillRating.toFixed(2)),
      rationale: reasoning.rubric.requiredSkills.rationale,
    },
    {
      key: "experienceImpact",
      rating: reasoning.rubric.experienceImpact.rating,
      rationale: reasoning.rubric.experienceImpact.rationale,
    },
    {
      key: "domainArchitecture",
      rating: reasoning.rubric.domainArchitecture.rating,
      rationale: reasoning.rubric.domainArchitecture.rationale,
    },
    {
      key: "roleAlignment",
      rating: reasoning.rubric.roleAlignment.rating,
      rationale: reasoning.rubric.roleAlignment.rationale,
    },
  ];

  let totalScore = 0;
  const rubricBreakdown: RubricBreakdownItem[] = dimensions.map((dim) => {
    const weight = RUBRIC_WEIGHTS[dim.key];
    const weightedScore = Number(((dim.rating / 5) * weight * 100).toFixed(2));
    totalScore += weightedScore;
    return {
      dimension: dim.key,
      label: RUBRIC_LABELS[dim.key],
      weight,
      rating: dim.rating,
      weightedScore,
      rationale: dim.rationale,
    };
  });

  const fitScore = Math.max(0, Math.min(100, Math.round(totalScore)));
  return { fitScore, rubricBreakdown };
}
