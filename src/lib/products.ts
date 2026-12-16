import type { ScanRecord } from "../types";
import { openScanDatabase } from "./scanStorage";
import {
  normalizeEvidence,
  splitIngredients,
  decideVerdict,
} from "../../shared/verdict";

export interface Product {
  checked?: string;
  note?: string;
  photo?: string;
  variant?: string;
  certificates?: {
    issuer: string;
    reference: string;
    checked: string;
    expires: string;
    status: string;
  }[];
  id: string;
  favorite: boolean;
  current: string;
  versions: ScanRecord[];
}
export const selected = (product: Product) =>
  product.versions.find((v) => v.id === product.current)!;
const byDate = (a: ScanRecord, b: ScanRecord) => b.date.localeCompare(a.date);
export function changes(before: string, after: string) {
  const parse = (text: string) =>
    new Map(
      splitIngredients(text).map((term) => [
        normalizeEvidence(term).replace(/\s+/g, " "),
        term,
      ]),
    );
  const prev = parse(before),
    next = parse(after);
  return {
    added: [...next].filter(([k]) => !prev.has(k)).map(([, v]) => v),
    removed: [...prev].filter(([k]) => !next.has(k)).map(([, v]) => v),
  };
}
function snapshot(scan: ScanRecord, productId: string): ScanRecord {
  const {
    id,
    name,
    barcode,
    brand,
    date,
    ingredients,
    verdict,
    reason,
    recommendation,
    ingredient_results,
    flagged_ingredients,
    evidenceMode,
    policyVersion,
    inputSource,
  } = scan;
  return {
    id,
    name,
    barcode,
    brand,
    date,
    ingredients,
    verdict,
    reason,
    recommendation,
    ingredient_results,
    flagged_ingredients,
    evidenceMode,
    policyVersion,
    inputSource,
    variant: typeof scan.variant === "string" ? scan.variant : undefined,
    image: null,
    productId,
    confidence: 0,
  };
}
export function withVersion(
  original: Product | undefined,
  scan: ScanRecord,
  favorite?: boolean,
): Product {
  const id = original?.id || crypto.randomUUID();
  const version = snapshot(scan, id);
  const versions = original?.versions || [];
  const previous = original && selected(original);
  if (previous) {
    const { added, removed } = changes(previous.ingredients, scan.ingredients);
    if (
      !added.length &&
      !removed.length &&
      previous.brand === scan.brand &&
      previous.name === scan.name &&
      previous.barcode === scan.barcode &&
      normalizeEvidence(previous.ingredients) ===
        normalizeEvidence(scan.ingredients)
    )
      return {
        ...original,
        checked: scan.date,
        favorite: favorite ?? original.favorite,
      };
  }
  return {
    ...original,
    id,
    variant: scan.variant || original?.variant,
    checked: scan.date,
    favorite: favorite ?? original?.favorite ?? !!scan.favorite,
    current: version.id,
    versions: [version, ...versions.filter((v) => v.id !== version.id)].sort(
      byDate,
    ),
  };
}
export async function loadProducts() {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction(["products", "scans", "meta"], "readwrite");
    const products = tx.objectStore("products"),
      meta = tx.objectStore("meta");
    if (!(await meta.get("products-migrated"))) {
      for (const scan of await tx.objectStore("scans").getAll()) {
        if (!scan.favorite) continue;
        const product = withVersion(undefined, scan, true);
        await products.add(product);
        await tx.objectStore("scans").put({ ...scan, productId: product.id });
      }
      await meta.put(true, "products-migrated");
    }
    const all = await products.getAll();
    await tx.done;
    return all.sort((a, b) => byDate(selected(a), selected(b)));
  } finally {
    db.close();
  }
}
export async function saveProduct(
  scan: ScanRecord,
  target?: string,
  favorite?: boolean,
) {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction(["products", "scans"], "readwrite");
    const items = tx.objectStore("products"),
      history = tx.objectStore("scans");
    const saved = await history.get(scan.id);
    const original = target ? await items.get(target) : undefined;
    if (target && !original) throw new Error("Product removed");
    const product = withVersion(original, scan, favorite);
    await items.put(product);
    if (saved)
      await history.put({
        ...saved,
        productId: product.id,
        favorite: product.favorite,
      });
    await tx.done;
    return product.id;
  } finally {
    db.close();
  }
}
export async function modifyProduct(
  id: string,
  action: "delete" | "star" | "select",
  versionId?: string,
) {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction(["products", "scans"], "readwrite"),
      items = tx.objectStore("products");
    const product = await items.get(id);
    if (!product) throw new Error("Missing product");
    if (action === "delete") await items.delete(id);
    else {
      if (action === "star") product.favorite = !product.favorite;
      if (
        action === "select" &&
        versionId &&
        product.versions.some((v) => v.id === versionId)
      )
        product.current = versionId;
      await items.put(product);
    }
    const scans = tx.objectStore("scans");
    for (const scan of await scans.getAll())
      if (scan.productId === id)
        await scans.put({
          ...scan,
          productId: action === "delete" ? undefined : id,
          favorite: action !== "delete" && product.favorite,
        });
    await tx.done;
  } finally {
    db.close();
  }
}

