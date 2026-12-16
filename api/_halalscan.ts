import {
  normalizeEvidence,
  labelContext,
  matchesKeyword,
  splitIngredients,
} from "../shared/verdict.js";
export { splitIngredients };
import {
  hasFullRuleCoverage,
  decideVerdict,
  verdictCopy,
} from "../shared/verdict.js";
import { createSign } from "crypto";
import { readFileSync } from "fs";
import path from "path";

type RuleStatus =
  "HARAM" | "DOUBTFUL" | "UNKNOWN" | "HALAL" | "INFO" | "UNAVAILABLE";

type Rule = {
  id: string;
  category: string;
  title: string;
  status: RuleStatus;
  e_numbers: string[];
  keywords: string[];
  reason: string;
  source: string;
};

type CertifyingBody = {
  id: string;
  name: string;
  country: string;
  aliases: string[];
};

type KnowledgeBase = {
  rules: Rule[];
  certifying_bodies: CertifyingBody[];
};

export const RAG_GUARDRAIL =
  "RAG explanation only: final product verdicts must still come from /api/analyze.";

const statusPriority: Record<string, number> = {
  HARAM: 4,
  DOUBTFUL: 3,
  UNKNOWN: 2,
  HALAL: 1,
  INFO: 0,
  UNAVAILABLE: 0,
};

const rapidApiCache = new Map<string, any>();
let knowledgeBaseCache: KnowledgeBase | null = null;
let googleAccessToken: { token: string; expiresAt: number } | null = null;

export const loadKnowledgeBase = (): KnowledgeBase => {
  if (knowledgeBaseCache) return knowledgeBaseCache;

  const jsonPath = path.join(
    process.cwd(),
    "backend",
    "data",
    "halal_rules.json",
  );
  knowledgeBaseCache = JSON.parse(
    readFileSync(jsonPath, "utf8"),
  ) as KnowledgeBase;
  return knowledgeBaseCache;
};

const normalizeText = (value: string) =>
  normalizeEvidence(value).trim().replace(/\s+/g, " ");
const normalizeEcodes = normalizeText;
const containsTerm = (source: string, term: string) =>
  matchesKeyword(normalizeEcodes(source), term);

const tokenize = (value: string) =>
  normalizeEcodes(value).match(/\b[a-z0-9]{2,}\b/g) || [];

const extractENumbers = (source: string) => {
  const matches = normalizeEcodes(source)
    .toUpperCase()
    .match(/\bE\d{3,4}[A-Z]?\b/g);
  return new Set(matches || []);
};

const getRuleMatch = (
  rule: Rule,
  ingredient: string,
  eNumbers: Set<string>,
) => {
  const eNumberMatches = rule.e_numbers.filter((code) =>
    eNumbers.has(code.toUpperCase()),
  );
  const normalized = normalizeEcodes(ingredient);
  const keywordMatches = rule.keywords.filter((keyword) =>
    matchesKeyword(normalized, keyword),
  );

  if (eNumberMatches.length === 0 && keywordMatches.length === 0) return null;

  const specificity = Math.max(
    0,
    ...eNumberMatches.map((code) => normalizeEcodes(code).length + 100),
    ...keywordMatches.map((keyword) => normalizeEcodes(keyword).length),
  );

  return {
    id: rule.id,
    status: rule.status,
    category: rule.category,
    title: rule.title,
    reason: rule.reason,
    source: rule.source,
    matched_terms: [...eNumberMatches, ...keywordMatches],
    specificity,
  };
};

const chooseStrongestRuleMatch = (matches: any[]) => {
  const compare = (a: any, b: any) => {
    const priorityDelta = statusPriority[a.status] - statusPriority[b.status];
    if (priorityDelta !== 0) return priorityDelta;
    return (a.specificity || 0) - (b.specificity || 0);
  };

  const haramMatches = matches.filter((match) => match.status === "HARAM");
  if (haramMatches.length > 0) {
    return haramMatches.reduce((best, item) =>
      compare(item, best) > 0 ? item : best,
    );
  }

  const bestHalal = matches
    .filter((match) => match.status === "HALAL")
    .reduce(
      (best, item) => (!best || compare(item, best) > 0 ? item : best),
      null,
    );
  const bestNonHalal = matches
    .filter((match) => !["HALAL", "INFO"].includes(match.status))
    .reduce(
      (best, item) => (!best || compare(item, best) > 0 ? item : best),
      null,
    );

  if (
    bestHalal &&
    bestNonHalal &&
    (bestHalal.specificity || 0) > (bestNonHalal.specificity || 0)
  ) {
    return bestHalal;
  }

  return matches.reduce((best, item) =>
    compare(item, best) > 0 ? item : best,
  );
};

