import { useEffect, useState, useRef } from "react";
import { Download, Trash2, CheckCircle2 } from "lucide-react";
import {
  bundled,
  installedPacks,
  installPack,
  removePack,
  packs,
} from "../utils/localOcr";

import { useCopy } from "../utils/copy";
export function Downloads() {
  const c = useCopy();

  const [ready, setReady] = useState<string[]>([]),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(false),
    [progress, setProgress] = useState(0);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    installedPacks()
      .then(setReady)
      .catch(() => setError(true));
    return () => abort.current?.abort();
  }, []);
  async function change(pack: (typeof packs)[number]) {
    setBusy(pack.code);
    setError(false);
    setProgress(0);
    const request = (abort.current = new AbortController());
    try {
      if (ready.includes(pack.code)) await removePack(pack);
      else await installPack(pack, setProgress, request.signal);
      setReady(await installedPacks());
    } catch {
      if (!request.signal.aborted) setError(true);
    } finally {
      setBusy("");
    }
  }
  if (bundled)
    return (
      <section id="downloads" className="settings-section">
        <h2>{c("packs")}</h2>
        {packs.map((p) => (
          <p className="ready" key={p.code}>
            {p.name} · {c("readyOffline")}
          </p>
        ))}
      </section>
    );
  return (
    <section id="downloads" className="settings-section">
      <h2>{c("packs")}</h2>
      <p className="muted">{c("packsHelp")}</p>
      {packs.map((pack) => {
        const on = ready.includes(pack.code);
        return (
          <div className="setting-row" key={pack.code}>
            <div>
              <strong dir="auto">{pack.name}</strong> ·{" "}
              {(pack.size / 1000000).toFixed(1)} MB
              {on && (
                <div className="ready small">
                  <CheckCircle2 size={16} />
                  {c("readyOffline")}
                </div>
              )}
            </div>
            {busy === pack.code ? (
              <button
                className="btn btn-quiet"
                onClick={() => abort.current?.abort()}
              >
                {progress}% · {c("cancel")}
              </button>
            ) : (
              <button
                disabled={!!busy}
                className="btn btn-secondary"
                onClick={() => void change(pack)}
                aria-label={c(on ? "delete" : "download") + " " + pack.name}
              >
                {on ? <Trash2 size={18} /> : <Download size={18} />}
                {c(on ? "delete" : "download")}
              </button>
            )}
          </div>
        );
      })}
      {error && (
        <p className="notice notice-warning" role="alert">
          {c("packError")}
        </p>
      )}
    </section>
  );
}