export const exportLibrary = (products: Product[]) =>
  JSON.stringify({
    format: "HalalScan",
    version: 1,
    products: products.map(({ id, versions, current, favorite }) => ({
      id,
      versions,
      current,
      favorite,
    })),
  });
const string = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 10000;
function extras(p: Product) {
  const result: Partial<Product> = {};
  for (const k of ["note", "checked", "variant"] as const)
    if (string(p[k])) result[k] = p[k];
  if (
    typeof p.photo === "string" &&
    p.photo.length < 5000000 &&
    /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(p.photo)
  )
    result.photo = p.photo;
  if (Array.isArray(p.certificates))
    result.certificates = p.certificates.map(
      ({ issuer, reference, checked, expires, status }) => {
        if (![issuer, reference, checked, expires, status].every(string))
          throw Error("Bad reference");
        return { issuer, reference, checked, expires, status };
      },
    );
  return result;
}
export async function editProduct(
  id: string,
  patch: Partial<Pick<Product, "note" | "certificates" | "photo" | "variant">>,
) {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction("products", "readwrite"),
      product = await tx.store.get(id);
    if (!product) throw Error("Product removed");
    await tx.store.put({ ...product, ...patch });
    await tx.done;
  } finally {
    db.close();
  }
}
const unique = (ids: string[]) =>
  ids.every((id) => string(id) && id.length > 0) &&
  new Set(ids).size === ids.length;
export function parseBackup(text: string): Product[] {
  const raw = JSON.parse(text);
  const invalid = () => {
    throw new Error("Invalid backup");
  };
  if (
    raw?.format !== "HalalScan" ||
    raw.version !== 1 ||
    !Array.isArray(raw.products) ||
    !unique(raw.products.map((p: Product) => p.id))
  )
    invalid();
  return raw.products.map((p: Product) => {
    if (
      !Array.isArray(p.versions) ||
      !unique(p.versions.map((v) => v.id)) ||
      !selected(p) ||
      typeof p.favorite !== "boolean"
    )
      invalid();
    const versions = p.versions.map((v) => {
      if (
        ![
          v.name,
          v.date,
          v.ingredients,
          v.barcode,
          v.brand,
          v.reason,
          v.recommendation,
        ].every(string) ||
        (v.date !== "" && !Number.isFinite(Date.parse(v.date))) ||
        !["NON-COMPLIANT", "REQUIRES REVIEW", "HALAL COMPLIANT"].includes(
          v.verdict,
        ) ||
        !Array.isArray(v.flagged_ingredients) ||
        !v.flagged_ingredients.every(string) ||
        !Array.isArray(v.ingredient_results) ||
        !v.ingredient_results.every(
          (r) =>
            string(r.ingredient) &&
            string(r.status) &&
            (r.reason == null || string(r.reason)) &&
            (r.source == null || string(r.source)) &&
            (r.matched_rules == null ||
              (Array.isArray(r.matched_rules) &&
                r.matched_rules.every(
                  (m) => string(m.id) && string(m.status) && string(m.source),
                ))),
        ) ||
        (v.inputSource != null && !string(v.inputSource)) ||
        (v.policyVersion != null && !Number.isInteger(v.policyVersion))
      )
        invalid();
      const verified = decideVerdict(v.ingredients, v.ingredient_results!);
      if (v.verdict === "HALAL COMPLIANT" && verified !== "HALAL COMPLIANT") {
        if ((v.policyVersion || 0) < 4)
          return snapshot(
            {
              ...v,
              verdict: "REQUIRES REVIEW",
              reason: "Older label needs review.",
            },
            p.id,
          );
        invalid();
      }
      return snapshot(v, p.id);
    });
    return {
      ...extras(p),
      id: p.id,
      current: p.current,
      favorite: p.favorite,
      versions: versions.sort(byDate),
    };
  });
}
export function mergeProduct(
  local: Product | undefined,
  incoming: Product,
): Product {
  if (!local) return incoming;
  const versions = [...local.versions];
  for (const entry of incoming.versions) {
    if (
      versions.some(
        (v) =>
          v.ingredients === entry.ingredients &&
          v.date === entry.date &&
          v.verdict === entry.verdict &&
          v.policyVersion === entry.policyVersion,
      )
    )
      continue;
    versions.push(
      versions.some((v) => v.id === entry.id)
        ? { ...entry, id: crypto.randomUUID() }
        : entry,
    );
  }
  return { ...local, versions: versions.sort(byDate) };
}
export async function importLibrary(incoming: Product[]) {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction("products", "readwrite");
    try {
      for (const p of incoming)
        await tx.store.put(mergeProduct(await tx.store.get(p.id), p));
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {}
      await tx.done.catch(() => {});
      throw error;
    }
  } finally {
    db.close();
  }
}
