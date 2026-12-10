"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  AlertTriangle,
  FileUp,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
} from "lucide-react";
import {
  ALLOWED_RESUME_MIME_TYPES,
  AnalysisResultSchema,
  AnalysisSummarySchema,
  MAX_RESUME_BYTES,
  MIN_JD_LENGTH,
  StorageBackendSchema,
  StreamEventSchema,
  type AnalysisResult,
  type AnalysisSummary,
  type StorageBackend,
} from "@/lib/schemas";
import { HistoryDrawer } from "./history-drawer";
import { ResultsDashboard } from "./results-dashboard";

const HistoryListResponseSchema = z.object({
  backend: StorageBackendSchema,
  items: z.array(AnalysisSummarySchema),
});

const HistoryItemResponseSchema = z.object({
  item: AnalysisResultSchema,
});

const SAMPLE_JD = `Senior Full-Stack Engineer — AI Platform
We are hiring a Senior Full-Stack Engineer to design production web applications and LLM evaluation pipelines.

Required Qualifications:
- 4+ years building TypeScript, React, and Next.js (App Router) applications
- Strong PostgreSQL schema design, indexing, and query optimization experience
- Experience implementing pgvector semantic search and Zod boundary validation
- Proven track record streaming LLM responses via server route handlers

Preferred Qualifications:
- Distributed tracing with OpenTelemetry and Playwright end-to-end test suites`;

interface ErrorState {
  code: string;
  message: string;
  retryable: boolean;
}

