import { openDB } from "idb";
import { create } from "zustand";
import { Capacitor } from "@capacitor/core";
import { Network } from "@capacitor/network";
import {
  CANONICAL_RULES,
  type CanonicalRule,
} from "../utils/canonicalKnowledgeBase";
import { runLocalAnalysis } from "../utils/systemIntegration";
import { selected, changes, type Product } from "./products";

export type Certificate = {
  issuer: string;
  reference: string;
  checked: string;
  expires: string;
  status: string;
  source: string;
};
export type Entry = {
  id: string;
  name: string;
  brand: string;
  market: string;
  size: string;
  manufacturer: string;
  codes: string[];
  ingredients: string;
  observed: string;
  source: string;
  certificates: Certificate[];
};
export type Release = {
  version: number;
  minClient: number;
  date: string;
  entries: Entry[];
  rules?: CanonicalRule[];
};
const delMonte = "https://delmontekitchenomics.com/del-monte/";
const starter: Entry[] = [
  [
    "Del Monte",
    "Original Blend Ketchup",
    delMonte,
    "Water, sugar, fruit syrup, tomato paste, vinegar, modified starch, iodized salt, spices, natural flavor",
  ],
  ["Del Monte", "Sweet Blend Ketchup", delMonte, ""],
  ["Nestlé", "MILO", "https://www.nestle.com.ph/brands/allbrands/milo", ""],
  [
    "Nestlé",
    "Bear Brand Fortified",
    "https://www.nestle.com.ph/brands/allbrands/bear-brand-fortified-powdered-milk-drinks",
    "",
  ],
].map(([brand, name, source, ingredients], i) => ({
  brand,
  name,
  source,
  ingredients,
  id: "ph-starter-" + i,
  market: "PH",
  codes: [],
  manufacturer: brand,
  size: "",
  observed: "2026-12-16",
  certificates: [],
}));
const initial: Release = {
  version: 0,
  minClient: 1,
  date: "2026-12-16",
  entries: starter,
};
const originalRules = [...CANONICAL_RULES];
const env: Partial<ImportMetaEnv> = import.meta.env || {};
export const server = env.VITE_SUPABASE_URL,
  anon = env.VITE_SUPABASE_ANON_KEY;
const pinned = env.VITE_CATALOG_PUBLIC_KEY;
const decode = (s: string) =>
  Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
export async function verifyRelease(
  envelope: { payload: string; signature: string },
  publicKey: string,
  previous = 0,
) {
  const key = await crypto.subtle.importKey(
    "spki",
    decode(publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decode(envelope.signature),
      new TextEncoder().encode(envelope.payload),
    ))
  )
    throw Error("Invalid signature");
  const r: Release = JSON.parse(envelope.payload);
  if (
    !Number.isSafeInteger(r.version) ||
    r.version <= previous ||
    r.minClient !== 1 ||
    !Array.isArray(r.entries) ||
    new Set(r.entries.map((e) => e.id)).size !== r.entries.length
  )
    throw Error("Incompatible release");
  for (const e of r.entries) {
    if (
      ![
        e.id,
        e.brand,
        e.name,
        e.market,
        e.size,
        e.manufacturer,
        e.ingredients,
        e.source,
        e.observed,
        ...e.codes,
      ].every((s) => typeof s === "string" && s.length <= 10000) ||
      !Array.isArray(e.certificates) ||
      !e.certificates.every((c) =>
        [c.issuer, c.reference, c.checked, c.status, c.source].every(
          (v) => typeof v === "string",
        ),
      )
    )
      throw Error("Invalid entry");
  }
  if (
    r.rules &&
    (!Array.isArray(r.rules) ||
      r.rules.length > 2000 ||
      !r.rules.length ||
      r.rules.some(
        (x) =>
          ![x.id, x.source, x.reason, x.category, x.title].every(
            (s) => typeof s === "string",
          ) ||
          ![...x.keywords, ...x.e_numbers].every(
            (v) => typeof v === "string" && v.length > 0 && v.length <= 160,
          ),
      ) ||
      !r.rules.every(
        (x) =>
          Array.isArray(x.keywords) &&
          Array.isArray(x.e_numbers) &&
          ["HALAL", "HARAM", "DOUBTFUL", "INFO", "UNKNOWN"].includes(x.status),
      ) ||
      originalRules.some(
        (x) =>
          x.status === "HARAM" &&
          !r.rules!.some(
            (y) =>
              y.id === x.id &&
              y.status === "HARAM" &&
              x.keywords.every((term) => y.keywords.includes(term)) &&
              x.e_numbers.every((term) => y.e_numbers.includes(term)),
          ),
      ))
  )
    throw Error("Invalid rules");
  return r;
}
export const useCatalog = create<{
  release: Release;
  message: string;
  busy: boolean;
}>(() => ({ release: initial, message: "", busy: false }));
const database = () =>
  openDB("halalscan-public", 1, {
    upgrade(db) {
      db.createObjectStore("data");
    },
  });
