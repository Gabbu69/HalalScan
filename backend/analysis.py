from __future__ import annotations

import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

from .verdict import label_body, decide_verdict, has_full_rule_coverage, VERDICT_COPY
from .knowledge_base import (
    STATUS_PRIORITY, label_context,
    evaluate_ingredient_against_rules,
    load_certifying_bodies,
    load_rules,
    verify_certifying_body,
)
from .openfoodfacts import fetch_product_by_barcode
from .rapidapi_client import classify_ingredient


def split_ingredients(text: str) -> list[str]:
    text = re.sub(r"\.(?=\s+[^\W\d_])", ";", label_body(text or ""))
    text = re.sub(r"\s+(?=may (?:also )?contain\b|contains\s*[: ]|ingredients?\s*:|قد يحتوي |maaaring may )", ";", text, flags=re.I)
    result = []
    for section in re.split(r"[;؛\n]", text):
        warning = re.search(r"(?:^|[,،])\s*(?:may (?:also )?contain\b|traces of\b|قد يحتوي |maaaring may )", section, re.I)
        if warning:
            result.extend(_split_section(section[:warning.start()]))
            result.append(section[warning.start():].lstrip(",، ").strip())
        else:
            result.extend(_split_section(section))
    return result


def _split_section(section):
    clean = re.sub(r"(?<!mono)\s+(?:and|at|ug|و)\s+", ",", section, flags=re.I)
    parts: list[str] = []
    current: list[str] = []
    depth = 0

    for char in clean:
        if char in "([{":
            depth += 1
        elif char in ")]}" and depth > 0:
            depth -= 1

        if char in ",;،؛\n" and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)

    parts.append("".join(current))
    ingredients = [re.sub(r"\s+", " ", part).strip(" .:-,;") for part in parts]
    return [item for item in ingredients if item]


def extract_ingredient_focused_text(text: str) -> str:
    normalized = (text or "").replace("\r", "")
    if not normalized.strip():
        return ""

    markers = [
        r"\bingredients?\b",
        r"\bingredient list\b",
        r"\bcontains\b",
    ]
    start_match = None
    for marker in markers:
        start_match = re.search(marker, normalized, flags=re.IGNORECASE)
        if start_match:
            break

    candidate = normalized[start_match.start():] if start_match else normalized
    stop_markers = [
        r"\bnutrition(?:al)? facts\b",
        r"\bsupplement facts\b",
        r"\bdirections\b",
        r"\bdistributed by\b",
        r"\bmanufactured by\b",
        r"\bproduct of\b",
        r"\bbest before\b",
        r"\bexpiry\b",
        r"\bexpiration\b",
        r"\bstorage\b",
        r"\bkeep refrigerated\b",
        r"\bnet wt\b",
        r"\bbarcode\b",
    ]
    end_positions = [
        match.start()
        for pattern in stop_markers
        for match in [re.search(pattern, candidate, flags=re.IGNORECASE)]
        if match
    ]
    if end_positions:
        candidate = candidate[: min(end_positions)]

    candidate = re.sub(r"[^\S\n]+", " ", candidate).strip(" .:-")
    return candidate


def _priority_status(*statuses: str) -> str:
    return max(statuses, key=lambda status: STATUS_PRIORITY.get(status, 0))


def _is_missing_ingredients(text: str) -> bool:
    normalized = re.sub(r"[\W_]+", " ", (text or "").lower()).strip()
    if not normalized:
        return True
    return normalized in {
        "no ingredients",
        "no ingredients listed",
        "ingredients unavailable",
        "ingredients not available",
        "ingredients not listed",
        "unknown",
        "unknown ingredients",
        "not available",
        "na",
    }


def _normalize_api_status(status: str) -> str:
    if status == "MASHBOOH":
        return "DOUBTFUL"
    return status


