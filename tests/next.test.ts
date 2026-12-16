import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyRelease, alertsFor, type Release } from "../src/lib/catalog";
import { restore, seal, unseal, pick, options } from "../src/lib/vault";
import { selected, loadProducts, withVersion } from "../src/lib/products";
import { listScans } from "../src/lib/scanStorage";
import { runLocalAnalysis } from "../src/utils/systemIntegration";
const r = runLocalAnalysis("Biscuits", "sugar, salt");
const scan = {
  id: "one",
  date: "2026-01-01",
  name: "Biscuits",
  barcode: "",
  brand: "local",
  ingredients: "sugar, salt",
  image: null,
  verdict: r.finalVerdict,
  reason: r.reason,
  recommendation: r.recommendation,
  flagged_ingredients: r.flagged_ingredients,
  ingredient_results: r.ingredient_results,
  confidence: 0,
};
const p = { ...withVersion(undefined, scan), note: "private", variant: "a" };
test("encrypted export, authentication, selection, merge and rollback", async () => {
  const password = "sample test password";
  const a = pick(
    [p],
    [scan],
    { language: "Arabic", isDarkMode: true },
    { ...options, history: true },
  );
  const file = await seal(a, password);
  assert.equal((await file.text()).includes("Biscuits"), false);
  await assert.rejects(unseal(file, password + "x"));
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[55] ^= 2;
  await assert.rejects(unseal(new Blob([bytes]), password));
  const decoded = await unseal(file, password);
  const copy = pick([p], [scan], a.preferences!, {
    ...options,
    notes: false,
    preferences: false,
  });
  assert.equal(copy.history.length, 0);
  assert.equal(copy.products[0].note, undefined);
  assert.equal(copy.preferences, undefined);
  await restore(decoded);
  await restore(decoded);
  assert.equal((await listScans()).length, 1);
  const products = await loadProducts();
  assert.equal(products.length, 1);
  assert.equal(products[0].note, "private");
  await assert.rejects(
    restore({
      products: [{ ...p, id: "pending" }],
      history: [{ ...scan, id: undefined as any }],
    }),
  );
  assert.equal((await loadProducts()).length, 1);
});
test("new check date does not create recipe, recipe alert preserves selection", () => {
  const saved = withVersion(p, { ...scan, date: "2026-02-02", id: "two" });
  assert.equal(saved.checked, "2026-02-02");
  assert.equal(saved.versions.length, 1);
  const release = {
    entries: [{ id: "a", ingredients: "salt, gelatin", certificates: [] }],
  } as Release;
  const ids = alertsFor(saved, release);
  assert.equal(ids.length, 1);
  assert.match(ids[0].message, /gelatin/);
  assert.deepEqual(alertsFor(saved, release), ids);
  assert.equal(selected(saved).ingredients, scan.ingredients);
});
test("catalog requires pinned key, newer version and supported format", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const key = Buffer.from(
    await crypto.subtle.exportKey("spki", pair.publicKey),
  ).toString("base64");
  async function sign(minClient: number) {
    const payload = JSON.stringify({
      version: 3,
      minClient,
      entries: [],
      date: "2026-12-16",
    });
    const signature = Buffer.from(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        new TextEncoder().encode(payload),
      ),
    ).toString("base64");
    return { payload, signature };
  }
  const env = await sign(1);
  assert.equal((await verifyRelease(env, key)).version, 3);
  await assert.rejects(verifyRelease(env, key, 3));
  await assert.rejects(
    verifyRelease({ ...env, payload: env.payload + " " }, key),
  );
  await assert.rejects(verifyRelease(await sign(2), key));
});
