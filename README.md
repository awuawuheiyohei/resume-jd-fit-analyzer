# Resume–JD Fit Analyzer

An auditable, deterministic Resume–Job Description evaluation workspace built with **Next.js (App Router)**, **TypeScript (strict mode)**, **Tailwind CSS**, **`@google/genai`**, **Zod**, and **PostgreSQL + `pgvector`** (with automatic local JSON persistence fallback).

## What It Produces

Upload a resume (**PDF, PNG, JPEG, or WEBP**) and paste a job description to stream:

1. **0–100 Deterministic Fit Score & Verdict** — computed from a fixed 4-dimension rubric (`45%` Required/Preferred Skills, `25%` Experience & Impact, `20%` Domain & Architecture, `10%` Role & Seniority Alignment) at `temperature: 0`, `seed: 42`, plus SHA-256 input-hash caching.
2. **Skill Breakdown (`matched` / `partial` / `missing`)** — every classification cites quoted evidence from both documents with server-verified `[startOffset..endOffset]` character spans.
3. **Actionable Resume Rewrites** — concrete `Before` vs. `After` bullet rewrites tied to specific gaps and source spans.
4. **Gap-Targeted Interview Questions** — core and deep technical questions targeting identified missing or partial skills, including what strong answers cover.
5. **Saved History & Semantic Search** — persisted in PostgreSQL (`pgvector` cosine distance `<=>`) or automatically in `data/analyses.json` (in-memory cosine similarity over stored 768-dim `gemini-embedding-001` vectors).

---

## Architecture

```mermaid
flowchart TD
    UI["Browser Client (React + Tailwind)<br/>Upload PDF/Image + Paste JD"] -->|"POST /api/analyze (multipart/form-data)"| API["Next.js Route Handler<br/>(Server-only GEMINI_API_KEY)"]
    API -->|"Validate File/JD + SHA-256 Hash"| CACHE{"Cache Hit in<br/>Repository?"}
    CACHE -->|"Yes"| STREAM["NDJSON ReadableStream"]
    CACHE -->|"No"| FLASH["Stage 1: gemini-3.8-flash<br/>Multimodal PDF/Image Input (temp=0)<br/>-> canonicalResumeText + Readability Check"]
    FLASH -->|"Unreadable"| ERR["Typed Retry/Error Event"]
    FLASH -->|"Readable"| PRO["Stage 2: gemini-3.1-pro-preview<br/>Streaming Rubric Reasoning (temp=0, seed=42)"]
    PRO -->|"Zod Validation"| VERIFY["Deterministic Scorer &<br/>Character-Offset Span Resolver"]
    VERIFY --> EMBED["gemini-embedding-001 (768 dims)"]
    EMBED --> REPO{"DATABASE_URL<br/>Configured?"}
    REPO -->|"Yes"| PG["PostgreSQL + pgvector"]
    REPO -->|"No"| JSON["Atomic Local JSON Store<br/>(data/analyses.json)"]
    PG --> STREAM
    JSON --> STREAM
    STREAM -->|"Stage / Preview / Delta / Result"| UI
```

---

## Setup & Running Locally

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env.local
```

Set `GEMINI_API_KEY` in `.env.local`:

```env
GEMINI_API_KEY=your-real-gemini-api-key
```

> **Storage Zero-Config Mode**: Leave `DATABASE_URL` unset to automatically persist evaluations and 768-dim embeddings to `data/analyses.json`.

### 3. Optional: Enable PostgreSQL + `pgvector`

Run PostgreSQL with `pgvector` (for example via Docker):

```bash
docker run -d --name resume-fit-pg \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=resume_fit \
  -p 5432:5432 \
  pgvector/pgvector:pg17
```

Then add `DATABASE_URL` to `.env.local`:

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/resume_fit
```

The repository bootstraps `CREATE EXTENSION IF NOT EXISTS vector;` and the `analyses` table automatically on first connection.

### 4. Run development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Verification Commands

```bash
# Unit tests (Vitest: schemas, deterministic scoring, span resolver, pipeline, storage)
npm test

# Strict TypeScript check & ESLint (no-explicit-any enforced)
npm run typecheck
npm run lint

# Production build
npm run build

# Playwright end-to-end happy path (uses deterministic server fixture when E2E_MOCK_GEMINI=1)
npm run test:e2e

# Live Gemini API chains (real key required; bypasses the mock client)
# Verifies: Flash JSON-schema extraction -> Pro streamed JSON reasoning -> embedding
npm run verify:live
```

`verify:live` reads the key from `.env.local` (never prints it) and exercises the
same SDK call shapes as `src/lib/gemini.ts`: `interactions.create` with a JSON
`response_format` schema (Flash), `stream: true` with `step.delta` events (Pro),
and `models.embedContent` with `outputDimensionality` (embedding). It exits 0
only when all three succeed, which surfaces model-name or schema incompatibilities
that type checking and mock tests cannot catch.

---

## Trade-Offs

