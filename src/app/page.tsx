import { AnalyzerWorkspace } from "@/components/analyzer-workspace";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-8 flex flex-col gap-2 border-b border-slate-800/80 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
            Multimodal Gemini Pipeline • Auditable Spans
          </span>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Resume–JD Fit Analyzer
          </h1>
        </div>
        <p className="max-w-md text-xs leading-relaxed text-slate-400">
          Direct PDF/image parsing via Flash, deterministic Pro rubric scoring,
          verified character-offset citations, and semantic pgvector history.
        </p>
      </header>

      <AnalyzerWorkspace />
    </main>
  );
}
