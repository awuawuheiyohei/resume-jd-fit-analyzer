import type { SourceDoc, SourceSpan, SpanAudit } from "./schemas";

function cleanQuoteCandidate(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "")
    .replace(/^\.{3}|…$/g, "")
    .trim();
}

/**
 * Collapses whitespace runs in `source` while tracking each collapsed character's
 * exact original index in `source`, enabling accurate offset recovery even when
 * a model normalizes newlines or spaces inside a quote.
 */
function buildNormalizedIndexMap(source: string): {
  normalized: string;
  indexMap: number[];
} {
  const chars: string[] = [];
  const indexMap: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === undefined) continue;
    const isWs = /\s/.test(ch);
    if (isWs) {
      if (!inWhitespace && chars.length > 0) {
        chars.push(" ");
        indexMap.push(i);
      }
      inWhitespace = true;
    } else {
      chars.push(ch.toLowerCase());
      indexMap.push(i);
      inWhitespace = false;
    }
  }

  return {
    normalized: chars.join("").trimEnd(),
    indexMap,
  };
}

/**
 * Deterministically resolves a model-provided quote to verified character offsets
 * `[startOffset, endOffset)` inside `sourceText`. Never fabricates offsets when
 * the quote cannot be grounded in `sourceText`.
 */
export function resolveSourceSpan(
  doc: SourceDoc,
  rawQuote: string,
  sourceText: string,
): SourceSpan {
  const candidate = cleanQuoteCandidate(rawQuote);
  if (!candidate || !sourceText) {
    return {
      doc,
      quote: rawQuote.trim() || "(missing quote)",
      startOffset: 0,
      endOffset: 0,
      verified: false,
    };
  }

  // 1. Exact verbatim match
  const exactIdx = sourceText.indexOf(candidate);
  if (exactIdx !== -1) {
    return {
      doc,
      quote: candidate,
      startOffset: exactIdx,
      endOffset: exactIdx + candidate.length,
      verified: true,
    };
  }

  // 2. Case-insensitive direct match
  const lowerIdx = sourceText.toLowerCase().indexOf(candidate.toLowerCase());
  if (lowerIdx !== -1) {
    const endOffset = lowerIdx + candidate.length;
    return {
      doc,
      quote: sourceText.slice(lowerIdx, endOffset),
      startOffset: lowerIdx,
      endOffset,
      verified: true,
    };
  }

  // 3. Whitespace-collapsed & case-insensitive match mapped back to original offsets
  const normalizedNeedle = candidate.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalizedNeedle.length > 0) {
    const { normalized, indexMap } = buildNormalizedIndexMap(sourceText);
    const normIdx = normalized.indexOf(normalizedNeedle);
    if (normIdx !== -1) {
      const startOffset = indexMap[normIdx];
      const lastNormIdx = normIdx + normalizedNeedle.length - 1;
      const lastOrigIdx = indexMap[lastNormIdx];
      if (startOffset !== undefined && lastOrigIdx !== undefined) {
        const endOffset = lastOrigIdx + 1;
        return {
          doc,
          quote: sourceText.slice(startOffset, endOffset),
          startOffset,
          endOffset,
          verified: true,
        };
      }
    }
  }

  return {
    doc,
    quote: candidate,
    startOffset: 0,
    endOffset: 0,
    verified: false,
  };
}

export function auditSpans(spans: readonly SourceSpan[]): SpanAudit {
  const totalSpans = spans.length;
  const verifiedSpans = spans.filter((s) => s.verified).length;
  const verificationRate =
    totalSpans === 0 ? 1 : Number((verifiedSpans / totalSpans).toFixed(3));
  return {
    totalSpans,
    verifiedSpans,
    verificationRate,
  };
}
