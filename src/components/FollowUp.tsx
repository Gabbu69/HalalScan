import { useEffect, useState, useRef } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, BookmarkPlus } from "lucide-react";
import { useCopy } from "../utils/copy";
import { useAppStore } from "../store/useAppStore";
import { useOnline } from "../hooks/useOnline";
import { checkTermOnline } from "../utils/systemIntegration";
import { saveProduct, selected } from "../lib/products";
import { Difference } from "../pages/Products";
import type { ScanRecord } from "../types";

// Last reviewed on 2026-12-15. A directory entry is not a product certificate.
const sources = [
  [
    "PH · DTI Philippine Accreditation Bureau",
    "directory",
    "https://pabaccreditation.dti.gov.ph/b855403c94dbe1ede38567c2928429727ad03dd6746471a411450aa2f69cdd1374a6e911b77e31d2037cdc8da1839256fe?page=1",
  ],
  ["PH · IDCP Philippines", "issuerContact", "https://www.idcphalal.org/"],
  ["MY · JAKIM Malaysia", "issuerSearch", "https://www.halal.gov.my/"],
  [
    "ID · BPJPH Indonesia",
    "issuerSearch",
    "https://bpjph.halal.go.id/cari/sertifikat",
  ],
];
export function References() {
  const c = useCopy(),
    online = useOnline();
  return (
    <details className="technical spaced">
      <summary>{c("references")}</summary>
      <p>{c("issuerHelp")}</p>
      {!online && <p className="muted">{c("offlineHelp")}</p>}
      {sources.map(([name, key, url]) => (
        <div key={name} className="issuer">
          <strong>{name}</strong>
          {online ? (
            <a
              className="btn btn-quiet"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {c(key)}
              <ExternalLink size={16} />
            </a>
          ) : (
            <span>{c(key)}</span>
          )}
        </div>
      ))}
    </details>
  );
}
export function CheckTerm({ term }: { term: string }) {
  const c = useCopy(),
    online = useOnline();
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function ask() {
    if (!confirm(c("termConsent") + "\n" + term)) return;
    const controller = (request.current = new AbortController());
    setBusy(true);
    setMessage("");
    try {
      const rows = await checkTermOnline(term, controller.signal);
      if (!controller.signal.aborted)
        setMessage(
          rows
            .map((r) =>
              r.api_status &&
              ["HALAL", "HARAM", "DOUBTFUL"].includes(r.api_status)
                ? c("externalHint") + " · " + r.api_status
                : c("noEvidence"),
            )
            .join(" · ") || c("noEvidence"),
        );
    } catch {
      if (!controller.signal.aborted) setMessage(c("noEvidence"));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div>
      {busy ? (
        <button
          className="btn btn-quiet"
          onClick={() => {
            request.current?.abort();
            setBusy(false);
          }}
        >
          {c("cancel")}
        </button>
      ) : (
        <button className="btn btn-quiet" disabled={!online} onClick={ask}>
          {c("askTerm")} <ExternalLink size={15} />
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
export function SaveLabel({ scan }: { scan: ScanRecord }) {
  const c = useCopy(),
    products = useAppStore((s) => s.products),
    update = useAppStore((s) => s.updateLibrary);
  const existing = products.find((p) =>
    p.versions.some((v) => v.id === scan.id),
  );
  const [target, setTarget] = useState(scan.productId || "");
  const [saved, setSaved] = useState("");
  const parent = products.find((p) => p.id === target);
  const [busy, setBusy] = useState(false);
  if (existing || saved)
    return (
      <Link
        className="btn btn-primary spaced"
        to={"/products/" + encodeURIComponent(existing?.id || saved)}
      >
        {c("viewProduct")} →
      </Link>
    );
  return (
    <div className="save-label">
      {products.length > 0 && (
        <label>
          {c("saveAs")}
          <select
            className="input"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">{c("newProduct")}</option>
            {products
              .filter(
                (p) =>
                  !scan.barcode ||
                  !selected(p).barcode ||
                  selected(p).barcode === scan.barcode,
              )
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {selected(p).name} ·{" "}
                  {selected(p).barcode || selected(p).brand}
                </option>
              ))}
          </select>
        </label>
      )}
      {parent && <Difference previous={selected(parent)} scan={scan} />}
      <button
        disabled={busy}
        className="btn btn-primary"
        onClick={async () => {
          if (
            parent &&
            parent.id !== scan.productId &&
            !confirm(c("checkVariant") + " · " + selected(parent).name + "?")
          )
            return;
          setBusy(true);
          let id = "";
          if (
            await update(async () => {
              id = await saveProduct(scan, parent?.id);
            })
          )
            setSaved(id);
          setBusy(false);
        }}
      >
        <BookmarkPlus size={18} />
        {c(parent ? "saveVersion" : "saveProduct")}
      </button>
    </div>
  );
}