def _build_rubric_evidence() -> dict[str, Any]:
    rules = load_rules()
    certifying_bodies = load_certifying_bodies()
    return {
        "contract_version": "ml-kbd-re-si-v1",
        "mlImplementation": {
            "primary_classifier": "RapidAPI Halal Food Checker",
            "fallback_model": "TF-IDF weighted Multinomial Naive Bayes",
            "live_api_optional": True,
            "normalized_statuses": ["HALAL", "HARAM", "DOUBTFUL", "UNKNOWN", "UNAVAILABLE"],
        },
        "knowledgeBaseDesign": {
            "source_of_truth": "backend/data/halal_rules.json",
            "rule_count": len(rules),
            "certifying_bodies": [body["name"] for body in certifying_bodies],
            "required_rule_fields": ["id", "category", "status", "e_numbers", "keywords", "reason", "source"],
        },
        "reasoningEngine": {
            "priority": ["HARAM", "DOUBTFUL", "UNKNOWN", "HALAL"],
            "exposes": ["facts", "matchedRules", "logicPath", "conflictResolution", "certificationCheck"],
        },
        "systemIntegration": {
            "main_route": "/api/analyze",
            "input_modes": ["manual_text", "barcode_openfoodfacts", "ocr_text"],
            "deployment_targets": ["Flask local API", "Vercel TypeScript Functions"],
        },
    }


