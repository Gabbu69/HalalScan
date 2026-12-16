import patterns from "../backend/data/context.json" with { type: "json" };
const claim = new RegExp(patterns.claim, "u"),
  warning = new RegExp(patterns.warning, "u");
export function labelContext(input: string) {
  const text = normalizeEvidence(input).trim().replace(/\s+/g, " ");
  if (claim.test(text))
    return {
      status: "UNKNOWN" as const,
      reason:
        "Package claim only. Check the full ingredient list and the issuer separately.",
      matched_rules: [],
    };
  if (warning.test(text))
    return {
      status: "DOUBTFUL" as const,
      reason:
        "Possible cross-contact. Ask the manufacturer about shared equipment for this variant.",
      matched_rules: [],
    };
}
export type ProductVerdict =
  "HALAL COMPLIANT" | "NON-COMPLIANT" | "REQUIRES REVIEW";
export type IngredientEvidence = {
  ingredient: string;
  status: string;
  reason?: string;
  source?: string;
  api_status?: string;
  kb_status?: string;
  confidence?: number;
  rule_ids?: string[];
  matched_rules?: {
    id: string;
    title?: string;
    reason?: string;
    source?: string;
    status?: string;
  }[];
};
export const hasUsableIngredients = (text: unknown): text is string => {
  if (typeof text !== "string") return false;
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
  return (
    clean.length >= 2 &&
    ![
      "no ingredients",
      "no ingredients listed",
      "ingredients unavailable",
      "ingredients not available",
      "ingredients not listed",
      "unknown",
      "unknown ingredients",
      "not available",
      "na",
      "ingredients",
      "image uploaded but ingredients could not be extracted",
    ].includes(clean)
  );
};
export const normalizeEvidence = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0640\u064b-\u065f\u0670]/g, "")
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\be[\s-]+(?=\d)/g, "e");
// Cache patterns for the finite rule vocabulary, never for shopper input.
const vocabulary = new Map<string, { normalized: string; pattern: RegExp }>();
export function matchesKeyword(normalizedInput: string, term: string) {
  let entry = vocabulary.get(term);
  if (!entry) {
    const normalized = normalizeEvidence(term).trim().replace(/\s+/g, " ");
    const escaped = normalized.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
    const pattern = new RegExp(
      "(^|[^\\p{L}\\p{N}])" + escaped + "(?=[^\\p{L}\\p{N}]|$)",
      "u",
    );
    entry = { normalized, pattern };
    vocabulary.set(term, entry);
  }
  return (
    normalizedInput.includes(entry.normalized) &&
    entry.pattern.test(normalizedInput)
  );
}
export function labelBody(text: string) {
  return text.replace(
    /^\s*(?:ingredients?|(?:mga\s+)?sangkap|mga sagol|المكونات)\s*[:.-]\s*/i,
    "",
  );
}
const evidenceTokens = (text: string): string[] =>
  (normalizeEvidence(text).match(/[\p{L}\p{N}]+/gu) || []).filter(
    (t) => !["and", "at", "ug", "و"].includes(t),
  );

