"use client";

import { useState } from "react";
import { Database, HardDrive, History, Search, Trash2 } from "lucide-react";
import type { AnalysisSummary, StorageBackend } from "@/lib/schemas";

interface HistoryDrawerProps {
  items: AnalysisSummary[];
  backend: StorageBackend;
  activeId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onSearch: (query: string) => void;
}

export function HistoryDrawer({
  items,
  backend,
  activeId,
  loading,
  onSelect,
  onDelete,
  onSearch,
}: HistoryDrawerProps) {
  const [query, setQuery] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch(query);
  };

  return (
    <aside className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-white">Saved History</h2>
        </div>
        <span
          data-testid="storage-backend-badge"
          className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300"
        >
          {backend === "postgres" ? (
            <>
              <Database className="h-3 w-3 text-emerald-400" />
              Postgres + pgvector
            </>
          ) : (
            <>
              <HardDrive className="h-3 w-3 text-amber-400" />
              Local JSON
            </>
          )}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mt-3 flex gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              if (next.trim() === "") {
                onSearch("");
              }
            }}
            placeholder="Semantic / keyword search..."
            aria-label="Search saved analyses"
            className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          Find
        </button>
      </form>

      <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
        {loading ? (
          <p className="py-4 text-center text-xs text-slate-400">Loading history...</p>
        ) : items.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            No saved evaluations yet.
          </p>
        ) : (
          items.map((item) => {
            const isActive = item.id === activeId;
            return (
              <div
                key={item.id}
                data-testid="history-item"
                className={`group flex items-start justify-between gap-2 rounded-xl border p-3 transition ${
                  isActive
                    ? "border-sky-500/60 bg-sky-500/10"
                    : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs font-bold text-sky-300">
                      {item.fitScore}
                    </span>
                    <span className="truncate text-xs font-semibold text-white">
                      {item.jdTitle}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="truncate max-w-[140px]">
                      {item.candidateName ?? item.fileName}
                    </span>
                    {item.similarity !== undefined ? (
                      <span className="text-emerald-400">
                        sim {Math.round(item.similarity * 100)}%
                      </span>
                    ) : null}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  aria-label={`Delete ${item.jdTitle}`}
                  className="rounded p-1 text-slate-500 opacity-70 hover:bg-slate-800 hover:text-rose-400 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