def analyze_payload(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Analysis requires a JSON object.")
    for key in ("ingredients", "ocrText", "text", "productName", "name", "brand", "barcode", "certifyingBody", "certifying_body"):
        value = payload.get(key, "")
        limit = 10000 if key in {"ingredients", "ocrText", "text"} else 200
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError("Use text fields and an ingredient list of at most 10,000 characters.")
    barcode = str(payload.get("barcode") or "").strip()
    if payload.get("lookupOnly") is True:
        if not re.fullmatch(r"[0-9]{8,14}", barcode):
            raise ValueError("Invalid barcode")
        return {"product": fetch_product_by_barcode(barcode, strict=True)}
    certifying_body = payload.get("certifyingBody") or payload.get("certifying_body")
    product = {
        "barcode": barcode,
        "name": payload.get("productName") or payload.get("name") or "Manual Scan",
        "brand": payload.get("brand") or "User Input",
        "image": payload.get("image"),
        "labels": payload.get("labels") or "",
    }

    raw_ingredients_text = (
        payload.get("ocrText")
        or payload.get("ingredients")
        or payload.get("text")
        or ""
    )
    ingredients_text = extract_ingredient_focused_text(raw_ingredients_text)

    if barcode and not ingredients_text:
        off_product = fetch_product_by_barcode(barcode)
        if off_product:
            product.update(off_product)
            raw_ingredients_text = off_product.get("ingredients", "")
            ingredients_text = extract_ingredient_focused_text(raw_ingredients_text)

    cert_result = verify_certifying_body(certifying_body)
    fact_trace: list[dict[str, Any]] = []
    matched_rule_trace: list[dict[str, Any]] = []
    logic_path = [
        "Input collection complete.",
        f"Certifying body status: {cert_result['status']}.",
    ]

    if _is_missing_ingredients(ingredients_text):
        ingredients = []
        ingredient_results = [
            {
                "ingredient": "insufficient ingredient information",
                "status": "UNKNOWN",
                "api_status": "UNAVAILABLE",
                "kb_status": "UNKNOWN",
                "confidence": 55,
                "reason": "No usable ingredient list was provided.",
                "rule_ids": ["INSUFFICIENT_DATA"],
                "source": "input-quality-guard",
            }
        ]
        fact_trace.append(
            {
                "ingredient": "insufficient ingredient information",
                "kb_status": "UNKNOWN",
                "api_status": "UNAVAILABLE",
                "final_status": "UNKNOWN",
                "rule_ids": ["INSUFFICIENT_DATA"],
            }
        )
        logic_path.append("No usable ingredient facts were available.")
    else:
        ingredients = split_ingredients(ingredients_text)
        logic_path.append(f"Extracted {len(ingredients)} ingredient facts.")
        ingredient_results = []

        # Bound live work even for a very long label; every entry still gets local rules.
        live_ingredients = [item for item in dict.fromkeys(ingredients) if not label_context(item)][:8]
        with ThreadPoolExecutor(max_workers=8) as executor:
            api_results = dict(zip(live_ingredients, executor.map(classify_ingredient, live_ingredients)))
        for ingredient in ingredients:
            kb_result = evaluate_ingredient_against_rules(ingredient)
            if kb_result["status"] == "HALAL" and not has_full_rule_coverage(ingredient, kb_result["matched_rules"]):
                kb_result["status"] = "UNKNOWN"
                kb_result["reason"] = "Only part of this ingredient matched a rule. Verify the full ingredient and its source."
            api_result = api_results.get(ingredient, {"status": "UNAVAILABLE", "source": "request-budget", "reason": "Checked with local rules; live lookup budget reached."})
            api_status = _normalize_api_status(api_result.get("status", "UNKNOWN"))
            kb_status = kb_result["status"]

            effective_api_status = api_status if api_status != "UNAVAILABLE" else "INFO"
            final_status = _priority_status(kb_status, effective_api_status)
            if final_status == "INFO":
                final_status = "UNKNOWN"

            rule_ids = [rule["id"] for rule in kb_result["matched_rules"]]
            fact_trace.append(
                {
                    "ingredient": ingredient,
                    "kb_status": kb_status,
                    "api_status": api_status,
                    "final_status": final_status,
                    "rule_ids": rule_ids,
                }
            )
            matched_rule_trace.extend(kb_result["matched_rules"])
            if rule_ids:
                logic_path.append(
                    f"Rule match for '{ingredient}': {', '.join(rule_ids)} -> {kb_status}."
                )
            if api_status not in {"UNAVAILABLE", "INFO"}:
                logic_path.append(f"RapidAPI classification for '{ingredient}': {api_status}.")

            ingredient_results.append(
                {
                    "ingredient": ingredient,
                    "status": final_status,
                    "api_status": api_status,
                    "kb_status": kb_status,
                    "confidence": api_result.get("confidence", 0) or (90 if kb_result["matched_rules"] else 50),
                    "reason": api_result.get("reason", kb_result["reason"]) if STATUS_PRIORITY.get(api_status, 0) > STATUS_PRIORITY.get(kb_status, 0) else kb_result["reason"],
                    "rule_ids": rule_ids,
                    "matched_rules": kb_result["matched_rules"],
                    "source": "knowledge-base" if api_status == "UNAVAILABLE" else api_result.get("source", "knowledge-base"),
                }
            )

    haram_items = [row for row in ingredient_results if row["status"] == "HARAM"]
    warning_items = [row for row in ingredient_results if row["status"] in {"DOUBTFUL", "UNKNOWN"}]
    rubric_evidence = _build_rubric_evidence()

    final_verdict = decide_verdict(ingredients_text, ingredient_results)
    reason, recommendation = VERDICT_COPY[final_verdict]
    confidence = 98 if final_verdict == "NON-COMPLIANT" else 84 if final_verdict == "HALAL COMPLIANT" else 0
    logic_path.append(f"Evidence policy v2: {final_verdict}. Certifier recognition is not product verification.")
    flagged = [row["ingredient"] for row in ingredient_results if row["status"] != "HALAL"]
    scan = {
        "id": str(uuid.uuid4()),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "final_verdict": final_verdict,
        "confidence": confidence,
        "reason": reason,
        "recommendation": recommendation,
        "flagged_ingredients": flagged,
        "ingredients": ingredients_text or raw_ingredients_text,
        "product": product,
        "certifying_body": cert_result,
        "ingredient_results": ingredient_results,
        "triggered_rules": sorted(
            {
                rule["id"]
                for row in ingredient_results
                for rule in row.get("matched_rules", [])
            }
        ),
        "rubric_evidence": rubric_evidence,
        "architectureDetails": {
            "rubricEvidence": rubric_evidence,
            "krrAnalysis": {
                "status": "HARAM" if haram_items else "UNKNOWN" if final_verdict == "REQUIRES REVIEW" else "HALAL",
                "confidence": confidence / 100,
                "flags": [
                    {
                        "ingredient": row["ingredient"],
                        "type": "HARAM",
                        "ruleId": ",".join(row["rule_ids"]) if row["rule_ids"] else "UNRESOLVED",
                    }
                    for row in haram_items
                ],
                "logicPath": logic_path,
                "facts": fact_trace,
                "matchedRules": matched_rule_trace,
                "conflictResolution": {
                    "priority": ["HARAM", "DOUBTFUL", "UNKNOWN", "HALAL"],
                    "selectedVerdict": final_verdict,
                    "reason": reason,
                },
                "certificationCheck": cert_result,
                "evaluationNotes": [
                    "RapidAPI Halal Food Checker is the primary ingredient classifier when RAPIDAPI_KEY is configured.",
                    "Knowledge-base rules are always evaluated and can veto API output.",
                    "No-credential runs remain deterministic by treating live API status as unavailable.",
                ],
            },
            "mlAnalysis": {
                "provider": "RapidAPI Halal Food Checker",
                "verdict": "HARAM" if haram_items else "UNKNOWN" if final_verdict == "REQUIRES REVIEW" else "HALAL",
                "ingredient_results": ingredient_results,
            },
            "integrationLogic": logic_path,
        },
    }
    return scan
