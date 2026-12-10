"use client";

import { useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  HelpCircle,
  Layers,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  XCircle,
} from "lucide-react";
import type {
  AnalysisResult,
  SkillAssessment,
  SourceSpan,
} from "@/lib/schemas";
import { SourceInspector } from "./source-inspector";

interface ResultsDashboardProps {
  result: AnalysisResult;
}

type SkillFilter = "all" | "matched" | "partial" | "missing";

function SpanChip({
  span,
  labelPrefix,
  onSelect,
}: {
  span: SourceSpan;
  labelPrefix: string;
  onSelect: (span: SourceSpan) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(span)}
      title={
        span.verified
          ? `Inspect ${span.doc} [${span.startOffset}..${span.endOffset}]`
          : "Quote could not be verified verbatim"
      }
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-xs transition ${
        span.verified
          ? "border-slate-700 bg-slate-950 text-slate-200 hover:border-sky-500/60 hover:text-sky-200"
          : "border-amber-500/40 bg-amber-500/10 text-amber-200"
      }`}
    >
      <span className="font-mono text-[10px] uppercase tracking-wider text-sky-400">
        {labelPrefix}{" "}
        {span.verified ? `[${span.startOffset}..${span.endOffset}]` : "[unverified]"}
      </span>
      <span className="max-w-[260px] truncate">&ldquo;{span.quote}&rdquo;</span>
    </button>
  );
}

function ScoreGauge({ score }: { score: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;
  const tone =
    score >= 80
      ? { stroke: "stroke-emerald-400", text: "text-emerald-300", label: "Strong Fit" }
      : score >= 60
        ? { stroke: "stroke-amber-400", text: "text-amber-300", label: "Moderate Fit" }
        : { stroke: "stroke-rose-400", text: "text-rose-300", label: "Significant Gaps" };

  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950/70 px-6 py-4">
      <div className="relative h-28 w-28">
        <svg className="h-28 w-28 -rotate-90" viewBox="0 0 100 100">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            strokeWidth="8"
            className="stroke-slate-800"
          />
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className={`${tone.stroke} transition-all duration-500`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span data-testid="fit-score" className={`text-3xl font-bold ${tone.text}`}>
            {score}
          </span>
          <span className="text-[11px] uppercase tracking-wider text-slate-400">
            / 100
          </span>
        </div>
      </div>
      <span className={`mt-1 text-xs font-medium ${tone.text}`}>{tone.label}</span>
    </div>
  );
}

const STATUS_STYLE: Record<
  SkillAssessment["status"],
  { badge: string; icon: typeof CheckCircle2; label: string }
> = {
  matched: {
    badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    icon: CheckCircle2,
    label: "Matched",
  },
  partial: {
    badge: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    icon: AlertCircle,
    label: "Partial",
  },
  missing: {
    badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    icon: XCircle,
    label: "Missing",
  },
};

export function ResultsDashboard({ result }: ResultsDashboardProps) {
  const [skillFilter, setSkillFilter] = useState<SkillFilter>("all");
  const [selectedSpan, setSelectedSpan] = useState<SourceSpan | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const counts = {
    all: result.skills.length,
    matched: result.skills.filter((s) => s.status === "matched").length,
    partial: result.skills.filter((s) => s.status === "partial").length,
    missing: result.skills.filter((s) => s.status === "missing").length,
  };

  const visibleSkills =
    skillFilter === "all"
      ? result.skills
      : result.skills.filter((s) => s.status === skillFilter);

  const handleCopyAfter = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  return (
    <div className="space-y-6" data-testid="results-dashboard">
      {/* 1. Score & Rubric Header */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-col gap-6 md:flex-row md:items-center">
          <ScoreGauge score={result.fitScore} />

          <div className="flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 font-medium text-sky-300">
                {result.jdTitle}
              </span>
              {result.candidateName ? (
                <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-slate-200">
                  {result.candidateName}
                </span>
              ) : null}
              <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-slate-400">
                rubric {result.rubricVersion}
              </span>
              <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-slate-400">
                sha256:{result.inputHash.slice(0, 10)}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                {result.spanAudit.verifiedSpans}/{result.spanAudit.totalSpans} spans verified
              </span>
              {result.cached ? (
                <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-violet-300">
                  Deterministic Cache Hit
                </span>
              ) : null}
            </div>

            <p data-testid="verdict-text" className="text-base font-medium leading-relaxed text-white">
              {result.verdict}
            </p>

            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              {result.rubricBreakdown.map((item) => {
                const maxWeightPts = Math.round(item.weight * 100);
                const pct = Math.min(100, Math.round((item.rating / 5) * 100));
                return (
                  <div
                    key={item.dimension}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">{item.label}</span>
                      <span className="font-mono text-slate-400">
                        {item.weightedScore.toFixed(1)} / {maxWeightPts} pts
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-400"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-400">{item.rationale}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Skill Breakdown */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-sky-400" />
            <h2 className="text-lg font-semibold text-white">Skill Breakdown</h2>
          </div>

          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
            {(["all", "matched", "partial", "missing"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setSkillFilter(tab)}
                className={`rounded-md px-3 py-1.5 font-medium capitalize transition ${
                  skillFilter === tab
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {tab} ({counts[tab]})
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {visibleSkills.map((item) => {
            const style = STATUS_STYLE[item.status];
            const Icon = style.icon;
            return (
              <article
                key={item.skill}
                data-testid="skill-card"
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{item.skill}</h3>
                    <span className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
                      {item.importance}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.badge}`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {style.label}
                  </span>
                </div>

                <p className="mt-2 text-sm text-slate-300">{item.rationale}</p>

                <div className="mt-3 flex flex-wrap gap-2">
                  {item.jdSpans.map((span, idx) => (
                    <SpanChip
                      key={`jd-${item.skill}-${idx}`}
                      span={span}
                      labelPrefix="JD"
                      onSelect={setSelectedSpan}
                    />
                  ))}
                  {item.resumeSpans.map((span, idx) => (
                    <SpanChip
                      key={`res-${item.skill}-${idx}`}
                      span={span}
                      labelPrefix="RESUME"
                      onSelect={setSelectedSpan}
                    />
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* 3. Actionable Resume Rewrites */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-semibold text-white">
            Actionable Resume Rewrites
          </h2>
        </div>

        {result.rewrites.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            No rewrites needed for this resume.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {result.rewrites.map((rw) => (
              <article
                key={rw.id}
                data-testid="rewrite-card"
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-sky-300">{rw.section}</span>
                    <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-300">
                      Gap: {rw.targetGap}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyAfter(rw.id, rw.afterText)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-slate-500"
                  >
                    {copiedId === rw.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy After
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                      Before
                    </div>
                    <p className="mt-1 text-sm text-slate-200">{rw.beforeText}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                      After
                    </div>
                    <p className="mt-1 text-sm text-slate-100">{rw.afterText}</p>
                  </div>
                </div>

                <p className="mt-2.5 text-xs text-slate-400">{rw.rationale}</p>

                <div className="mt-3 flex flex-wrap gap-2">
                  <SpanChip
                    span={rw.resumeSpan}
                    labelPrefix="RESUME"
                    onSelect={setSelectedSpan}
                  />
                  <SpanChip
                    span={rw.jdSpan}
                    labelPrefix="JD"
                    onSelect={setSelectedSpan}
                  />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 4. Targeted Interview Questions */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-5 w-5 text-violet-400" />
          <h2 className="text-lg font-semibold text-white">
            Likely Interview Questions (Gap-Targeted)
          </h2>
        </div>

        <div className="mt-4 space-y-3">
          {result.interviewQuestions.map((iq) => (
            <article
              key={iq.id}
              data-testid="question-card"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 font-medium text-violet-300">
                  {iq.targetSkill}
                </span>
                <span className="rounded border border-slate-700 px-1.5 py-0.5 uppercase tracking-wider text-slate-400">
                  {iq.difficulty}
                </span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">{iq.question}</h3>
              <p className="mt-1.5 text-xs text-slate-400">{iq.rationale}</p>
              <div className="mt-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 text-xs text-slate-300">
                <span className="font-semibold text-slate-200">
                  What strong answers cover:{" "}
                </span>
                {iq.whatGoodLooksLike}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <SpanChip
                  span={iq.jdSpan}
                  labelPrefix="JD"
                  onSelect={setSelectedSpan}
                />
                {iq.resumeSpan ? (
                  <SpanChip
                    span={iq.resumeSpan}
                    labelPrefix="RESUME"
                    onSelect={setSelectedSpan}
                  />
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 5. Auditable Source Inspector */}
      <SourceInspector
        canonicalResumeText={result.canonicalResumeText}
        jdText={result.jdText}
        activeSpan={selectedSpan}
      />
    </div>
  );
}
