# Implementation Plan — Resume–JD Fit Analyzer

## 1. Architecture Overview

The application is a Next.js App Router (TypeScript strict mode, Tailwind CSS) service that evaluates a resume (PDF or image) against a pasted Job Description using a two-tier `@google/genai` pipeline, deterministic rubric scoring, auditable character-offset spans, streaming progress updates, and dual-mode persistence (PostgreSQL + `pgvector` with automatic local JSON fallback).

```
Browser (React Client)
  │  POST /api/analyze (multipart/form-data: resume file + jdText)
  │  ◄── NDJSON / SSE stream (stage updates, partial results, final payload, typed errors)
  ▼
Next.js Route Handlers (Server-Only, GEMINI_API_KEY isolated)
  ├── 1. Input Validation & Deterministic Cache Key (Zod + SHA-256)
  ├── 2. Stage 1 — Multimodal Extraction (gemini-3.8-flash, temperature: 0)
  │      Inline PDF/image bytes → structured resume sections + canonicalResumeText
  ├── 3. Stage 2 — Rubric Scoring & Reasoning (gemini-3.1-pro-preview, temperature: 0)
  │      canonicalResumeText + normalizedJD → skill evidence, rubric ratings, rewrites, questions
  ├── 4. Deterministic Scorer & Source Span Verifier
  │      - Computes 0–100 score from fixed rubric weights + verified skill statuses
  │      - Resolves & validates exact [startOffset, endOffset] against canonicalResumeText / jdText
  └── 5. Persistence Repository (Postgres + pgvector OR local JSON store)
         + gemini-embedding-001 (768-dim vector for semantic history search)
```

---

## 2. Milestones

### Milestone 1: Project Scaffolding, Strict Tooling & Domain Schemas
- **Deliverables**:
  - Initialize Next.js (App Router, TypeScript, Tailwind CSS v4, ESLint) inside `57-antigravity-test/`.
  - Configure `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`) and ESLint (`@typescript-eslint/no-explicit-any: "error"`).
  - Configure Vitest (`vitest.config.ts`) and Playwright (`playwright.config.ts`).
  - Create `.env.example` documenting `GEMINI_API_KEY`, optional `DATABASE_URL`, and optional model/timeout overrides.
  - Define strict Zod schemas and inferred TypeScript types in `src/lib/schemas.ts`:
    - `SourceSpanSchema` (`doc`: `'resume' | 'jd'`, `quote`, `startOffset`, `endOffset`, `verified`)
    - `ExtractedResumeSchema` (canonical text, candidate metadata, skills, experience blocks, education, readability status/reason)
    - `SkillAssessmentSchema` (`skill`, `importance`: `'required' | 'preferred'`, `status`: `'matched' | 'partial' | 'missing'`, `rationale`, `jdSpans`, `resumeSpans`)
    - `RewriteSuggestionSchema` (`section`, `beforeText`, `afterText`, `rationale`, `targetGap`, `resumeSpan`, `jdSpan`)
    - `InterviewQuestionSchema` (`question`, `targetSkill`, `difficulty`: `'core' | 'deep'`, `whatGoodLooksLike`, `jdSpan`)
    - `RubricBreakdownSchema` (4 fixed dimensions with 0–5 anchored ratings + weights)
    - `AnalysisResultSchema` & streaming event schemas (`StreamEventSchema`)
  - Implement deterministic scoring (`src/lib/scoring.ts`) and character-offset span resolution/verification (`src/lib/spans.ts`).
- **Verification**:
  - Unit tests for Zod validation, deterministic rubric math, and exact/whitespace-normalized span offset resolution (`npm test`).
  - `npm run build` passes cleanly.

### Milestone 2: Server-Side Gemini Two-Tier Pipeline & Streaming API
- **Deliverables**:
  - `src/lib/gemini.ts`: Server-only `@google/genai` (`>= 2.3.0`) wrapper:
    - Uses `ai.interactions.create` with `temperature: 0` and `response_format` JSON schema derived from Zod.
    - **Extraction (`gemini-3.8-flash`)**: Sends resume PDF/image directly as inline base64 (`type: "document"` for `application/pdf`, `type: "image"` for `image/png | image/jpeg | image/webp`) with zero separate OCR step. Detects blank/corrupted/unreadable PDFs explicitly and returns structured error codes.
    - **Reasoning & Scoring (`gemini-3.1-pro-preview`)**: Evaluates `canonicalResumeText` vs. normalized `jdText` under a fixed 4-dimension rubric (`requiredSkills` 45%, `experienceImpact` 25%, `domainArchitecture` 20%, `roleAlignment` 10%) plus skill matches, before/after rewrites, and gap-targeted interview questions. Streams progress / thinking milestones and validates final JSON with Zod.
    - **Embeddings (`gemini-embedding-001`, 768 dims)**: Generates vector embedding for `jdText` + summary via `ai.models.embedContent` for pgvector similarity search (gracefully skipped/mockable when offline or in test mode).
    - Timeout handling (`AbortSignal.timeout`) and clean error classification (`UNREADABLE_DOCUMENT`, `TIMEOUT`, `MODEL_VALIDATION_FAILED`, `RATE_LIMIT`, `MISSING_API_KEY`).
  - `src/app/api/analyze/route.ts`: `POST` endpoint accepting `multipart/form-data`, validating file size/MIME type (PDF, PNG, JPEG, WEBP, max 10 MB) and JD length, checking deterministic input hash cache, and streaming NDJSON `StreamEvent` chunks over `ReadableStream`.