function apply(release: Release) {
  CANONICAL_RULES.splice(
    0,
    CANONICAL_RULES.length,
    ...(release.rules || originalRules),
  );
  useCatalog.setState({ release, message: "" });
}
async function connection() {
  if (Capacitor.isNativePlatform())
    return (await Network.getStatus()).connectionType;
  const c = (navigator as any).connection;
  return c?.saveData ? "metered" : c?.type || "unknown";
}
export async function refresh(manual = false) {
  if (!server || !anon || !pinned) {
    useCatalog.setState({
      message:
        "Starter directory installed. The signed catalog service is not configured.",
    });
    return;
  }
  if (useCatalog.getState().busy) return;
  useCatalog.setState({ busy: true });
  let stop = () => {};
  try {
    const wifi = (await connection()) === "wifi";
    if (
      !wifi &&
      (!manual ||
        !confirm(
          "Wi-Fi could not be confirmed. Download public updates using this connection?",
        ))
    )
      return;
    const controller = new AbortController();
    const handle = await Network.addListener("networkStatusChange", (s) => {
      if (wifi && s.connectionType !== "wifi") controller.abort();
    });
    stop = () => void handle.remove();
    const read = async (query: string) => {
      const response = await fetch(server + "/rest/v1/releases?" + query, {
        headers: { apikey: anon },
        signal: controller.signal,
      });
      if (!response.ok) throw Error();
      return (await response.json())[0];
    };
    const current = useCatalog.getState().release.version;
    const next = await read(
      "select=version,bytes:manifest->bytes&order=version.desc&limit=1",
    );
    if (!next || next.version <= current) {
      useCatalog.setState({ message: "No newer release available." });
      return;
    }
    if (next.bytes > 25e6 || !Number.isSafeInteger(next.version)) throw Error();
    if (
      manual &&
      !confirm(
        "Install public release " +
          next.version +
          " · " +
          Math.ceil(next.bytes / 1024) +
          " KB?",
      )
    )
      return;
    const { manifest } = await read(
      "select=manifest&version=eq." + next.version,
    );
    if (wifi && (await connection()) !== "wifi")
      throw Error("Connection changed");
    const release = await verifyRelease(manifest, pinned, current);
    if (release.version !== next.version) throw Error();
    const db = await database();
    try {
      const tx = db.transaction("data", "readwrite"),
        old = await tx.store.get("active");
      if (old && JSON.parse(old.payload).version >= next.version)
        throw Error("Already updated");
      if (old) await tx.store.put(old, "previous");
      await tx.store.put(manifest, "active");
      await tx.done;
      apply(release);
    } finally {
      db.close();
    }
  } catch {
    useCatalog.setState({
      message: "Update failed. Your previous data is still available.",
    });
  } finally {
    stop();
    useCatalog.setState({ busy: false });
  }
}
let initialized: Promise<void>;
export function startCatalog() {
  return (initialized ??= (async () => {
    if (!pinned) return;
    const db = await database();
    try {
      for (const k of ["active", "previous"]) {
        const manifest = await db.get("data", k);
        if (manifest)
          try {
            apply(await verifyRelease(manifest, pinned));
            break;
          } catch {
            continue;
          }
      }
    } finally {
      db.close();
    }
    void refresh();
    window.addEventListener("online", () => void refresh());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void refresh();
    });
  })());
}
export function expiry(date: string) {
  if (!date) return "";
  const days = Math.ceil(
    (Date.parse(date + "T23:59:59Z") - Date.now()) / 86400000,
  );
  return days <= 0
    ? "Expired"
    : days <= 1
      ? "Expires within a day"
      : days <= 7
        ? "Expires within a week"
        : days <= 30
          ? "Expires within 30 days"
          : "";
}
export function alertsFor(p: Product, release: Release) {
  const s = selected(p),
    newResult = runLocalAnalysis(s.name, s.ingredients),
    messages: string[] = [];
  if (
    s.verdict !== newResult.finalVerdict ||
    s.flagged_ingredients.join("|") !== newResult.flagged_ingredients.join("|")
  )
    messages.push(
      "Screening changed · " +
        (newResult.flagged_ingredients.join(", ") || "Review updated findings"),
    );
  const entry = release.entries.find((e) => e.id === p.variant);
  if (!entry && p.variant && !p.variant.startsWith("ph-starter-"))
    messages.push(
      "Catalog entry no longer available · Check the current package",
    );
  if (entry?.ingredients) {
    const diff = changes(s.ingredients, entry.ingredients);
    if (diff.added.length || diff.removed.length)
      messages.push(
        "Recipe may have changed · " +
          [
            ...diff.added.map((x) => "+ " + x),
            ...diff.removed.map((x) => "− " + x),
          ].join(", "),
      );
  }
  for (const cert of [
    ...(entry?.certificates || []),
    ...(p.certificates || []),
  ]) {
    const status =
      cert.status === "withdrawn" ? "Withdrawn" : expiry(cert.expires);
    if (status)
      messages.push(cert.issuer + " · " + cert.reference + " · " + status);
  }
  return [...new Set(messages)].map((message) => ({
    id: JSON.stringify([p.id, s.id, message]),
    message,
    product: p,
  }));
}
