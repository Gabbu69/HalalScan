import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB, deleteDB } from "idb";
import {
  loadProducts,
  saveProduct,
  changes,
  selected,
  importLibrary,
  parseBackup,
  exportLibrary,
  withVersion,
} from "../src/lib/products";
import { listScans, saveScan, clearScanStorage } from "../src/lib/scanStorage";
import { runLocalAnalysis } from "../src/utils/systemIntegration";
import { analyzePayload } from "../api/_halalscan";
import type { ScanRecord } from "../src/types";

function record(id: string, ingredients: string): ScanRecord {
  const result = runLocalAnalysis("Pantry", ingredients);
  return {
    id,
    ingredients,
    date: "2026-12-10T09:00:00Z",
    favorite: true,
    brand: "Test",
    barcode: "3017620422003",
    name: "Pantry",
    image: "data:image/png;base64,test",
    confidence: 0,
    verdict: result.finalVerdict,
    ingredient_results: result.ingredient_results,
    flagged_ingredients: result.flagged_ingredients,
    reason: result.reason,
    recommendation: result.recommendation,
    policyVersion: 3,
  };
}
test("v1 migration preserves favorites independently, including the legacy marker", async () => {
  await deleteDB("halalscan-device");
  const db = await openDB("halalscan-device", 1, {
    upgrade(d) {
      d.createObjectStore("scans", { keyPath: "id" });
      d.createObjectStore("meta");
    },
  });
  await db.put("scans", record("old", "rice, salt"));
  await db.put("meta", true, "legacy-migrated");
  db.close();
  const [p] = await loadProducts();
  assert.equal(p.favorite, true);
  assert.equal(selected(p).image, null);
  assert.equal((await listScans())[0].productId, p.id);
  await clearScanStorage();
  assert.equal((await loadProducts()).length, 1);
  assert.equal((await listScans()).length, 0);
  await clearScanStorage(true);
  assert.equal((await loadProducts()).length, 0);
});
test("backup merges conflicts atomically and never reselects an older list", async () => {
  await deleteDB("halalscan-device");
  await loadProducts();
  const first = record("first", "سكر، ماء");
  await saveScan(first);
  const productId = await saveProduct(first);
  const updated = {
    ...record("new", "سكر، ماء، جيلاتين"),
    date: "2026-12-15T11:30:00Z",
  };
  await saveScan(updated);
  await saveProduct(updated, productId);
  const [p] = await loadProducts();
  assert.equal(p.versions.length, 2);
  const backup = exportLibrary([p]);
  assert.ok(!backup.includes("data:image"));
  assert.deepEqual(
    parseBackup(backup)[0].versions.map((v) => v.ingredients),
    [updated.ingredients, first.ingredients],
  );
  const conflict = withVersion(undefined, record("first", "pork fat"));
  conflict.id = productId;
  const incoming = parseBackup(exportLibrary([conflict]));
  await importLibrary(incoming);
  await importLibrary(incoming);
  const [restored] = await loadProducts();
  assert.equal(restored.versions.length, 3);
  assert.equal(selected(restored).id, "new");
  assert.equal(new Set(restored.versions.map((v) => v.id)).size, 3);
  assert.throws(() => parseBackup(backup.slice(0, -3)));
  assert.throws(() =>
    parseBackup(backup.replace('"version":1', '"version":2')),
  );
  assert.throws(() =>
    parseBackup(backup.replace('"current":"new"', '"current":"absent"')),
  );
  await assert.rejects(
    importLibrary([
      { ...p, id: "not-committed" },
      { ...p, id: undefined! },
    ]),
  );
  assert.deepEqual(await loadProducts(), [restored]);
});
test("only ingredient changes produce a recipe difference", () => {
  assert.deepEqual(changes("milk, salt", " Salt ;  MILK "), {
    added: [],
    removed: [],
  });
  assert.deepEqual(changes("milk, salt", "milk, gelatin"), {
    added: ["gelatin"],
    removed: ["salt"],
  });
});
test("a lookup-only request never performs external ingredient classification", async () => {
  const original = globalThis.fetch,
    urls: string[] = [];
  try {
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return Response.json({
        status: 1,
        product: { product_name: "Sample", ingredients_text_ar: "سكر، ملح" },
      });
    };
    const data = await analyzePayload({
      lookupOnly: true,
      barcode: "3017620422003",
    });
    assert.equal(data.product.ingredients, "سكر، ملح");
    assert.equal(data.final_verdict, undefined);
    assert.equal(urls.length, 1);
    assert.match(urls[0], /openfoodfacts/);
  } finally {
    globalThis.fetch = original;
  }
});