- **Verification**:
  - Unit tests mocking `@google/genai` to verify deterministic output, unreadable PDF rejection, timeout retryability metadata, and zero API key leakage.
  - `npm run build` and `npm test` pass.

### Milestone 3: Persistence Layer (Postgres + pgvector with Local JSON Fallback)
- **Deliverables**:
  - `src/lib/storage/types.ts`: `AnalysisRepository` interface (`save`, `findById`, `findByInputHash`, `listRecent`, `searchSimilar`, `deleteById`).
  - `src/lib/storage/postgres.ts`: PostgreSQL + `pgvector` implementation using `pg` (`analyses` table with `vector(768)` column, idempotent `CREATE EXTENSION IF NOT EXISTS vector` + `CREATE TABLE IF NOT EXISTS` bootstrap on first connect, cosine distance `<=>` similarity search).
  - `src/lib/storage/json-store.ts`: Atomic file-backed store (`data/analyses.json`) with in-memory/JS cosine similarity over stored vectors when `DATABASE_URL` is not configured.
  - `src/lib/storage/index.ts`: Factory selecting Postgres when `DATABASE_URL` is set, or falling back to JSON store seamlessly, exposing active storage mode in health/metadata.
  - `src/app/api/history/route.ts` (`GET` list & semantic query search) and `src/app/api/history/[id]/route.ts` (`GET` single analysis, `DELETE` entry).
- **Verification**:
  - Unit tests covering JSON store CRUD, atomic writes, cosine similarity ranking, hash deduplication, and repository factory selection.
  - `npm run build` and `npm test` pass.

### Milestone 4: Interactive UI, Streaming Experience & Auditable Source Inspector
- **Deliverables**:
  - Clean, high-contrast studio UI built with Tailwind CSS:
    - **Upload & JD Input Panel**: Drag-and-drop PDF/image uploader (file validation, preview badge) + JD textarea with character count and sample JD loader for quick evaluation.
    - **Streaming Progress & Error/Retry Banner**: Live step indicator (`Uploading` → `Extracting Resume (Flash)` → `Scoring & Reasoning (Pro)` → `Verifying Spans & Saving`), clear actionable error cards for timeouts or unreadable PDFs with a one-click **Retry** button.
    - **Results Dashboard**:
      1. **Fit Score Gauge (0–100)** + one-sentence verdict + fixed rubric breakdown bars + determinism badge (input hash & rubric version).
      2. **Skill Breakdown Tabs (`Matched` / `Partial` / `Missing`)**: Each item displays quoted evidence chips from both JD and Resume with `[start..end]` offsets.
      3. **Actionable Resume Rewrites**: Side-by-side / stacked `Before` vs. `After` diff cards tied to specific gaps and source spans, with copy-to-clipboard.
      4. **Targeted Interview Questions**: Grouped by gap/difficulty, with "what a strong answer covers" rubric notes and JD span links.
      5. **Interactive Source Inspector**: Clicking any evidence quote opens/highlights the exact character range `[startOffset, endOffset]` in the canonical extracted resume or JD text.
    - **Saved History Drawer / Sidebar**: Lists past analyses (with storage backend indicator: `Postgres + pgvector` vs. `Local JSON`), semantic search input, click-to-restore full analysis, and delete.
- **Verification**:
  - `npm run build` and `npm test` pass.

### Milestone 5: End-to-End Test, Documentation & Final Verification
- **Deliverables**:
  - `playwright.config.ts` and `tests/e2e/analyze.spec.ts`: Full happy-path E2E test (upload sample PDF resume + paste JD → stream analysis → verify score, skill breakdown, before/after rewrites, interview questions, clickable source span, and saved history persistence across reload). Uses deterministic server test fixture mode when `E2E_MOCK_GEMINI=1` (or live key if provided) so CI/local runs reliably without external flakiness.
  - `README.md`:
    - Setup steps (local JSON mode & Postgres + pgvector setup)
    - Mermaid architecture diagram
    - Engineering trade-offs
    - "What I'd build next"
    - **Interview talking points**: 5 key technical decisions and the trade-off behind each
- **Verification**:
  - `npm run lint`
  - `npm test` (Vitest unit suite)
  - `npm run build` (production Next.js build)
  - `npx playwright test` (E2E happy path)
