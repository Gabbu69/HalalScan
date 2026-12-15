from __future__ import annotations

from typing import Any

import requests


def fetch_product_by_barcode(barcode: str, strict: bool = False) -> dict[str, Any] | None:
    clean = barcode.strip()
    if not clean:
        return None

    try:
        response = requests.get(
            f"https://world.openfoodfacts.org/api/v0/product/{clean}.json",
            timeout=10,
        )
        if response.status_code == 404:
            return None
        response.raise_for_status()
        data = response.json()
    except requests.RequestException:
        if strict:
            raise RuntimeError("Product lookup unavailable") from None
        return None

    if data.get("status") != 1 or not data.get("product"):
        return None

    product = data["product"]
    labels = product.get("labels") or ""
    return {
        "barcode": clean,
        "name": product.get("product_name") or "Unknown Product",
        "brand": product.get("brands") or "Unknown Brand",
        "image": product.get("image_url"),
        "ingredients": product.get("ingredients_text") or product.get("ingredients_text_en") or product.get("ingredients_text_fil") or product.get("ingredients_text_ar") or "",
        "labels": labels,
    }