export function AnalyzerWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [jdText, setJdText] = useState("");
  const [bypassCache, setBypassCache] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [stageMessage, setStageMessage] = useState<string>("");
  const [progress, setProgress] = useState<number>(0);
  const [streamPreview, setStreamPreview] = useState<string>("");
  const [extractionNote, setExtractionNote] = useState<string>("");
  const [errorState, setErrorState] = useState<ErrorState | null>(null);

  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [historyItems, setHistoryItems] = useState<AnalysisSummary[]>([]);
  const [storageBackend, setStorageBackend] = useState<StorageBackend>("json");
  const [historyLoading, setHistoryLoading] = useState(true);

  const abortRef = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async (query = "", resetLoading = true) => {
    if (resetLoading) setHistoryLoading(true);
    try {
      const qs = query.trim()
        ? `?q=${encodeURIComponent(query.trim())}&limit=20`
        : "?limit=20";
      const res = await fetch(`/api/history${qs}`);
      if (!res.ok) return;
      const raw: unknown = await res.json();
      const parsed = HistoryListResponseSchema.safeParse(raw);
      if (parsed.success) {
        setStorageBackend(parsed.data.backend);
        setHistoryItems(parsed.data.items);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    // Legitimate external-system sync (mount-time fetch); state updates happen
    // only inside the async callback after await, never synchronously in the
    // effect body. The lint rule cannot see through the useCallback wrapper.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    void loadHistory("", false);
  }, [loadHistory]);

  const handleFilePick = (picked: File | null) => {
    setErrorState(null);
    if (!picked) {
      setFile(null);
      return;
    }
    if (!(ALLOWED_RESUME_MIME_TYPES as readonly string[]).includes(picked.type)) {
      setErrorState({
        code: "INVALID_INPUT",
        message: `Unsupported file type "${picked.type || "unknown"}". Please upload a PDF, PNG, JPEG, or WEBP resume.`,
        retryable: false,
      });
      return;
    }
    if (picked.size > MAX_RESUME_BYTES) {
      setErrorState({
        code: "INVALID_INPUT",
        message: "Resume exceeds the 10 MB size limit.",
        retryable: false,
      });
      return;
    }
    setFile(picked);
  };

  const runAnalysis = async () => {
    if (!file) {
      setErrorState({
        code: "INVALID_INPUT",
        message: "Please select a PDF or image resume before analyzing.",
        retryable: false,
      });
      return;
    }
    if (jdText.trim().length < MIN_JD_LENGTH) {
      setErrorState({
        code: "INVALID_INPUT",
        message: `Please paste a job description (at least ${MIN_JD_LENGTH} characters).`,
        retryable: false,
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsAnalyzing(true);
    setErrorState(null);
    setStageMessage("Connecting to analysis pipeline...");
    setProgress(5);
    setStreamPreview("");
    setExtractionNote("");

    try {
      const formData = new FormData();
      formData.append("resume", file);
      formData.append("jdText", jdText);
      formData.append("bypassCache", String(bypassCache));

      const response = await fetch("/api/analyze", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errPayload: unknown = await response.json().catch(() => null);
        const parsedErr = StreamEventSchema.safeParse(errPayload);
        if (parsedErr.success && parsedErr.data.type === "error") {
          setErrorState({
            code: parsedErr.data.code,
            message: parsedErr.data.message,
            retryable: parsedErr.data.retryable,
          });
        } else {
          setErrorState({
            code: "INTERNAL_ERROR",
            message: `Server returned status ${response.status}. Please retry.`,
            retryable: true,
          });
        }
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let receivedTerminal = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let jsonLine: unknown;
          try {
            jsonLine = JSON.parse(trimmed);
          } catch {
            continue;
          }
          const parsedEvent = StreamEventSchema.safeParse(jsonLine);
          if (!parsedEvent.success) continue;

          const ev = parsedEvent.data;
          if (ev.type === "stage") {
            setStageMessage(ev.message);
            setProgress(ev.progress);
          } else if (ev.type === "extraction_preview") {
            setExtractionNote(
              `Extracted ${ev.charCount} chars (${ev.skillCount} skills)${
                ev.candidateName ? ` for ${ev.candidateName}` : ""
              }`,
            );
          } else if (ev.type === "delta") {
            setStreamPreview((prev) => (prev + ev.text).slice(-280));
          } else if (ev.type === "result") {
            receivedTerminal = true;
            setResult(ev.data);
            setProgress(100);
            setStageMessage("Evaluation complete.");
            void loadHistory();
          } else if (ev.type === "error") {
            receivedTerminal = true;
            setErrorState({
              code: ev.code,
              message: ev.message,
              retryable: ev.retryable,
            });
          }
        }
      }

      if (!receivedTerminal && !controller.signal.aborted) {
        setErrorState({
          code: "TIMEOUT",
          message: "Analysis stream closed unexpectedly before completion.",
          retryable: true,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorState({
          code: "TIMEOUT",
          message: "Analysis request was cancelled.",
          retryable: true,
        });
      } else {
        setErrorState({
          code: "TIMEOUT",
          message: "Network failure or timeout while streaming analysis. Please retry.",
          retryable: true,
        });
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSelectHistory = async (id: string) => {
    setErrorState(null);
    const res = await fetch(`/api/history/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const raw: unknown = await res.json();
    const parsed = HistoryItemResponseSchema.safeParse(raw);
    if (parsed.success) {
      setResult(parsed.data.item);
    }
  };

  const handleDeleteHistory = async (id: string) => {
    const res = await fetch(`/api/history/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      if (result?.id === id) {
        setResult(null);
      }
      void loadHistory();
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-6">
        {/* Upload + JD Form */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-base font-semibold text-white">
            1. Resume &amp; Job Description
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Multimodal PDF/image extraction with deterministic rubric scoring.
          </p>

          <div className="mt-4 space-y-4">
            <label
              htmlFor="resume-upload"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files[0] ?? null;
                handleFilePick(dropped);
              }}
              className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/70 px-4 py-5 text-center transition hover:border-sky-500/60"
            >
              <FileUp className="h-6 w-6 text-sky-400" />
              <span className="mt-2 text-xs font-medium text-slate-200">
                {file ? file.name : "Drop PDF / PNG / JPEG / WEBP or click to browse"}
              </span>
              <span className="mt-1 text-[11px] text-slate-500">
                {file
                  ? `${(file.size / 1024).toFixed(1)} KB • ${file.type}`
                  : "Max 10 MB • Sent directly to Gemini Flash"}
              </span>
              <input
                id="resume-upload"
                data-testid="resume-input"
                type="file"
                accept=".pdf,image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
              />
            </label>

            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="jd-textarea"
                  className="text-xs font-medium text-slate-300"
                >
                  Job Description
                </label>
                <button
                  type="button"
                  onClick={() => setJdText(SAMPLE_JD)}
                  className="text-[11px] font-medium text-sky-400 hover:text-sky-300"
                >
                  Load sample JD
                </button>
              </div>
              <textarea
                id="jd-textarea"
                data-testid="jd-input"
                rows={7}
                value={jdText}
                onChange={(e) => setJdText(e.target.value)}
                placeholder="Paste the full job description here..."
                className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>{jdText.trim().length} chars</span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-400">
                  <input
                    type="checkbox"
                    checked={bypassCache}
                    onChange={(e) => setBypassCache(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950"
                  />
                  Bypass hash cache
                </label>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                data-testid="analyze-submit"
                disabled={isAnalyzing}
                onClick={() => void runAnalysis()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Analyzing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Analyze Fit
                  </>
                )}
              </button>
              {isAnalyzing ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  aria-label="Cancel analysis"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800 px-3 text-slate-200 hover:bg-slate-700"
                >
                  <Square className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <HistoryDrawer
          items={historyItems}
          backend={storageBackend}
          activeId={result?.id ?? null}
          loading={historyLoading}
          onSelect={(id) => void handleSelectHistory(id)}
          onDelete={(id) => void handleDeleteHistory(id)}
          onSearch={(q) => void loadHistory(q)}
        />
      </div>

      {/* Main Output Area */}
      <div className="space-y-4">
        {isAnalyzing ? (
          <section
            data-testid="streaming-status"
            className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-sky-300">{stageMessage}</span>
              <span className="font-mono text-slate-400">{progress}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-sky-400 transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            {extractionNote ? (
              <p className="mt-2.5 text-xs text-emerald-300">{extractionNote}</p>
            ) : null}
            {streamPreview ? (
              <pre className="mt-3 max-h-24 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-400">
                {streamPreview}
              </pre>
            ) : null}
          </section>
        ) : null}

        {errorState ? (
          <section
            role="alert"
            data-testid="error-banner"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <div className="text-xs font-mono uppercase tracking-wider text-rose-300">
                    {errorState.code}
                  </div>
                  <p className="mt-1 text-sm text-rose-100">{errorState.message}</p>
                </div>
              </div>
              {errorState.retryable ? (
                <button
                  type="button"
                  data-testid="retry-button"
                  onClick={() => void runAnalysis()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {result ? (
          <ResultsDashboard result={result} />
        ) : (
          <section className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
            <Sparkles className="h-8 w-8 text-sky-400/80" />
            <h3 className="mt-3 text-base font-semibold text-white">
              Ready to Audit Resume–JD Alignment
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              Upload a resume PDF or image and paste a job description to stream a
              deterministic 0–100 rubric score, verified character-offset evidence
              spans, before/after rewrites, and gap-targeted interview questions.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