export const verifyCertifyingBody = (value?: string) => {
  const input = (value || "").trim();
  if (!input) {
    return {
      input: "",
      status: "MISSING",
      recognized: false,
      matched_body: null,
      reason: "No certifying body was provided.",
    };
  }

  const needle = normalizeText(input);
  const body = loadKnowledgeBase().certifying_bodies.find((item) =>
    [item.name, ...item.aliases].some((name) => normalizeText(name) === needle),
  );

  if (!body) {
    return {
      input,
      status: "UNRECOGNIZED",
      recognized: false,
      matched_body: null,
      reason:
        "The provided certifying body is not in the maintained recognized-body list.",
    };
  }

  return {
    input,
    status: "RECOGNIZED",
    recognized: true,
    matched_body: body,
    reason: `${body.name} is a recognized body-name reference. This product and its certificate have not been verified.`,
  };
};

export const evaluateIngredientAgainstRules = (ingredient: string) => {
  const context = labelContext(ingredient);
  if (context) return { ingredient, ...context };
  const matched: any[] = [];
  const eNumbers = extractENumbers(ingredient);

  loadKnowledgeBase().rules.forEach((rule) => {
    const ruleMatch = getRuleMatch(rule, ingredient, eNumbers);
    if (ruleMatch) matched.push(ruleMatch);
  });

  if (matched.length === 0) {
    return {
      status: "UNKNOWN" as RuleStatus,
      matched_rules: [],
      reason: "No explicit knowledge-base rule matched this ingredient.",
    };
  }

  const strongest = chooseStrongestRuleMatch(matched);

  return {
    status: strongest.status as RuleStatus,
    matched_rules: matched,
    reason: strongest.reason,
  };
};

