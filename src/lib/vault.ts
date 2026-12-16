import { parseBackup, selected, mergeProduct, type Product } from "./products";
import { openScanDatabase } from "./scanStorage";
import type { ScanRecord } from "../types";
const header = new TextEncoder().encode("HalalScan2");
const limit = 50_000_000;
export const options = {
  products: true,
  versions: true,
  favorites: true,
  notes: true,
  certificates: true,
  photos: false,
  history: false,
  preferences: true,
};
export type Contents = typeof options;
type Preferences = { language: string; isDarkMode: boolean };
export type Archive = {
  products: Product[];
  history: ScanRecord[];
  preferences?: Preferences;
};

export function pick(
  products: Product[],
  history: ScanRecord[],
  prefs: Preferences,
  include: Contents,
): Archive {
  return {
    products: include.products
      ? products.map((p) => ({
          id: p.id,
          current: p.current,
          checked: p.checked,
          variant: p.variant,
          versions: include.versions ? p.versions : [selected(p)],
          favorite: include.favorites && p.favorite,
          note: include.notes ? p.note : undefined,
          photo: include.photos ? p.photo : undefined,
          certificates: include.certificates ? p.certificates : undefined,
        }))
      : [],
    history: include.history
      ? history.map((s) => ({
          ...s,
          image: null,
          architectureDetails: undefined,
          rubric_evidence: undefined,
          productId: include.products ? s.productId : undefined,
        }))
      : [],
    preferences: include.preferences
      ? { language: prefs.language, isDarkMode: prefs.isDarkMode }
      : undefined,
  };
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 10) throw Error("Use at least 10 characters.");
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(data: Archive, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12)),
    body = new TextEncoder().encode(JSON.stringify(data));
  if (body.length + 54 > limit)
    throw Error("Backup exceeds 50 MB. Try excluding photos.");
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: header },
    await key(password, salt),
    body,
  );
  return new Blob([header, salt, iv, bytes], {
    type: "application/octet-stream",
  });
}
export async function unseal(blob: Blob, password: string): Promise<Archive> {
  if (blob.size > limit || blob.size < 54) throw Error("Invalid size");
  const raw = new Uint8Array(await blob.arrayBuffer());
  if (!header.every((v, i) => raw[i] === v)) throw Error("Invalid format");
  const body = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(26, 38), additionalData: header },
    await key(password, raw.slice(10, 26)),
    raw.slice(38),
  );
  const { products, history, preferences } = JSON.parse(
    new TextDecoder().decode(body),
  );
  const verify = (items: Product[]) =>
    parseBackup(
      JSON.stringify({ format: "HalalScan", version: 1, products: items }),
    );
  if (
    preferences &&
    (!["English", "Tagalog", "Arabic", "Cebuano"].includes(
      preferences.language,
    ) ||
      typeof preferences.isDarkMode !== "boolean")
  )
    throw Error("Invalid preferences");
  const scans = verify(
    history.map((s: ScanRecord) => ({
      id: s.id,
      current: s.id,
      favorite: false,
      versions: [{ ...s, ingredient_results: s.ingredient_results || [] }],
    })),
  );
  return {
    products: verify(products),
    history: scans.map((p, i) => ({
      ...selected(p),
      productId:
        typeof history[i].productId === "string"
          ? history[i].productId
          : undefined,
    })),
    preferences,
  };
}
export async function restore(data: Archive) {
  const db = await openScanDatabase();
  try {
    const tx = db.transaction(["products", "scans"], "readwrite");
    try {
      const products = tx.objectStore("products"),
        scans = tx.objectStore("scans");
      for (const p of data.products) {
        const current = await products.get(p.id);
        const merged = mergeProduct(current, p);
        const certificates = Array.from(
          new Map(
            [...(current?.certificates || []), ...(p.certificates || [])].map(
              (c) => [JSON.stringify(c), c],
            ),
          ).values(),
        );
        await products.put({ ...p, ...merged, certificates });
      }
      for (const scan of data.history)
        if (!(await scans.getKey(scan.id))) await scans.add(scan);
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
