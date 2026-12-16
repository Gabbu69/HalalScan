import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  Bell,
  ChevronRight,
  Search,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { useCopy } from "../utils/copy";
import { editProduct, selected, type Product } from "../lib/products";
import {
  useCatalog,
  alertsFor,
  refresh,
  expiry,
  type Entry,
} from "../lib/catalog";
import {
  readLabelFile,
  preparePhoto,
  validateLabelFile,
} from "../utils/scanInput";
import { Badge } from "./Badge";
import { runLocalAnalysis } from "../utils/systemIntegration";
import { Capacitor } from "@capacitor/core";
import { References } from "./FollowUp";
import { get, put } from "../lib/device";

export function Alerts() {
  const products = useAppStore((s) => s.products),
    release = useCatalog((s) => s.release),
    c = useCopy();
  const [dismissed, setDismissed] = useState<string[]>([]),
    [all, setAll] = useState(false);
  useEffect(() => {
    get("dismissed")
      .then((x) => setDismissed(x || []))
      .catch(() => {});
  }, []);
  const updates = useMemo(
    () => products.flatMap((p) => alertsFor(p, release)),
    [products, release],
  );
  const active = updates.filter((a) => !dismissed.includes(a.id));
  if (!updates.length) return null;
  return (
    <section className="panel attention">
      <div className="section-heading">
        <h2>
          <Bell className="inline" size={19} /> {c("attention")} ·{" "}
          {active.length}
        </h2>
        <button className="btn btn-quiet" onClick={() => setAll(!all)}>
          {all ? c("back") : c("viewAll")}
        </button>
      </div>
      {(all ? updates : active.slice(0, 3)).map(({ id, message, product }) => (
        <div key={id} className="setting-row">
          <Link to={"/products/" + encodeURIComponent(product.id)}>
            <strong>
              {selected(product).name}{" "}
              <ChevronRight className="inline" size={16} />
            </strong>
            <p>{message}</p>
          </Link>
          {!dismissed.includes(id) && (
            <button
              className="btn btn-quiet"
              onClick={async () => {
                const ids = [...dismissed, id];
                setDismissed(ids);
                await put("dismissed", ids);
              }}
            >
              {c("dismiss")}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
export function Updates() {
  const { release, busy, message } = useCatalog(),
    c = useCopy();
  return (
    <section className="settings-section">
      <h2>{c("updates")}</h2>
      <p>
        {release.version
          ? "Release " + release.version
          : "Philippines · Starter"}{" "}
        · {release.entries.length} records · {release.date}
      </p>
      <p className="muted">
        Automatic on Wi-Fi. Mobile data and unknown connections need your
        permission.
      </p>
      <button
        disabled={busy}
        className="btn btn-secondary spaced"
        onClick={() => refresh(true)}
      >
        <RefreshCw size={17} />
        {busy ? c("checking") : c("update")}
      </button>
      <p role="status">{message}</p>
      <Link className="btn btn-quiet" to="/catalog">
        {c("catalog")}
      </Link>
      <Link className="btn btn-quiet" to="/community">
        {c("community")}
      </Link>
    </section>
  );
}
export function EntryCard({ entry: e }: { entry: Entry }) {
  const navigate = useNavigate(),
    c = useCopy(),
    location = useLocation();
  return (
    <article className="panel stack">
      <p className="eyebrow">
        {e.market} · {e.brand} {e.size}
      </p>
      <h2>{e.name}</h2>
      <p>{e.ingredients || "Check the ingredient list on your package."}</p>
      <p className="small muted">
        {e.manufacturer} {e.codes.length ? " · " + e.codes.join(" · ") : ""} ·{" "}
        {e.observed}
      </p>
      {e.source.startsWith("https://") && (
        <a
          className="text-link"
          href={e.source}
          rel="noreferrer"
          target="_blank"
        >
          {c("sources")} ↗
        </a>
      )}
      {e.certificates.map((cert) => (
        <div className="notice" key={cert.issuer + cert.reference}>
          <ShieldCheck />
          <p>
            {cert.issuer} · {cert.reference} ·{" "}
            {cert.status === "matched" && expiry(cert.expires) === "Expired"
              ? "Expired"
              : cert.status}{" "}
            · {cert.checked} {cert.expires && " / " + cert.expires}{" "}
            {expiry(cert.expires)}
            <br />
            Historical issuer check. Confirm current scope with the issuer.{" "}
            {cert.source.startsWith("https://") && (
              <a target="_blank" rel="noreferrer" href={cert.source}>
                Source ↗
              </a>
            )}
          </p>
        </div>
      ))}
      <button
        className="btn btn-secondary"
        onClick={() => {
          const state = useAppStore.getState();
          if (state.draft?.text && !confirm(c("replaceDraft"))) return;
          state.setDraft({
            id: crypto.randomUUID(),
            mode: "text",
            name: e.name,
            brand: e.brand,
            barcode: e.codes.includes(state.draft?.barcode || "")
              ? state.draft?.barcode
              : e.codes[0] || "",
            text: e.ingredients,
            inputSource: "catalog",
            variant: e.id,
          });
          if (location.pathname === "/scanner")
            window.location.assign("/scanner?mode=text");
          else navigate("/scanner?mode=text");
        }}
      >
        {c("checkVariant")} <ChevronRight size={16} />
      </button>
    </article>
  );
}
export function Catalog() {
  const [q, setQ] = useState(""),
    release = useCatalog((s) => s.release),
    c = useCopy();
  const results = release.entries.filter((e) =>
    [
      e.brand,
      e.manufacturer,
      e.name,
      e.size,
      e.market,
      e.ingredients,
      ...e.codes,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase().trim()),
  );
  return (
    <div className="page stack">
      <div className="section-heading">
        <h1>{c("catalog")}</h1>
        <Link className="btn btn-secondary" to="/community">
          {c("community")}
        </Link>
      </div>
      <p>
        Philippines · {release.date} ·{" "}
        {release.version ? "Downloaded records" : "Starter directory"} · Compare
        the exact package before saving.
      </p>
      <label className="input actions">
        <Search size={18} />
        <input
          style={{ flex: 1, minWidth: 0 }}
          placeholder={c("searchCatalog")}
          aria-label={c("searchCatalog")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="catalog-grid">
        {results.slice(0, 40).map((e) => (
          <EntryCard key={e.id} entry={e} />
        ))}
      </div>
      {!results.length && <p>{c("noMatches")}</p>}
      {results.length > 40 && (
        <p>Showing 40 of {results.length}. Refine your search.</p>
      )}
    </div>
  );
}
export function ProductExtras({ product: p }: { product: Product }) {
  const release = useCatalog((s) => s.release),
    s = selected(p),
    update = useAppStore((s) => s.updateLibrary),
    c = useCopy();
  const [note, setNote] = useState(p.note || ""),
    [message, setMessage] = useState("");
  const entry = release.entries.find((e) => e.id === p.variant);
  const possible = release.entries.filter(
    (e) => e.codes.includes(s.barcode) && s.barcode,
  );
  async function save(patch: Parameters<typeof editProduct>[1]) {
    setMessage(
      (await update(() => editProduct(p.id, patch)))
        ? "Saved on this device."
        : "Save failed.",
    );
  }
  const current = useMemo(
    () => runLocalAnalysis(s.name, s.ingredients),
    [s, release],
  );
  return (
    <div className="stack spaced">
      {alertsFor(p, release).map((a) => (
        <p key={a.id} className="notice notice-warning">
          {a.message}
        </p>
      ))}
      {current.finalVerdict !== s.verdict && (
        <div>
          Latest screening <Badge verdict={current.finalVerdict} />
        </div>
      )}
      {possible.length > 0 && (
        <label>
          {c("checkVariant")}
          <select
            className="input"
            value={p.variant || ""}
            onChange={(e) => save({ variant: e.target.value || undefined })}
          >
            <option value="">Choose exact variant for alerts</option>
            {possible.map((e) => (
              <option key={e.id} value={e.id}>
                {e.brand} {e.name} · {e.size} · {e.market}
              </option>
            ))}
          </select>
        </label>
      )}
      {entry && (
        <details>
          <summary>
            {c("catalog")} · {entry.observed}
          </summary>
          <EntryCard entry={entry} />
        </details>
      )}
      {p.photo && <img className="photo-preview" src={p.photo} alt={s.name} />}
      <details className="technical">
        <summary>{c("notes")}</summary>
        <label>
          {c("notes")}
          <textarea
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={3000}
          />
        </label>
        <button className="btn btn-secondary" onClick={() => save({ note })}>
          Save note
        </button>
        <label className="btn btn-quiet import-button">
          Save a product photo
          <input
            type="file"
            className="sr-only"
            accept="image/jpeg,image/png,image/webp"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                if (
                  !f.type.startsWith("image/") ||
                  !(await validateLabelFile(f))
                )
                  throw Error();
                await save({
                  photo: await preparePhoto(await readLabelFile(f)),
                });
              } catch {
                setMessage(c("invalidFile"));
              }
            }}
          />
        </label>
        {p.photo && (
          <button
            className="btn btn-quiet"
            onClick={() => save({ photo: undefined })}
          >
            Remove photo
          </button>
        )}
      </details>
      <details className="technical">
        <summary>
          {c("certificate")} · {(p.certificates || []).length}
        </summary>
        <p>{c("certHelp")}</p>
        {(p.certificates || []).map((cert, i) => (
          <p key={i}>
            {cert.issuer} · {cert.reference} · {cert.checked.slice(0, 10)} ·{" "}
            {cert.expires} {expiry(cert.expires)} · Personal reference
          </p>
        ))}
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            const cert = {
              issuer: String(f.get("issuer")),
              reference: String(f.get("reference")),
              expires: String(f.get("expires")),
              checked: new Date().toISOString(),
              status: "personal",
            };
            await save({ certificates: [cert, ...(p.certificates || [])] });
            form.reset();
          }}
        >
          <label>
            Issuer
            <input name="issuer" className="input" required maxLength={150} />
          </label>
          <label>
            Certificate reference
            <input
              name="reference"
              className="input"
              required
              maxLength={250}
            />
          </label>
          <label>
            Expiry, if known
            <input type="date" name="expires" className="input" />
          </label>
          <button className="btn btn-secondary">Save dated reference</button>
        </form>
        <References />
      </details>
      {Capacitor.isNativePlatform() && (
        <button
          className="btn btn-secondary"
          onClick={async () => {
            const { LocalNotifications: n } =
              await import("@capacitor/local-notifications");
            if ((await n.requestPermissions()).display !== "granted") {
              setMessage("Notifications disabled.");
              return;
            }
            const tasks = [
              ...(p.certificates || []),
              ...(entry?.certificates || []),
            ]
              .flatMap((x) =>
                [30, 7, 1].map((days) => {
                  const at = new Date(x.expires + "T09:00:00");
                  at.setDate(at.getDate() - days);
                  const id =
                    Array.from(p.id + x.reference + days).reduce(
                      (a, b) => (Math.imul(31, a) + b.charCodeAt(0)) | 0,
                      0,
                    ) & 0x7fffffff;
                  return {
                    id,
                    title: "Review certificate",
                    body: s.name + " · " + x.issuer + " · " + x.expires,
                    schedule: { at },
                  };
                }),
              )
              .filter((t) => t.schedule.at.getTime() > Date.now());
            if (tasks.length) await n.schedule({ notifications: tasks });
            setMessage(tasks.length + " reminders scheduled.");
          }}
        >
          Schedule expiry reminders
        </button>
      )}
      <Link
        className="btn btn-quiet"
        to="/community"
        state={{ product: s.name, barcode: s.barcode }}
      >
        {c("community")}
      </Link>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
