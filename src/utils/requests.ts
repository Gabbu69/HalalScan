import { Capacitor } from "@capacitor/core";
export async function fetchJson(
  url: string,
  init: RequestInit = {},
  timeout = 20000,
): Promise<any> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) controller.abort();
  init.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    if (Capacitor.isNativePlatform() && url.startsWith("/api/")) {
      const base = import.meta.env.VITE_API_ORIGIN;
      if (!base?.startsWith("https://"))
        throw new Error("Online service not configured");
      url = new URL(url, base).href;
    }
    const response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Request failed (${response.status}). Please try again.`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", abort);
  }
}
