import Vault from "../components/Vault";
import { ProductExtras } from "../components/LibraryTools";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Star,
  Trash2,
  Download,
  Upload,
  GitCompareArrows,
  Library,
  History,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { useCopy } from "../utils/copy";
import {
  changes,
  exportLibrary,
  importLibrary,
  modifyProduct,
  parseBackup,
  selected,
  type Product,
} from "../lib/products";
import { Badge } from "../components/Badge";
import { formatDate } from "../components/SavedRow";
import type { ScanRecord } from "../types";

function Backups() {
  const c = useCopy(),
    products = useAppStore((s) => s.products),
    update = useAppStore((s) => s.updateLibrary);
  const [pending, setPending] = useState<Product[] | null>(null),
    [message, setMessage] = useState("");
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([exportLibrary(products)], { type: "application/json" }),
    );
    link.download =
      "HalalScan-" + new Date().toISOString().slice(0, 10) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  async function read(file?: File) {
    setPending(null);
    setMessage("");
    if (!file) return;
    try {
      if (file.size > 50000000) throw new Error();
      setPending(parseBackup(await file.text()));
    } catch {
      setMessage(c("badBackup"));
    }
  }
  return (
    <details className="technical spaced">
      <summary>{c("backup")}</summary>
      <p className="muted">{c("backupHelp")}</p>
      <strong>Legacy JSON · Unencrypted</strong>
      <div className="actions spaced">
        <button
          className="btn btn-secondary"
          onClick={download}
          disabled={!products.length}
        >
          <Download size={18} />
          {c("export")}
        </button>
        <label className="btn btn-secondary import-button">
          <Upload size={18} />
          {c("import")}
          <input
            className="sr-only"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              void read(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {pending && (
        <div className="notice spaced">
          <div>
            <strong>
              {pending.length} · {c("products")}
            </strong>
            <p>
              {pending
                .slice(0, 5)
                .map((p) => selected(p).name)
                .join(" · ")}
            </p>
            <p>{c("mergeHelp")}</p>
            <div className="actions">
              <button
                className="btn btn-primary"
                onClick={async () => {
                  if (await update(() => importLibrary(pending))) {
                    setPending(null);
                    setMessage(c("restored"));
                  }
                }}
              >
                {c("restore")}
              </button>
              <button
                className="btn btn-quiet"
                onClick={() => setPending(null)}
              >
                {c("cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
export function Difference({
  previous,
  scan,
}: {
  previous: ScanRecord;
  scan: ScanRecord;
}) {
  const c = useCopy(),
    diff = changes(previous.ingredients, scan.ingredients);
  return (
    <div className="diff">
      {diff.added.length > 0 && (
        <p>
          <strong>+ {c("added")} </strong>
          <bdi>{diff.added.join(", ")}</bdi>
        </p>
      )}
      {diff.removed.length > 0 && (
        <p>
          <strong>− {c("removed")} </strong>
          <bdi>{diff.removed.join(", ")}</bdi>
        </p>
      )}
      {!diff.added.length && !diff.removed.length && <p>{c("unchanged")}</p>}
    </div>
  );
}
function Label({ scan }: { scan: ScanRecord }) {
  const c = useCopy();
  return (
    <div className="label-info">
      <Badge verdict={scan.verdict} />
      <p className="small muted">
        {formatDate(scan.date)} ·{" "}
        {c(
          scan.inputSource === "barcode"
            ? "barcode"
            : scan.inputSource === "photo"
              ? "photo"
              : scan.inputSource === "text"
                ? "ingredients"
                : "historical",
        )}{" "}
        · v{scan.policyVersion || 1}
      </p>
      {scan.flagged_ingredients.length > 0 && (
        <p className="flagged-list" dir="auto">
          {scan.flagged_ingredients.join(" · ")}
        </p>
      )}
      <p dir="auto">{scan.ingredients}</p>
      <p className="small muted">
        {c("sources")} ·{" "}
        {c(scan.evidenceMode === "local-rules" ? "localRules" : "historical")}{" "}
        {scan.ingredient_results
          ?.flatMap((row) => row.matched_rules?.map((rule) => rule.id) || [])
          .filter((id, i, all) => all.indexOf(id) === i)
          .join(", ")}
      </p>
      {(scan.policyVersion || 0) < 3 && (
        <p className="notice notice-warning">{c("olderLabel")}</p>
      )}
      {scan.ingredient_results
        ?.filter((row) => row.status !== "HALAL")
        .map((row, i) => (
          <p key={i} className="small">
            <strong dir="auto">{row.ingredient}</strong> ·{" "}
            {row.reason || c("uncertainHelp")}
          </p>
        ))}
    </div>
  );
}
function ProductPage({ product: p }: { product: Product }) {
  const c = useCopy(),
    navigate = useNavigate(),
    update = useAppStore((s) => s.updateLibrary);
  const scan = selected(p);
  function edit(mode: "photo" | "text" | "barcode") {
    useAppStore.getState().setDraft({
      mode,
      id: crypto.randomUUID(),
      barcode: scan.barcode,
      brand: scan.brand,
      name: scan.name,
      text: mode === "text" ? scan.ingredients : "",
      productId: p.id,
      variant: p.variant,
      inputSource:
        mode === "text" && scan.inputSource === "photo" ? "photo" : undefined,
    });
    navigate("/scanner?mode=" + mode);
  }
  return (
    <div className="page page-narrow">
      <Link className="btn btn-quiet" to="/products">
        <ArrowLeft size={18} />
        {c("products")}
      </Link>
      <section className="panel">
        <div className="section-heading">
          <h1 dir="auto">{scan.name}</h1>
          <button
            className="icon-button"
            aria-label={c(p.favorite ? "unfavorite" : "favorite")}
            aria-pressed={p.favorite}
            onClick={() => void update(() => modifyProduct(p.id, "star"))}
          >
            <Star fill={p.favorite ? "currentColor" : "none"} />
          </button>
        </div>
        <p className="muted">
          {scan.brand} {scan.barcode}
        </p>
        <p className="small muted">
          {c("checked")} {formatDate(p.checked || scan.date)}
        </p>
        <Label scan={scan} />
        <ProductExtras key={p.id} product={p} />
        <div className="actions spaced">
          <button className="btn btn-primary" onClick={() => edit("text")}>
            {c("editLabel")}
          </button>
          <button className="btn btn-secondary" onClick={() => edit("photo")}>
            {c("photo")}
          </button>
          {scan.barcode && (
            <button className="btn btn-quiet" onClick={() => edit("barcode")}>
              {c("lookup")}
            </button>
          )}
        </div>
      </section>
      <section className="result-section">
        <h2>
          <History size={21} className="inline" /> {c("versions")} ·{" "}
          {p.versions.length}
        </h2>
        {p.versions.map((v, i) => (
          <details className="evidence-row" key={v.id} open={i === 0}>
            <summary>
              <span>
                {formatDate(v.date)}{" "}
                {v.id === p.current ? " · " + c("current") : ""}
              </span>
            </summary>
            {p.versions[i + 1] && (
              <Difference scan={v} previous={p.versions[i + 1]} />
            )}
            <Label scan={v} />
            {v.id !== p.current && (
              <button
                className="btn btn-secondary"
                onClick={() =>
                  void update(() => modifyProduct(p.id, "select", v.id))
                }
              >
                {c("selectVersion")}
              </button>
            )}
          </details>
        ))}
      </section>
      <button
        className="btn btn-danger spaced"
        onClick={async () => {
          if (
            confirm(c("deleteProduct")) &&
            (await update(() => modifyProduct(p.id, "delete")))
          )
            navigate("/products");
        }}
      >
        <Trash2 size={18} />
        {c("delete")}
      </button>
    </div>
  );
}
export default function Products() {
  const c = useCopy(),
    products = useAppStore((s) => s.products),
    ready = useAppStore((s) => s.historyReady),
    { id } = useParams();
  const [query, setQuery] = useState(""),
    [stars, setStars] = useState(false),
    [ids, setIds] = useState<string[]>([]);
  const pair = ids
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is Product => !!p);
  const error = useAppStore((s) => s.storageError);
  if (!ready)
    return (
      <div className="page" role="status">
        {error || c("saving")}
      </div>
    );
  if (id) {
    const p = products.find((p) => p.id === id);
    return p ? (
      <ProductPage product={p} />
    ) : (
      <div className="page">
        <Link to="/products">{c("products")}</Link>
        <h1>{c("expired")}</h1>
      </div>
    );
  }
  const filtered = products.filter((p) => {
    const s = selected(p);
    return (
      (!stars || p.favorite) &&
      [s.name, s.ingredients, s.brand, s.barcode]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  return (
    <div className="page page-narrow">
      <div className="page-heading">
        <h1>{c("products")}</h1>
        <p>{c("libraryHelp")}</p>
      </div>
      <Vault />
      <Backups />
      {!!products.length && (
        <div className="history-toolbar spaced">
          <input
            type="search"
            className="input"
            aria-label={c("searchSaved")}
            placeholder={c("searchSaved")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className="toggle"
            aria-pressed={stars}
            onClick={() => setStars(!stars)}
          >
            <Star size={18} />
            {c("favorites")}
          </button>
        </div>
      )}
      {pair.length > 0 && (
        <section className="panel spaced" aria-live="polite">
          <div className="section-heading">
            <h2>
              {c("compare")} · {pair.length}/2
            </h2>
            <button className="btn btn-quiet" onClick={() => setIds([])}>
              {c("cancel")}
            </button>
          </div>
          {pair.length === 2 ? (
            <div className="pair">
              {pair.map((p) => (
                <div key={p.id}>
                  <h3>{selected(p).name}</h3>
                  <Label scan={selected(p)} />
                </div>
              ))}
            </div>
          ) : (
            <p>
              {selected(pair[0]).name} · {c("anotherProduct")}
            </p>
          )}
        </section>
      )}
      {filtered.map((p) => {
        const scan = selected(p);
        return (
          <article className="saved-row" key={p.id}>
            <Link
              className="saved-link"
              to={"/products/" + encodeURIComponent(p.id)}
            >
              {p.photo && (
                <img src={p.photo} alt="" className="product-image" />
              )}
              <div className="saved-info">
                <h3>
                  {p.favorite && (
                    <Star className="inline" size={16} fill="currentColor" />
                  )}{" "}
                  {scan.name}
                </h3>
                <p>
                  {scan.barcode || scan.brand} · {formatDate(scan.date)}
                </p>
                <Badge verdict={scan.verdict} />
              </div>
              <ArrowRight size={18} />
            </Link>
            <button
              className="icon-button compare-button"
              aria-pressed={ids.includes(p.id)}
              aria-label={c("compare") + " " + scan.name}
              disabled={pair.length === 2 && !ids.includes(p.id)}
              onClick={() =>
                setIds(
                  ids.includes(p.id)
                    ? ids.filter((x) => x !== p.id)
                    : [...ids, p.id],
                )
              }
            >
              <GitCompareArrows size={19} />
            </button>
          </article>
        );
      })}
      {!filtered.length ? (
        <div className="empty-state spaced">
          <Library size={36} />
          <h2>{c(products.length ? "noMatches" : "emptyTitle")}</h2>
          <p>{c("saveHint")}</p>
          <Link className="btn btn-primary spaced" to="/scanner">
            {c("scanProduct")}
          </Link>
        </div>
      ) : (
        <p className="bottom-note">
          <GitCompareArrows size={18} />
          {c("compareHelp")}
        </p>
      )}
    </div>
  );
}
