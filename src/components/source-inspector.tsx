"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileText, AlertTriangle, X } from "lucide-react";
import type { SourceDoc, SourceSpan } from "@/lib/schemas";

interface SourceInspectorProps {
  canonicalResumeText: string;
  jdText: string;
  activeSpan: SourceSpan | null;
  onClose?: () => void;
}

export function SourceInspector({
  canonicalResumeText,
  jdText,
  activeSpan,
  onClose,
}: SourceInspectorProps) {
  const [activeDoc, setActiveDoc] = useState<SourceDoc>(activeSpan?.doc ?? "resume");
  const [lastSpanDoc, setLastSpanDoc] = useState<SourceDoc | null>(activeSpan?.doc ?? null);
  const markRef = useRef<HTMLElement | null>(null);

  // Adjust state during render when the selected span changes document, rather
  // than in an effect (React: "you might not need an effect"). This avoids the
  // cascading re-render that react-hooks/set-state-in-effect flags.
  if (activeSpan && activeSpan.doc !== lastSpanDoc) {
    setLastSpanDoc(activeSpan.doc);
    setActiveDoc(activeSpan.doc);
  }

  useEffect(() => {
    if (activeSpan && activeSpan.verified && markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeSpan, activeDoc]);

  const sourceText = activeDoc === "resume" ? canonicalResumeText : jdText;
  const spanMatchesDoc = activeSpan !== null && activeSpan.doc === activeDoc;

  const renderHighlightedText = () => {
    if (
      !spanMatchesDoc ||
      !activeSpan.verified ||
      activeSpan.endOffset <= activeSpan.startOffset ||
      activeSpan.endOffset > sourceText.length
    ) {
      return <span>{sourceText}</span>;
    }

    const before = sourceText.slice(0, activeSpan.startOffset);
    const match = sourceText.slice(activeSpan.startOffset, activeSpan.endOffset);
    const after = sourceText.slice(activeSpan.endOffset);

    return (
      <>
        <span>{before}</span>
        <mark
          ref={markRef}
          data-testid="highlighted-span"
          className="rounded bg-amber-400/30 px-1 py-0.5 text-amber-200 ring-1 ring-amber-400/60"
        >
          {match}
        </mark>
        <span>{after}</span>
      </>
    );
  };

  return (
    <section
      data-testid="source-inspector"
      aria-label="Auditable Source Span Inspector"
      className="rounded-xl border border-slate-800 bg-slate-900/80 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-semibold text-white">
            Source Span Inspector
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveDoc("resume")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                activeDoc === "resume"
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Canonical Resume ({canonicalResumeText.length} chars)
            </button>
            <button
              type="button"
              onClick={() => setActiveDoc("jd")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                activeDoc === "jd"
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Job Description ({jdText.length} chars)
            </button>
          </div>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {activeSpan ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            {activeSpan.verified ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            )}
            <span className="font-medium text-slate-200">
              {activeSpan.verified
                ? `Verified ${activeSpan.doc.toUpperCase()} offset [${activeSpan.startOffset}..${activeSpan.endOffset}]`
                : `Unverified quote in ${activeSpan.doc.toUpperCase()}`}
            </span>
          </div>
          <span className="truncate font-mono text-slate-400 max-w-md">
            &ldquo;{activeSpan.quote}&rdquo;
          </span>
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-400">
          Click any evidence quote badge below to jump to its exact character offset.
        </p>
      )}

      <pre className="mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300">
        {renderHighlightedText()}
      </pre>
    </section>
  );
}