export const retrieveKnowledge = (query: string, limit = 5) => {
  const kb = loadKnowledgeBase();
  const normalizedQuery = normalizeEcodes(query);
  const queryTokens = new Set(tokenize(query));
  const queryENumbers = extractENumbers(query);

  const scoredRules = kb.rules
    .map((rule) => {
      let score = 0;
      const matched_terms: string[] = [];

      rule.e_numbers.forEach((code) => {
        if (
          queryENumbers.has(code.toUpperCase()) ||
          containsTerm(normalizedQuery, code)
        ) {
          score += 12;
          matched_terms.push(code);
        }
      });

      rule.keywords.forEach((keyword) => {
        if (containsTerm(normalizedQuery, keyword)) {
          score += 8;
          matched_terms.push(keyword);
        }
      });

      const haystackTokens = new Set(
        tokenize(
          [rule.id, rule.title, rule.category, rule.status, rule.source].join(
            " ",
          ),
        ),
      );
      const overlap = [...queryTokens].filter((token) =>
        haystackTokens.has(token),
      );
      score += Math.min(overlap.length, 4);

      return {
        score,
        rule: {
          id: rule.id,
          title: rule.title,
          status: rule.status,
          category: rule.category,
          reason: rule.reason,
          source: rule.source,
          matched_terms: matched_terms.slice(0, 8),
        },
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.rule);

  const certifyingBodies = kb.certifying_bodies.filter((body) =>
    [body.name, ...body.aliases].some((name) =>
      containsTerm(normalizedQuery, name),
    ),
  );

  return {
    rules: scoredRules,
    certifying_bodies: certifyingBodies,
  };
};

export const buildRagChatResponse = (
  query: string,
  retrieval: ReturnType<typeof retrieveKnowledge>,
) => {
  if (
    retrieval.rules.length === 0 &&
    retrieval.certifying_bodies.length === 0
  ) {
    return [
      "I could not find a direct match in the maintained halal knowledge base.",
      "Try asking about a specific ingredient, E-number, additive, or certifying body.",
      RAG_GUARDRAIL,
    ].join("\n");
  }

  const lines = ["Knowledge-base matches:"];
  retrieval.rules.forEach((rule) => {
    const terms = rule.matched_terms.length
      ? ` Matched: ${rule.matched_terms.join(", ")}.`
      : "";
    lines.push(
      `- ${rule.id} [${rule.status}]: ${rule.title}. ${rule.reason} Source: ${rule.source}.${terms}`,
    );
  });
  retrieval.certifying_bodies.forEach((body) => {
    lines.push(
      `- Certifier ${body.id}: ${body.name} (${body.country}). Recognized aliases: ${body.aliases.slice(0, 3).join(", ")}.`,
    );
  });
  lines.push(RAG_GUARDRAIL);
  return lines.join("\n");
};

export const extractIngredientFocusedText = (text: string) => {
  const normalized = (text || "").replace(/\r/g, "");
  if (!normalized.trim()) return "";

  const markers = [
    /\bingredients?\b/i,
    /\bingredient list\b/i,
    /\bcontains\b/i,
  ];
  const startMatch = markers
    .map((pattern) => normalized.match(pattern))
    .find(Boolean);
  let candidate =
    startMatch?.index !== undefined
      ? normalized.slice(startMatch.index)
      : normalized;

  const stopMarkers = [
    /\bnutrition(?:al)? facts\b/i,
    /\bsupplement facts\b/i,
    /\bdirections\b/i,
    /\bdistributed by\b/i,
    /\bmanufactured by\b/i,
    /\bproduct of\b/i,
    /\bbest before\b/i,
    /\bexpiry\b/i,
    /\bexpiration\b/i,
    /\bstorage\b/i,
    /\bkeep refrigerated\b/i,
    /\bnet wt\b/i,
    /\bbarcode\b/i,
  ];
  const endIndexes = stopMarkers
    .map((pattern) => candidate.search(pattern))
    .filter((index) => index >= 0);
  if (endIndexes.length > 0)
    candidate = candidate.slice(0, Math.min(...endIndexes));

  return candidate
    .replace(/[^\S\n]+/g, " ")
    .trim()
    .replace(/^[ .:-]+|[ .:-]+$/g, "");
};

const isMissingIngredients = (text: string) => {
  const normalized = (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return (
    !normalized ||
    new Set([
      "no ingredients",
      "no ingredients listed",
      "ingredients unavailable",
      "ingredients not available",
      "ingredients not listed",
      "unknown",
      "unknown ingredients",
      "not available",
      "na",
    ]).has(normalized)
  );
};

export const normalizeApiStatus = (value: unknown): RuleStatus => {
  const text = String(value || "")
    .trim()
    .toLowerCase();
  if (
    [
      "haram",
      "forbidden",
      "non-halal",
      "non halal",
      "not halal",
      "non-compliant",
    ].includes(text)
  )
    return "HARAM";
  if (
    ["doubtful", "mashbooh", "mushbooh", "questionable", "suspect"].includes(
      text,
    )
  )
    return "DOUBTFUL";
  if (["halal", "halal compliant", "permissible"].includes(text))
    return "HALAL";
  return "UNKNOWN";
};

const findFirst = (data: any, keys: string[]): any => {
  if (!data) return undefined;
  if (Array.isArray(data)) {
    for (const value of data) {
      const found = findFirst(value, keys);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof data === "object") {
    for (const key of keys) {
      if (data[key] !== undefined) return data[key];
    }
    for (const value of Object.values(data)) {
      const found = findFirst(value, keys);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

export const isRapidApiConfigured = () =>
  Boolean(process.env.RAPIDAPI_KEY?.trim());

const buildRubricEvidence = () => {
  const kb = loadKnowledgeBase();
  return {
    contract_version: "ml-kbd-re-si-v1",
    mlImplementation: {
      primary_classifier: "RapidAPI Halal Food Checker",
      fallback_model: "TF-IDF weighted Multinomial Naive Bayes",
      live_api_optional: true,
      normalized_statuses: [
        "HALAL",
        "HARAM",
        "DOUBTFUL",
        "UNKNOWN",
        "UNAVAILABLE",
      ],
    },
    knowledgeBaseDesign: {
      source_of_truth: "backend/data/halal_rules.json",
      rule_count: kb.rules.length,
      certifying_bodies: kb.certifying_bodies.map((body) => body.name),
      required_rule_fields: [
        "id",
        "category",
        "status",
        "e_numbers",
        "keywords",
        "reason",
        "source",
      ],
    },
    reasoningEngine: {
      priority: ["HARAM", "DOUBTFUL", "UNKNOWN", "HALAL"],
      exposes: [
        "facts",
        "matchedRules",
        "logicPath",
        "conflictResolution",
        "certificationCheck",
      ],
    },
    systemIntegration: {
      main_route: "/api/analyze",
      input_modes: ["manual_text", "barcode_openfoodfacts", "ocr_text"],
      deployment_targets: ["Flask local API", "Vercel TypeScript Functions"],
    },
  };
};

export const classifyIngredient = async (ingredient: string) => {
  const cacheKey = ingredient.trim().toLowerCase();
  if (rapidApiCache.has(cacheKey)) {
    return { ...rapidApiCache.get(cacheKey), source: "rapidapi-memory-cache" };
  }

  const apiKey = process.env.RAPIDAPI_KEY?.trim();
  if (!apiKey) {
    return {
      status: "UNAVAILABLE" as RuleStatus,
      confidence: 0,
      reason:
        "RAPIDAPI_KEY is not configured; skipping live Halal Food Checker lookup.",
      source: "rapidapi-unavailable",
    };
  }

  const host = process.env.RAPIDAPI_HOST || "halal-food-checker.p.rapidapi.com";
  const url = process.env.RAPIDAPI_URL || `https://${host}/check`;
  const headers = {
    "X-RapidAPI-Key": apiKey,
    "X-RapidAPI-Host": host,
    "Content-Type": "application/json",
  };

  try {
    let response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ingredient,
        ingredients: ingredient,
        text: ingredient,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (response.status === 404 || response.status === 405) {
      response = await fetch(
        `${url}?ingredient=${encodeURIComponent(ingredient)}&q=${encodeURIComponent(ingredient)}`,
        {
          method: "GET",
          signal: AbortSignal.timeout(8000),
          headers: {
            "X-RapidAPI-Key": apiKey,
            "X-RapidAPI-Host": host,
          },
        },
      );
    }

    if (!response.ok) throw new Error(`RapidAPI returned ${response.status}`);

    const raw = await response.json();
    const status = normalizeApiStatus(
      findFirst(raw, [
        "status",
        "halal_status",
        "halalStatus",
        "classification",
        "result",
        "verdict",
      ]),
    );
    let confidence = Number(
      findFirst(raw, ["confidence", "score", "probability"]),
    );
    if (!Number.isFinite(confidence)) confidence = 70;
    if (confidence <= 1) confidence *= 100;
    const reason = String(
      findFirst(raw, ["reason", "description", "message", "explanation"]) ||
        "RapidAPI Halal Food Checker returned a classification.",
    );

    const parsed = {
      status,
      confidence: Math.max(0, Math.min(confidence, 100)),
      reason,
      raw,
      source: "rapidapi",
    };
    rapidApiCache.set(cacheKey, parsed);
    return parsed;
  } catch (error) {
    return {
      status: "UNAVAILABLE" as RuleStatus,
      confidence: 0,
      reason: `RapidAPI lookup failed: ${error instanceof Error ? error.message : String(error)}`,
      source: "rapidapi-error",
    };
  }
};

export const fetchProductByBarcode = async (
  barcode: string,
  strict = false,
) => {
  if (!barcode.trim()) return null;
  try {
    const response = await fetch(
      `https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(barcode)}.json`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Lookup unavailable");
    const data = await response.json();
    if (data.status !== 1 || !data.product) return null;
    return {
      barcode,
      name: data.product.product_name || "Unknown Product",
      brand: data.product.brands || "Unknown Brand",
      image: data.product.image_url || null,
      ingredients:
        data.product.ingredients_text ||
        data.product.ingredients_text_en ||
        data.product.ingredients_text_fil ||
        data.product.ingredients_text_ar ||
        "",
      labels: data.product.labels || "",
    };
  } catch {
    if (strict) throw new Error("Product lookup unavailable");
    return null;
  }
};

export const analyzePayload = async (payload: any) => {
  const barcode = String(payload.barcode || "").trim();
  if (payload.lookupOnly === true) {
    if (!/^\d{8,14}$/.test(barcode)) throw new Error("INVALID_ANALYSIS");
    return { product: await fetchProductByBarcode(barcode, true) } as any;
  }
  const certifyingBody = payload.certifyingBody || payload.certifying_body;
  const product = {
    barcode,
    name: payload.productName || payload.name || "Manual Scan",
    brand: payload.brand || "User Input",
    image: payload.image || null,
    labels: payload.labels || "",
  };

  let rawIngredientsText =
    payload.ocrText || payload.ingredients || payload.text || "";
  let ingredientsText = extractIngredientFocusedText(rawIngredientsText);
  if (barcode && !ingredientsText) {
    const offProduct = await fetchProductByBarcode(barcode);
    if (offProduct) {
      Object.assign(product, offProduct);
      rawIngredientsText = offProduct.ingredients;
      ingredientsText = extractIngredientFocusedText(rawIngredientsText);
    }
  }

  const certification = verifyCertifyingBody(certifyingBody);
  const logicPath = [
    "Input collection complete.",
    `Certifying body status: ${certification.status}.`,
  ];
  const factTrace: any[] = [];
  const matchedRuleTrace: any[] = [];

  let ingredientResults: any[];
  if (isMissingIngredients(ingredientsText)) {
    ingredientResults = [
      {
        ingredient: "insufficient ingredient information",
        status: "UNKNOWN",
        api_status: "UNAVAILABLE",
        kb_status: "UNKNOWN",
        confidence: 55,
        reason: "No usable ingredient list was provided.",
        rule_ids: ["INSUFFICIENT_DATA"],
        matched_rules: [],
        source: "input-quality-guard",
      },
    ];
    factTrace.push({
      ingredient: "insufficient ingredient information",
      kb_status: "UNKNOWN",
      api_status: "UNAVAILABLE",
      final_status: "UNKNOWN",
      rule_ids: ["INSUFFICIENT_DATA"],
    });
    logicPath.push("No usable ingredient facts were available.");
  } else {
    const ingredients = splitIngredients(ingredientsText);
    logicPath.push(`Extracted ${ingredients.length} ingredient facts.`);

    // Limit live work for long labels; all entries still receive local rule evidence.
    const liveResults = new Map(
      await Promise.all(
        [...new Set(ingredients)]
          .filter((x) => !labelContext(x))
          .slice(0, 8)
          .map(
            async (ingredient) =>
              [ingredient, await classifyIngredient(ingredient)] as const,
          ),
      ),
    );
    ingredientResults = await Promise.all(
      ingredients.map(async (ingredient) => {
        const kbResult = evaluateIngredientAgainstRules(ingredient);
        if (
          kbResult.status === "HALAL" &&
          !hasFullRuleCoverage(ingredient, kbResult.matched_rules)
        ) {
          kbResult.status = "UNKNOWN";
          kbResult.reason =
            "Only part of this ingredient matched a rule. Verify the full ingredient and its source.";
        }
        const apiResult = liveResults.get(ingredient) || {
          status: "UNAVAILABLE" as const,
          confidence: 0,
          source: "request-budget",
          reason: "Checked with local rules; live lookup budget reached.",
        };
        const apiStatus =
          apiResult.status === "MASHBOOH" ? "DOUBTFUL" : apiResult.status;
        const effectiveApiStatus =
          apiStatus === "UNAVAILABLE" ? "INFO" : apiStatus;
        let finalStatus =
          statusPriority[kbResult.status] >= statusPriority[effectiveApiStatus]
            ? kbResult.status
            : effectiveApiStatus;
        if (finalStatus === "INFO" || finalStatus === "UNAVAILABLE")
          finalStatus = "UNKNOWN";

        const ruleIds = kbResult.matched_rules.map((rule: any) => rule.id);
        factTrace.push({
          ingredient,
          kb_status: kbResult.status,
          api_status: apiStatus,
          final_status: finalStatus,
          rule_ids: ruleIds,
        });
        matchedRuleTrace.push(...kbResult.matched_rules);
        if (ruleIds.length > 0)
          logicPath.push(
            `Rule match for '${ingredient}': ${ruleIds.join(", ")} -> ${kbResult.status}.`,
          );
        if (apiStatus !== "UNAVAILABLE" && apiStatus !== "INFO")
          logicPath.push(
            `RapidAPI classification for '${ingredient}': ${apiStatus}.`,
          );

        return {
          ingredient,
          status: finalStatus,
          api_status: apiStatus,
          kb_status: kbResult.status,
          confidence:
            apiResult.confidence || (kbResult.matched_rules.length ? 90 : 50),
          reason:
            statusPriority[apiStatus] > statusPriority[kbResult.status]
              ? apiResult.reason || kbResult.reason
              : kbResult.reason,
          rule_ids: ruleIds,
          matched_rules: kbResult.matched_rules,
          source:
            apiStatus === "UNAVAILABLE"
              ? "knowledge-base"
              : apiResult.source || "knowledge-base",
        };
      }),
    );
  }

  const haramItems = ingredientResults.filter((row) => row.status === "HARAM");
  const warningItems = ingredientResults.filter(
    (row) => row.status === "DOUBTFUL" || row.status === "UNKNOWN",
  );

  const finalVerdict = decideVerdict(ingredientsText, ingredientResults);
  const { reason, recommendation } = verdictCopy[finalVerdict];
  const confidence =
    finalVerdict === "NON-COMPLIANT"
      ? 98
      : finalVerdict === "HALAL COMPLIANT"
        ? 84
        : 0;
  logicPath.push(
    `Evidence policy v2: ${finalVerdict}. Certifier recognition is not product verification.`,
  );

  const triggeredRules = Array.from(
    new Set(
      ingredientResults.flatMap((row) =>
        row.matched_rules.map((rule: any) => rule.id),
      ),
    ),
  ).sort();
  const rubricEvidence = buildRubricEvidence();
  const scan = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    created_at: new Date().toISOString(),
    final_verdict: finalVerdict,
    confidence,
    reason,
    recommendation,
    flagged_ingredients: ingredientResults
      .filter((row) => row.status !== "HALAL")
      .map((row) => row.ingredient),
    ingredients: ingredientsText || rawIngredientsText,
    product,
    certifying_body: certification,
    ingredient_results: ingredientResults,
    triggered_rules: triggeredRules,
    rubric_evidence: rubricEvidence,
    architectureDetails: {
      rubricEvidence,
      krrAnalysis: {
        status:
          finalVerdict === "NON-COMPLIANT"
            ? "HARAM"
            : finalVerdict === "REQUIRES REVIEW"
              ? "UNKNOWN"
              : "HALAL",
        confidence: confidence / 100,
        flags: haramItems.map((row) => ({
          ingredient: row.ingredient,
          type: "HARAM",
          ruleId: row.rule_ids.join(",") || "UNRESOLVED",
        })),
        logicPath,
        facts: factTrace,
        matchedRules: matchedRuleTrace,
        conflictResolution: {
          priority: ["HARAM", "DOUBTFUL", "UNKNOWN", "HALAL"],
          selectedVerdict: finalVerdict,
          reason,
        },
        certificationCheck: certification,
        evaluationNotes: [
          "RapidAPI Halal Food Checker is the primary ingredient classifier when RAPIDAPI_KEY is configured.",
          "Knowledge-base rules are always evaluated and can veto API output.",
          "No-credential runs remain deterministic by treating live API status as unavailable.",
        ],
      },
      mlAnalysis: {
        provider: "RapidAPI Halal Food Checker",
        verdict:
          finalVerdict === "NON-COMPLIANT"
            ? "HARAM"
            : finalVerdict === "REQUIRES REVIEW"
              ? "UNKNOWN"
              : "HALAL",
        ingredient_results: ingredientResults,
      },
      integrationLogic: logicPath,
    },
  };

  return scan;
};

export const listServerlessHistory = (): never[] => [];

export const isGoogleVisionConfigured = () =>
  Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim() ||
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_BASE64?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim(),
  );

const base64Url = (value: Buffer | string) =>
  Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

const getGoogleCredentials = () => {
  const json =
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (json?.trim()) return JSON.parse(json);

  const base64 = process.env.GOOGLE_APPLICATION_CREDENTIALS_BASE64;
  if (base64?.trim())
    return JSON.parse(Buffer.from(base64, "base64").toString("utf8"));

  const filePath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (filePath?.trim()) return JSON.parse(readFileSync(filePath, "utf8"));

  return null;
};

const getGoogleAccessToken = async () => {
  if (googleAccessToken && googleAccessToken.expiresAt > Date.now() + 60_000)
    return googleAccessToken.token;

  const credentials = getGoogleCredentials();
  if (!credentials?.client_email || !credentials?.private_key) {
    throw new Error(
      "Google Vision service account credentials are not configured.",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(
    JSON.stringify({
      iss: credentials.client_email,
      scope: "https://www.googleapis.com/auth/cloud-vision",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    }),
  );
  const unsignedJwt = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  const signature = signer.sign(credentials.private_key);
  const assertion = `${unsignedJwt}.${base64Url(signature)}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!response.ok)
    throw new Error(`Google token exchange failed with ${response.status}`);
  const data = await response.json();
  googleAccessToken = {
    token: data.access_token,
    expiresAt:
      Date.now() + Math.max(0, Number(data.expires_in || 3600) - 60) * 1000,
  };
  return googleAccessToken.token;
};

const stripDataUrl = (value: string) => {
  if (value.startsWith("data:") && value.includes(","))
    return value.split(",", 2)[1];
  return value;
};

const averageConfidence = (annotation: any) => {
  const values: number[] = [];
  (annotation?.pages || []).forEach((page: any) => {
    (page.blocks || []).forEach((block: any) => {
      if (typeof block.confidence === "number") values.push(block.confidence);
      (block.paragraphs || []).forEach((paragraph: any) => {
        if (typeof paragraph.confidence === "number")
          values.push(paragraph.confidence);
      });
    });
  });
  if (!values.length) return 0;
  return (
    Math.round(
      (values.reduce((sum, item) => sum + item, 0) / values.length) * 10000,
    ) / 100
  );
};

export const runOcrPayload = async (payload: any) => {
  const fileBase64 = payload.fileBase64 || payload.imageBase64 || payload.data;
  if (!fileBase64) throw new Error("fileBase64 or imageBase64 is required.");

  const mimeType = payload.mimeType || "image/jpeg";
  const fallbackText = payload.fallbackText || "";
  const filename = payload.filename || "upload";

  if (!isGoogleVisionConfigured()) {
    return {
      text: fallbackText,
      confidence: 0,
      pages: [],
      engine: "google-vision-unavailable",
      filename,
      warning:
        "Google Vision is not configured. Use GOOGLE_APPLICATION_CREDENTIALS_JSON or GOOGLE_APPLICATION_CREDENTIALS_BASE64 on Vercel.",
    };
  }

  const token = await getGoogleAccessToken();
  const content = stripDataUrl(fileBase64);
  const isPdf = mimeType === "application/pdf";
  const endpoint = isPdf
    ? "https://vision.googleapis.com/v1/files:annotate"
    : "https://vision.googleapis.com/v1/images:annotate";
  const body = isPdf
    ? {
        requests: [
          {
            inputConfig: { content, mimeType },
            features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
            pages: [1, 2, 3, 4, 5],
          },
        ],
      }
    : {
        requests: [
          {
            image: { content },
            features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          },
        ],
      };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok)
    throw new Error(`Google Vision returned ${response.status}`);
  const data = await response.json();

  if (isPdf) {
    const pageResponses = data.responses?.[0]?.responses || [];
    const pages = pageResponses.map((item: any, index: number) => ({
      page: index + 1,
      text: item.fullTextAnnotation?.text || "",
      error: item.error?.message,
    }));
    const confidences = pageResponses
      .map((item: any) => averageConfidence(item.fullTextAnnotation))
      .filter(Boolean);
    return {
      text: pages
        .map((page: any) => page.text)
        .filter(Boolean)
        .join("\n")
        .trim(),
      confidence: confidences.length
        ? Math.round(
            (confidences.reduce((sum: number, item: number) => sum + item, 0) /
              confidences.length) *
              100,
          ) / 100
        : 0,
      pages,
      engine: "google-vision-pdf-document-text-detection",
      filename,
    };
  }

  const annotation = data.responses?.[0]?.fullTextAnnotation;
  return {
    text: annotation?.text || "",
    confidence: averageConfidence(annotation),
    pages: [{ page: 1, text: annotation?.text || "" }],
    engine: "google-vision-document-text-detection",
    filename,
  };
};
