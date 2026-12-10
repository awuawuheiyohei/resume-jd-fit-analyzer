#!/usr/bin/env node
/**
 * Live Gemini chain verifier.
 *
 * Exercises the three real API chains used by src/lib/gemini.ts — without the
 * mock client — so you can confirm the SDK call shapes, JSON-schema response
 * formats, streaming events, and model names actually work with your key.
 *
 *   npm run verify:live
 *
 * Reads GEMINI_API_KEY / model overrides from .env.local (never prints them).
 * Exits 0 only if all three chains succeed.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = resolve(ROOT, ".env.local");

function loadEnv() {
  const out = {};
  try {
    const text = readFileSync(ENV_PATH, "utf8");
    for (const line of text.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      let value = m[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      out[m[1]] = value;
    }
  } catch {
    // .env.local may be absent; fall back to process env.
  }
  return out;
}

const env = loadEnv();
const key = (env.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY ?? "").trim();
if (!key || key === "your-gemini-api-key-here") {
  console.error("[ABORT] GEMINI_API_KEY 仍是占位值。请先在 .env.local 填入真实 Key。");
  process.exit(2);
}

const FLASH = (env.GEMINI_FLASH_MODEL ?? "gemini-3.8-flash").trim();
const PRO = (env.GEMINI_PRO_MODEL ?? "gemini-3.1-pro-preview").trim();
const EMBED = (env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001").trim();
const TIMEOUT = Number(env.GEMINI_TIMEOUT_MS) > 0 ? Number(env.GEMINI_TIMEOUT_MS) : 45_000;

const ai = new GoogleGenAI({ apiKey: key });
const results = [];

async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail });
    console.log(`OK   ${name}: ${detail}`);
  } catch (err) {
    results.push({ ok: false, name, detail: String(err).slice(0, 260) });
    console.log(`FAIL ${name}: ${String(err).slice(0, 260)}`);
  }
}

// ── 链路 1：Flash 提取（对应 gemini.ts 的 extractResume）────────────────
// 验证点：interactions.create + response_format(schema) + generation_config(seed)
await step("extractResume (Flash, JSON schema)", async () => {
  const r = await ai.interactions.create(
    {
      model: FLASH,
      store: false,
      system_instruction:
        "Extract a JSON object with fields isReadable (boolean), candidateName (string|null), canonicalResumeText (string).",
      input: [
        { type: "text", text: "Resume: Jane Doe. TypeScript engineer. Built production REST APIs." },
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            isReadable: { type: "boolean" },
            candidateName: { type: ["string", "null"] },
            canonicalResumeText: { type: "string" },
          },
          required: ["isReadable", "candidateName", "canonicalResumeText"],
        },
      },
      generation_config: { temperature: 0, seed: 42, max_output_tokens: 512 },
    },
    { timeout_ms: TIMEOUT },
  );
  const text = r.output_text ?? "";
  const parsed = JSON.parse(text);
  if (typeof parsed.isReadable !== "boolean") throw new Error("schema 字段缺失");
  return `parsed JSON, ${text.length} chars`;
});

// ── 链路 2：Pro 流式（对应 gemini.ts 的 analyzeFit）─────────────────────
// 验证点：stream:true + step.delta 事件 + 流式 JSON 拼接后解析
await step("analyzeFit (Pro, stream + JSON schema)", async () => {
  const stream = await ai.interactions.create(
    {
      model: PRO,
      store: false,
      stream: true,
      system_instruction: 'Output JSON with a single field "verdict" (string).',
      input: "Rate the fit in one sentence.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { verdict: { type: "string" } },
          required: ["verdict"],
        },
      },
      generation_config: { temperature: 0, seed: 42, max_output_tokens: 512 },
    },
    { timeout_ms: TIMEOUT },
  );
  let accumulated = "";
  let deltas = 0;
  for await (const event of stream) {
    if (event.event_type === "error") {
      throw new Error(event.error?.message || "stream emitted error event");
    }
    if (event.event_type === "step.delta" && event.delta.type === "text") {
      accumulated += event.delta.text;
      deltas += 1;
    }
  }
  const parsed = JSON.parse(accumulated);
  if (typeof parsed.verdict !== "string") throw new Error("schema 字段缺失");
  return `${deltas} deltas, parsed verdict: ${parsed.verdict.slice(0, 70)}`;
});

// ── 链路 3：Embedding（对应 gemini.ts 的 embedText）─────────────────────
// 验证点：models.embedContent + outputDimensionality + taskType
await step("embedText (embedding)", async () => {
  const r = await ai.models.embedContent({
    model: EMBED,
    contents: "ping",
    config: { outputDimensionality: 768, taskType: "RETRIEVAL_DOCUMENT" },
  });
  const dims = r.embeddings?.[0]?.values?.length ?? 0;
  if (!dims) throw new Error("embedding 为空");
  return `dims=${dims}`;
});

console.log("");
console.log(results.every((r) => r.ok) ? "ALL_OK" : "HAS_FAILURE");
process.exit(results.every((r) => r.ok) ? 0 : 1);