- **Canonical text extraction before offset grounding**: PDFs and images do not share uniform byte/character coordinates across viewers. Extracting a faithful `canonicalResumeText` via `gemini-3.8-flash` first allows deterministic `[startOffset..endOffset]` character indexing and click-to-highlight auditing, at the cost of inspecting extracted plain text rather than rendering PDF bounding-box overlays.
- **Server-side span resolution instead of model-counted indices**: LLMs are unreliable at counting raw character indices. Asking `gemini-3.1-pro-preview` for verbatim quotes and computing `[startOffset..endOffset]` deterministically in TypeScript (`resolveSourceSpan`) guarantees every verified offset actually slices to the quoted text.
- **Best-effort embeddings**: Embedding failures (e.g., transient quota issues) fall back gracefully to `null` rather than failing the user's primary resume analysis, falling back to keyword search when vectors are unavailable.
- **Single-tenant scope**: Auth, billing, and rate-limiting per user were deliberately excluded in this pass to keep the core pipeline and verification suite tight and reliable.

---

## What I'd Build Next

1. **PDF Bounding-Box / Page Coordinate Highlighting**: Map `canonicalResumeText` spans back to PDF page coordinates (or Gemini spatial annotations) so users can inspect highlights directly on the rendered PDF page.
2. **Batch Candidate Triage & Calibration Set**: Upload multiple resumes against one JD, compare candidates side-by-side, and run a golden calibration benchmark suite to measure score drift across prompt/model updates.
3. **Exportable Interview Packets & ATS Markdown/PDF Diffs**: Export approved `After` rewrites cleanly and generate structured interviewer scorecards from the gap-targeted questions.
4. **Background Job Queue & Rate Limiting**: Move long multi-page evaluations behind a resumable queue with per-IP/user rate limits and OpenTelemetry tracing.

---

## Interview Talking Points

Five key technical decisions and the trade-offs behind each:

1. **Two-Tier Model Split (`gemini-3.8-flash` Extraction + `gemini-3.1-pro-preview` Reasoning)**
   - **Decision**: Pass raw PDF/image bytes inline to `gemini-3.8-flash` (zero external OCR binary like Tesseract/pdfjs), then pass the extracted `canonicalResumeText` + JD to `gemini-3.1-pro-preview`.
   - **Trade-off**: Eliminates brittle native OCR/PDF-font dependencies and cuts latency/cost on multimodal parsing by keeping Flash on extraction and reserving Pro's reasoning budget for rubric evaluation. The trade-off is two sequential model round-trips (~2–4s extra handshake overhead vs. a single massive prompt), which also improves fault isolation when a PDF is corrupted or unreadable.

2. **Deterministic Scoring via Fixed Rubric Math + SHA-256 Input Caching**
   - **Decision**: Compute the final `0–100` `fitScore` deterministically in TypeScript (`computeDeterministicScore`) from fixed weights (`45/25/20/10`) and observed skill coverage (`required` weighted 2x `preferred`, `partial` = 0.5), combined with `temperature: 0`, `seed: 42`, and SHA-256 input-hash caching.
   - **Trade-off**: Prevents arbitrary LLM score drift ("78 on run 1, 84 on run 2") and makes every point mathematically explainable to a hiring manager. The trade-off is less nuanced holistic weighting for edge-case non-traditional backgrounds, which would require adjusting the explicit rubric weights rather than prompt tuning.

3. **Server-Side Character-Offset Span Verification (`resolveSourceSpan`)**
   - **Decision**: Never trust LLM-generated character indices. Require verbatim quotes from the model and resolve/verify `[startOffset..endOffset]` in TypeScript (exact → case-insensitive → whitespace-collapsed index mapping), marking ungrounded claims `verified: false`.
   - **Trade-off**: Adds ~1ms of deterministic string indexing and guarantees zero fabricated offsets (`sourceText.slice(start, end)` always matches). The trade-off is that legitimate paraphrased summaries aren't marked verified unless quoted verbatim, which intentionally surfaces model hallucinations via `spanAudit.verificationRate`.

4. **Strict Zod Boundaries + Zero `any` Across SDK & API Layers**
   - **Decision**: Enforce `@typescript-eslint/no-explicit-any: "error"` and `noUncheckedIndexedAccess: true`, validating every Gemini JSON response, NDJSON stream chunk, and repository record through Zod schemas (`unknown` → `.parse()`).
   - **Trade-off**: Slightly more schema boilerplate (mirroring Zod schemas into JSON Schema for Gemini `response_format`), in exchange for catching model format drift or partial JSON corruption at the boundary before it corrupts persistence or UI state.

5. **Repository Abstraction with PostgreSQL + `pgvector` and Atomic JSON Fallback**
   - **Decision**: Put both `PostgresAnalysisRepository` (using `vector(768)` and `<=>` cosine distance) and `JsonAnalysisRepository` (atomic temp-file + `rename` with write-queue serialization and JS cosine similarity) behind one `AnalysisRepository` interface.
   - **Trade-off**: Zero-friction local setup and unit testing without requiring Docker/Postgres up front, while preserving true `pgvector` production scalability when `DATABASE_URL` is provided. The trade-off is that the JSON fallback holds up to 200 recent records in a single file and does O(N) vector scan in memory rather than HNSW indexing.