export function splitIngredients(text: string) {
  // Keep the listed traces in the same precaution, including comma-separated traces.
  // A new declaration or a sentence boundary ends the precaution.
  const sections = labelBody(text)
    .replace(/\.(?=\s+\p{L})/gu, ";")
    .replace(
      /\s+(?=may (?:also )?contain\b|contains\s*[: ]|ingredients?\s*:|قد يحتوي |maaaring may )/giu,
      ";",
    )
    .split(/[;؛\n]/);
  return sections.flatMap((section) => {
    const start = section.search(
      /(?:^|[,،])\s*(?:may (?:also )?contain\b|traces of\b|قد يحتوي |maaaring may )/iu,
    );
    if (start < 0) return splitSection(section);
    return [
      ...splitSection(section.slice(0, start)),
      section
        .slice(start)
        .replace(/^[,،]\s*/, "")
        .trim(),
    ];
  });
}
function splitSection(section: string) {
  const clean = section.replace(
    /\s+(?:and|at|ug|و)\s+/gi,
    (word, index, line) => (/\bmono$/i.test(line.slice(0, index)) ? word : ","),
  );
  const parts: string[] = [];
  let depth = 0,
    part = "";
  for (const char of clean) {
    if ("([{".includes(char)) depth++;
    if (")]}".includes(char) && depth) depth--;
    if (!depth && ",;،؛\n".includes(char)) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  parts.push(part);
  return parts
    .map((s) =>
      s.replace(/\s+/g, " ").replace(/^[\s.,:;\-]+|[\s.,:;\-]+$/g, ""),
    )
    .filter(Boolean);
}

/** A keyword cannot resolve additional words in a compound ingredient. */
export function hasFullRuleCoverage(
  ingredient: string,
  matches: { status?: string; matched_terms?: string[] }[],
) {
  let remaining = normalizeEvidence(ingredient);
  const terms = [
    ...new Set(
      matches
        .filter((m) => m.status === "HALAL")
        .flatMap((match) => match.matched_terms || []),
    ),
  ].sort((a, b) => b.length - a.length);
  for (const term of terms) {
    const escaped = normalizeEvidence(term).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
    remaining = remaining.replace(
      new RegExp(
        "(^|[^\\p{L}\\p{N}])" + escaped + "(?=[^\\p{L}\\p{N}]|$)",
        "gu",
      ),
      "$1 ",
    );
  }
  return evidenceTokens(remaining).every(
    (token) => ["and", "or"].includes(token) || /^\d+$/.test(token),
  );
}
function evidenceCoversLabel(text: string, rows: IngredientEvidence[]) {
  const label = labelBody(text);
  const expected = evidenceTokens(label).sort();
  const actual = rows.flatMap((row) => evidenceTokens(row.ingredient)).sort();
  return (
    expected.length === actual.length &&
    expected.every((token, index) => token === actual[index])
  );
}
/** Missing evidence and unfamiliar statuses never produce a positive verdict. */
export function decideVerdict(
  text: unknown,
  rows: IngredientEvidence[],
): ProductVerdict {
  if (rows.some((row) => row.status === "HARAM")) return "NON-COMPLIANT";
  if (
    !hasUsableIngredients(text) ||
    /[,;،؛:(\[\/…-]\s*$|\.{2,}\s*$/.test(text) ||
    (text.match(/[(\[{]/g) || []).length !==
      (text.match(/[)\]}]/g) || []).length ||
    !rows.length ||
    rows.some((row) => row.status !== "HALAL") ||
    !evidenceCoversLabel(text, rows)
  )
    return "REQUIRES REVIEW";
  return "HALAL COMPLIANT";
}
export function normalizeVerdict(value: unknown): ProductVerdict {
  const normalized =
    typeof value === "string" ? value.trim().toUpperCase() : "";
  if (["HARAM", "NON-COMPLIANT"].includes(normalized)) return "NON-COMPLIANT";
  if (["HALAL", "HALAL COMPLIANT"].includes(normalized))
    return "HALAL COMPLIANT";
  return "REQUIRES REVIEW";
}
export const verdictCopy: Record<
  ProductVerdict,
  { reason: string; recommendation: string }
> = {
  "NON-COMPLIANT": {
    reason:
      "The available evidence identifies one or more non-compliant ingredients.",
    recommendation:
      "Check the flagged ingredients and their sources before choosing this product.",
  },
  "REQUIRES REVIEW": {
    reason:
      "There is not enough resolved ingredient evidence to complete this check.",
    recommendation:
      "Review the full label. Ask the manufacturer or a qualified halal authority about unresolved ingredient sources.",
  },
  "HALAL COMPLIANT": {
    reason:
      "All listed ingredients matched positive screening evidence. This is an ingredient check, not product certification.",
    recommendation:
      "Compare this ingredient list with your package and check product certification separately.",
  },
};
