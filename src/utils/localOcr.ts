import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";

import { Capacitor } from "@capacitor/core";
export const bundled = Capacitor.isNativePlatform();
export const packs = [
  {
    code: "eng",
    name: "English",
    size: 4113088,
    hash: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
  },
  {
    code: "fil",
    name: "Filipino",
    size: 1841715,
    hash: "2b17f68014ab44b88b5e2334ebcd0ce0090d9af7c6fbef6fab22e0bbd9a934dd",
  },
  {
    code: "ceb",
    name: "Bisaya (Cebuano)",
    size: 716214,
    hash: "346a39de801495c93ece6656d018d7d19d298af7db42d82ebae99dfe8ee14961",
  },
  {
    code: "ara",
    name: "العربية",
    size: 1432056,
    hash: "e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729",
  },
] as const;
type Pack = (typeof packs)[number];
const key = (pack: Pack) => "/ocr/" + pack.code + ".traineddata";
const cacheName = "halalscan-ocr-8741641";
export const clearPacks = async () => {
  if ("caches" in window) await caches.delete(cacheName);
};
export const removePack = async (pack: Pack) =>
  (await caches.open(cacheName)).delete(key(pack));
export async function installedPacks() {
  if (bundled) return packs.map((p) => p.code);
  const cache = await caches.open(cacheName);
  const urls = new Set(
    (await cache.keys()).map((item) => new URL(item.url).pathname),
  );
  return packs.filter((pack) => urls.has(key(pack))).map((p) => p.code);
}

async function withReader(
  languages: string[],
  image?: string,
  signal?: AbortSignal,
  report?: (words: string[]) => void,
) {
  const { createWorker, OEM } = await import("tesseract.js");
  signal?.throwIfAborted();
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined,
    finished = false;
  let fail: (reason: unknown) => void = () => {};
  const stop = new Promise<never>((_, reject) => {
    fail = reject;
  });
  const abort = () => fail(new DOMException("Cancelled", "AbortError"));
  const timer = setTimeout(
    () => fail(new Error("Recognition timed out")),
    60000,
  );
  signal?.addEventListener("abort", abort, { once: true });
  const read = async () => {
    worker = await createWorker(languages, OEM.LSTM_ONLY, {
      workerPath,
      corePath,
      workerBlobURL: false,
      langPath: location.origin + "/ocr",
      cacheMethod: "none",
      gzip: false,
      errorHandler: fail,
    });
    if (finished) {
      await worker.terminate();
      return "";
    }
    if (!image) return "";
    const { data } = await worker.recognize(
      image,
      {},
      { text: true, blocks: true },
    );
    if (!finished && !signal?.aborted)
      report?.(
        (data.blocks || [])
          .flatMap((b) =>
            b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)),
          )
          .filter((w) => w.confidence < 75)
          .slice(0, 16)
          .map((w) => w.text),
      );
    return data.text.trim();
  };
  try {
    return await Promise.race([read(), stop]);
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    await worker?.terminate();
  }
}
export async function installPack(
  pack: Pack,
  progress: (n: number) => void,
  signal: AbortSignal,
) {
  const response = await fetch(key(pack) + "?install", {
    signal,
    cache: "no-store",
  });
  if (!response.ok || !response.body) throw new Error("Unavailable");
  const reader = response.body.getReader(),
    data = new Uint8Array(pack.size);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    data.set(value, offset);
    offset += value.length;
    progress(Math.floor((90 * offset) / pack.size));
  }
  const digest = await crypto.subtle.digest("SHA-256", data);
  if (
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("") !== pack.hash
  )
    throw new Error("Damaged pack");
  signal.throwIfAborted();
  await (await caches.open(cacheName)).put(key(pack), new Response(data));
  try {
    await withReader([pack.code], undefined, signal);
    progress(100);
  } catch (e) {
    await removePack(pack);
    throw e;
  }
}
export async function extractTextFromImage(
  image: string,
  signal?: AbortSignal,
  codes: string[] = [],
  report?: (words: string[]) => void,
) {
  if (bundled)
    return withReader(
      codes.length ? codes : packs.map((p) => p.code),
      image,
      signal,
      report,
    );
  const cache = await caches.open(cacheName);
  const langs = [];
  for (const pack of packs) {
    if (codes.length && !codes.includes(pack.code)) continue;
    const file = await cache.match(key(pack));
    if (file) langs.push(pack.code);
  }
  if (!langs.length) throw new Error("Missing language pack");
  return withReader(langs, image, signal, report);
}
