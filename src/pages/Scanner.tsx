import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Camera,
  ScanLine,
  Type,
  Upload,
  X,
  Image as ImageIcon,
} from "lucide-react";
import type { Html5Qrcode } from "html5-qrcode";
import { useAppStore } from "../store/useAppStore";
import { useCopy } from "../utils/copy";
import { useOnline } from "../hooks/useOnline";
import {
  validBarcode,
  validateLabelFile,
  readLabelFile,
  preparePhoto,
} from "../utils/scanInput";
import { useCatalog } from "../lib/catalog";
import { EntryCard } from "../components/LibraryTools";
import { PhotoReview } from "../components/PhotoReview";
import {
  runLocalAnalysis,
  lookupBarcodeOnline,
} from "../utils/systemIntegration";
import { installedPacks, packs, extractTextFromImage } from "../utils/localOcr";
import { selected } from "../lib/products";
import { formatDate } from "../components/SavedRow";
import { fetchJson } from "../utils/requests";
import { hasUsableIngredients } from "../../shared/verdict";
export function Scanner() {
  const c = useCopy();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const online = useOnline();
  const prior = useAppStore((s) => s.draft);
  const [mode, setMode] = useState<"barcode" | "photo" | "text">(
    params.get("mode") === "barcode"
      ? "barcode"
      : params.get("mode") === "text"
        ? "text"
        : params.get("mode") === "photo"
          ? "photo"
          : prior?.mode || "barcode",
  );
  const [barcode, setBarcode] = useState(prior?.barcode || "");
  const [text, setText] = useState(prior?.text || "");
  const [name, setName] = useState(prior?.name || "");
  const products = useAppStore((s) => s.products);
  const [productId, setProductId] = useState(prior?.productId);
  const [brand, setBrand] = useState(prior?.brand || "");
  const [source, setSource] = useState(prior?.inputSource);
  const [found, setFound] = useState(
    validBarcode(prior?.barcode || "") && prior?.mode === "barcode",
  );
  const [variant, setVariant] = useState(prior?.variant);
  const release = useCatalog((s) => s.release);
  const matches = products.filter(
    (p) => selected(p).barcode === barcode && barcode,
  );
  const [confirmed, setConfirmed] = useState(false),
    [manual, setManual] = useState(barcode);
  const append = useRef(false);
  const [qr, setQr] = useState("");
  const issuer = (() => {
    try {
      const u = new URL(qr);
      if (u.protocol !== "https:" || u.username || u.password || u.port)
        return "";
      return (
        (
          {
            "www.idcphalal.org": "IDCP Philippines",
            "www.halal.gov.my": "JAKIM Malaysia",
            "bpjph.halal.go.id": "BPJPH Indonesia",
            "halal.co.th": "CICOT Thailand",
          } as Record<string, string>
        )[u.hostname] || ""
      );
    } catch {
      return "";
    }
  })();
  const [overlap, setOverlap] = useState(false);
  const [hints, setHints] = useState<string[]>([]);
  const suggested = /[\u0600-\u06ff]/.test(text)
    ? "ara"
    : /\b(sagol|asukar|tambok|ug)\b/i.test(text)
      ? "ceb"
      : /\b(sangkap|asukal|mantika|at)\b/i.test(text)
        ? "fil"
        : "";
  const [fileData, setFileData] = useState("");
  const [langs, setLangs] = useState<string[]>([]);
  const [language, setLanguage] = useState("");
  const suggest =
    langs.includes(suggested) && suggested !== language
      ? packs.find((p) => p.code === suggested)
      : undefined;
  useEffect(() => {
    installedPacks()
      .then(setLangs)
      .catch(() => setLangs([]));
  }, []);
  const [preview, setPreview] = useState<string | null>(null);
  const [review, setReview] = useState(!!prior?.text);
  const [reading, setReading] = useState(false);
  const [camera, setCamera] = useState<"off" | "starting" | "on">("off");
  const [error, setError] = useState("");
  const scanner = useRef<Html5Qrcode | null>(null);
  const session = useRef(0);
  const detected = useRef(false);
  const ocr = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const setDraft = useAppStore((s) => s.setDraft);
  const setBusy = useAppStore((s) => s.setBusy);
  const stop = async () => {
    session.current++;
    const active = scanner.current;
    scanner.current = null;
    try {
      if (active?.isScanning) await active.stop();
      active?.clear();
    } catch {
      /* track already released */
    }
    if (mounted.current) {
      setCamera("off");
      setBusy(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void stop();
      ocr.current?.abort();
      setBusy(false);
    };
  }, []);
  // Preserve reviewed text across navigation/refresh. Raw photos never enter session storage.
  useEffect(() => {
    if (text || barcode || name)
      setDraft({
        id: prior?.id || crypto.randomUUID(),
        mode,
        text,
        barcode,
        productId,
        variant,
        brand,
        inputSource: source,
        name,
      });
    else setDraft(null);
  }, [text, barcode, name, mode, productId, brand, source, variant]);
  const submitBarcode = async (value: string) => {
    const clean = value.replace(/\s/g, "");
    if (!validBarcode(clean)) {
      setError(c("invalidBarcode"));
      return;
    }
    if (detected.current || reading) return;
    detected.current = true;
    await stop();
    if (clean !== barcode && text && !confirm(c("replaceDraft"))) {
      detected.current = false;
      return;
    }
    if (clean !== barcode) {
      setProductId(undefined);
      setName("");
      setBrand("");
      setText("");
      setSource(undefined);
      setFileData("");
      setPreview(null);
    }
    if (clean !== barcode) setVariant(undefined);
    setManual(clean);
    setBarcode(clean);
    setConfirmed(false);
    setFound(true);
    setError("");
    detected.current = false;
  };
  const onlineLookup = async () => {
    if (!confirm(c("barcodeConsent") + " " + barcode)) return;
    const req = (ocr.current = new AbortController());
    setReading(true);
    setBusy(true);
    setError("");
    try {
      const hit = await lookupBarcodeOnline(barcode, req.signal);
      if (req.signal.aborted) return;
      if (!hit) {
        setError(c("unknownCode"));
        return;
      }
      if (text && !confirm(c("replaceDraft"))) return;
      setName(String(hit.name || "").slice(0, 160));
      setBrand(String(hit.brand || "").slice(0, 160));
      if (!hasUsableIngredients(hit.ingredients)) {
        setText("");
        setSource(undefined);
        setError(c("noList"));
        return;
      }
      setText(hit.ingredients);
      setMode("text");
      setProductId(undefined);
      setVariant(undefined);
      setSource("barcode");
    } catch {
      if (!req.signal.aborted) setError(c("lookupFailed"));
    } finally {
      if (!req.signal.aborted) {
        setReading(false);
        setBusy(false);
      }
    }
  };
  const start = async () => {
    if (camera !== "off") return;
    const token = ++session.current;
    setError("");
    setBusy(true);
    setQr("");
    setCamera("starting");
    detected.current = false;
    let instance: Html5Qrcode | null = null;
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats: F } =
        await import("html5-qrcode");
      if (token !== session.current || !mounted.current) return;
      instance = new Html5Qrcode("reader", {
        formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.QR_CODE],
        verbose: false,
      });
      scanner.current = instance;
      await instance.start(
        { facingMode: "environment" },
        { fps: 8, qrbox: { width: 220, height: 220 } },
        (value) => {
          if (token === session.current && !validBarcode(value)) {
            setQr(value.slice(0, 1000));
            void stop();
            return;
          }
          if (token === session.current && validBarcode(value))
            void submitBarcode(value);
        },
        () => {},
      );
      if (token !== session.current || !mounted.current) {
        if (instance.isScanning) await instance.stop();
        instance.clear();
        return;
      }
      setCamera("on");
    } catch {
      try {
        if (instance?.isScanning) await instance.stop();
        instance?.clear();
      } catch {}
      if (token === session.current && mounted.current) {
        scanner.current = null;
        setCamera("off");
        setBusy(false);
        setError(c("cameraError"));
      }
    }
  };
  const cancelOcr = () => {
    ocr.current?.abort();
    ocr.current = null;
    setReading(false);
    setBusy(false);
  };
  const changeMode = (value: typeof mode) => {
    void stop();
    cancelOcr();
    setError("");
    if (value === "barcode") setManual(barcode);
    setMode(value);
  };
  const chooseFile = async (file?: File) => {
    if (!file) return;
    cancelOcr();
    const request = new AbortController();
    ocr.current = request;
    setError("");
    setConfirmed(false);
    setReview(false);
    setPreview(null);
    setFileData("");
    setReading(true);
    await stop();
    setBusy(true);
    try {
      if (!(await validateLabelFile(file))) {
        setError(c("invalidFile"));
        return;
      }
      const raw = await readLabelFile(file);
      const isPdf = file.type === "application/pdf";
      const dataUrl = isPdf ? raw : await preparePhoto(raw);
      if (request.signal.aborted) return;
      setHints([]);
      setOverlap(false);
      setPreview(isPdf ? null : dataUrl);
      setFileData(dataUrl);
      setReview(true);
      if (isPdf) return;
      if (!langs.length) return;
      const extracted = await extractTextFromImage(
        dataUrl,
        request.signal,
        language ? [language] : [],
        setHints,
      );
      if (request.signal.aborted) return;
      acceptText(extracted);
    } catch {
      if (!request.signal.aborted && mounted.current) {
        setError(c("noOcr"));
        setReview(true);
      }
    } finally {
      if (!request.signal.aborted && mounted.current) {
        setReading(false);
        setBusy(false);
      }
      if (input.current) input.current.value = "";
    }
  };
  function acceptText(value: string) {
    if (!hasUsableIngredients(value)) {
      setError(c("noOcr"));
      return;
    }
    if (value.length > 10000) {
      setError(c("invalidIngredients"));
      return;
    }
    setConfirmed(false);
    setOverlap(append.current);
    if (append.current) {
      append.current = false;
      value = text.trim() + "\n" + value;
      if (value.length > 10000) {
        setError(c("invalidIngredients"));
        return;
      }
    }
    if (
      text &&
      !value.startsWith(text + "\n") &&
      text !== value &&
      !confirm(c("replaceDraft"))
    )
      return;
    setText(value);
    setSource("photo");
    setReview(true);
  }
  const retryPhoto = async (url: string) => {
    const req = (ocr.current = new AbortController());
    setConfirmed(false);
    setFileData(url);
    setPreview(url);
    setError("");
    setBusy(true);
    setReading(true);
    try {
      const label = await extractTextFromImage(
        url,
        req.signal,
        language ? [language] : [],
        setHints,
      );
      if (!req.signal.aborted) acceptText(label);
    } catch {
      if (!req.signal.aborted) setError(c("noOcr"));
    } finally {
      if (!req.signal.aborted) {
        setBusy(false);
        setReading(false);
      }
    }
  };
  const readOnline = async () => {
    if (!fileData || !confirm(c("photoConsent"))) return;
    const request = (ocr.current = new AbortController());
    setReading(true);
    setBusy(true);
    setError("");
    try {
      const result = await fetchJson(
        "/api/ocr",
        {
          method: "POST",
          body: JSON.stringify({
            fileBase64: fileData,
            mimeType: preview ? "image/jpeg" : "application/pdf",
          }),
          signal: request.signal,
        },
        18000,
      );
      if (!request.signal.aborted) acceptText(result.text);
    } catch {
      if (!request.signal.aborted) setError(c("noOcr"));
    } finally {
      if (!request.signal.aborted) {
        setReading(false);
        setBusy(false);
      }
    }
  };
  const photo = source === "photo" || mode === "photo";
  const previewResult =
    photo && text.trim() && text.length <= 10000
      ? runLocalAnalysis(name, text)
      : null;
  const mustConfirm =
    previewResult?.finalVerdict === "HALAL COMPLIANT" && !confirmed;
  const submitText = () => {
    if (
      source === "catalog" &&
      !confirm(c("checkVariant") + " · " + name + "?")
    )
      return;
    if (mustConfirm) {
      setError(c("confirmList"));
      return;
    }
    if (!hasUsableIngredients(text) || text.length > 10000) {
      setError(c("invalidIngredients"));
      return;
    }
    setDraft({
      id: crypto.randomUUID(),
      mode: mode === "photo" ? "photo" : "text",
      text: text.trim(),
      name: name.trim(),
      barcode: validBarcode(barcode) ? barcode : "",
      brand,
      productId,
      variant,
      inputSource: source || mode,
      photoConfirmed: confirmed,
    });
    navigate("/analysis");
  };
  return (
    <div className="page page-narrow">
      <div className="page-heading">
        <h1>{c("scanTitle")}</h1>
        <p>{c("scanHelp")}</p>
        {mode !== "barcode" && validBarcode(barcode) && (
          <span className="ready small">
            <bdi>{barcode}</bdi> {brand}
          </span>
        )}
      </div>
      <div className="scan-tabs" role="tablist" aria-label={c("scan")}>
        {(
          [
            ["barcode", "barcode", ScanLine],
            ["photo", "photo", Camera],
            ["text", "ingredients", Type],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            role="tab"
            id={"tab-" + value}
            aria-controls="scan-input"
            aria-selected={mode === value}
            onClick={() => changeMode(value)}
          >
            <Icon size={19} />
            {c(label)}
          </button>
        ))}
      </div>
      <div
        id="scan-input"
        role="tabpanel"
        aria-labelledby={"tab-" + mode}
        className="form-grid"
      >
        {mode === "barcode" && (
          <>
            {qr && (
              <div className="panel stack">
                <h2>QR · {c("certificate")}</h2>
                <p style={{ overflowWrap: "anywhere" }}>{qr}</p>
                <p>{c("certHelp")}</p>
                {issuer ? (
                  <a
                    href={qr}
                    rel="noreferrer noopener"
                    target="_blank"
                    className="btn btn-primary"
                    onClick={(e) => {
                      if (!confirm(issuer + " · " + qr + "?"))
                        e.preventDefault();
                    }}
                  >
                    Open {issuer} ↗
                  </a>
                ) : (
                  <p>
                    Unrecognized QR reference. Check with the issuer directly.
                  </p>
                )}
                <Link className="btn btn-secondary" to="/knowledge">
                  {c("references")}
                </Link>
                <button className="btn btn-quiet" onClick={() => setQr("")}>
                  {c("dismiss")}
                </button>
              </div>
            )}
            {!found && (
              <div className="camera-area">
                <div id="reader" />
                {camera === "off" && (
                  <>
                    <ScanLine size={44} />
                    <h2>{c("cameraTitle")}</h2>
                    <p>{c("cameraHelp")}</p>
                  </>
                )}
                {camera === "off" ? (
                  <button className="btn" onClick={() => void start()}>
                    <Camera size={20} />
                    {c("startCamera")}
                  </button>
                ) : (
                  <button className="btn" onClick={() => void stop()}>
                    <X size={18} />
                    {c(camera === "starting" ? "starting" : "stopCamera")}
                  </button>
                )}
              </div>
            )}
            <form
              className="form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                void submitBarcode(manual);
              }}
            >
              <div className="field">
                <label htmlFor="barcode">{c("manualBarcode")}</label>
                <input
                  id="barcode"
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={reading}
                  maxLength={20}
                  value={manual}
                  onChange={(e) => {
                    setManual(e.target.value);
                    setFound(false);
                    setQr("");
                    setError("");

                    detected.current = false;
                  }}
                  placeholder="0123456789012"
                />
              </div>
              <button
                className="btn btn-primary"
                type="submit"
                disabled={reading}
              >
                {c("lookup")}
              </button>
            </form>
            {found && (
              <button
                className="btn btn-quiet"
                onClick={() => {
                  cancelOcr();
                  setFound(false);
                  setError("");
                }}
              >
                <ScanLine size={18} />
                {c("another")}
              </button>
            )}
            {found && (
              <div className="panel stack" aria-live="polite">
                <h2>{c(matches.length ? "onDevice" : "noMatch")}</h2>
                {matches.map((p) => (
                  <div className="actions" key={p.id}>
                    <Link
                      key={p.id}
                      className="btn btn-secondary"
                      to={"/products/" + encodeURIComponent(p.id)}
                    >
                      {selected(p).name} · {formatDate(selected(p).date)}
                    </Link>
                    <button
                      className="btn btn-quiet"
                      onClick={() => {
                        if (
                          !confirm(
                            c("checkVariant") + " · " + selected(p).name + "?",
                          )
                        )
                          return;
                        setProductId(p.id);
                        setVariant(p.variant);
                        setBrand(selected(p).brand);
                        setName(selected(p).name);
                        setText("");
                        setSource(undefined);
                        setConfirmed(false);
                        setReview(false);
                        setPreview(null);
                        setFileData("");
                        changeMode("photo");
                      }}
                    >
                      {c("checkVariant")}
                    </button>
                  </div>
                ))}
                {release.entries
                  .filter((e) => e.codes.includes(barcode))
                  .map((e) => (
                    <EntryCard entry={e} key={e.id} />
                  ))}
                <p className="muted">{c("keepBarcode")}</p>
                <div className="actions">
                  <button
                    className="btn btn-primary"
                    onClick={() => changeMode("photo")}
                  >
                    {c("photo")}
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => changeMode("text")}
                  >
                    {c("typeInstead")}
                  </button>
                  {reading ? (
                    <button className="btn btn-quiet" onClick={cancelOcr}>
                      {c("cancel")}
                    </button>
                  ) : (
                    <button
                      className="btn btn-quiet"
                      disabled={!online}
                      onClick={onlineLookup}
                    >
                      {c("webLookup")}
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
        {mode === "photo" && (
          <>
            <div className="panel">
              {langs.length ? (
                <label>
                  {c("packs")}
                  <select
                    className="input"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                  >
                    <option value="">{c("allPacks")}</option>
                    {packs
                      .filter((p) => langs.includes(p.code))
                      .map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
              ) : (
                <p>{c("needPack")}</p>
              )}
              <Link className="btn btn-quiet" to="/profile#downloads">
                {c("managePacks")} →
              </Link>
            </div>
            <div className="upload-area">
              <ImageIcon size={36} />
              <h2>{c("photoTitle")}</h2>
              <p>{c("photoHelp")}</p>
              <input
                ref={input}
                className="sr-only"
                tabIndex={-1}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => void chooseFile(e.target.files?.[0])}
                aria-label={c("choosePhoto")}
              />
              <button
                className="btn btn-secondary"
                onClick={() => {
                  append.current = false;
                  input.current?.removeAttribute("capture");
                  input.current?.click();
                }}
                disabled={reading}
              >
                <Upload size={19} />
                {c("choosePhoto")}
              </button>
              <button
                type="button"
                disabled={reading}
                className="btn btn-quiet capture-button"
                onClick={() => {
                  append.current = false;
                  input.current?.setAttribute("capture", "environment");
                  input.current?.click();
                }}
              >
                <Camera size={18} />
                {c("takePhoto")}
              </button>
              <p className="small">{c("fileHelp")}</p>
            </div>
            {reading && (
              <div role="status">
                <strong>{c("reading")}</strong>
                <div className="progress-line" />
                <button className="btn btn-secondary" onClick={cancelOcr}>
                  {c("cancel")}
                </button>
              </div>
            )}
            {fileData && !reading && (
              <div className="actions">
                <button
                  className="btn btn-secondary"
                  onClick={readOnline}
                  disabled={!online}
                >
                  {c(preview ? "photoOnline" : "pdfOnline")}
                </button>
                <span className="small muted">{c("askFirst")}</span>
              </div>
            )}
            {preview && !reading && (
              <>
                <PhotoReview
                  key={preview.slice(-100)}
                  src={preview}
                  retry={retryPhoto}
                />
                {text && (
                  <button
                    className="btn btn-secondary"
                    onClick={() => {
                      append.current = true;
                      input.current?.removeAttribute("capture");
                      input.current?.click();
                    }}
                  >
                    {c("morePhoto")}
                  </button>
                )}
              </>
            )}
          </>
        )}
        {(mode === "text" || (mode === "photo" && review && !reading)) && (
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              submitText();
            }}
          >
            {mode === "photo" && (
              <div>
                <h2>{c("reviewText")}</h2>
                <p className="muted spaced">{c("reviewHelp")}</p>
              </div>
            )}
            <div className="field">
              <label htmlFor="product-name">{c("productName")}</label>
              <input
                id="product-name"
                className="input"
                value={name}
                maxLength={160}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="ingredients">{c("ingredientLabel")}</label>
              <textarea
                dir="auto"
                id="ingredients"
                className="input"
                value={text}
                maxLength={10000}
                onChange={(e) => {
                  setText(e.target.value);
                  setConfirmed(false);
                  setError("");
                }}
                placeholder={c("ingredientPlaceholder")}
                aria-describedby="ingredient-help"
              />
              <p className="field-help" id="ingredient-help">
                {c("englishEvidence")}
              </p>
            </div>
            {hints.length > 0 && (
              <div className="notice notice-warning">
                <div>
                  Compare these words with the photo:{" "}
                  {hints.map((w, i) => (
                    <mark key={i}>{w} </mark>
                  ))}
                </div>
              </div>
            )}
            {suggest && mode === "photo" && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => setLanguage(suggest.code)}
              >
                Try {suggest.name} on the next read
              </button>
            )}
            {overlap && (
              <p className="notice notice-warning">
                Combined photos. Check for repeated lines and gaps between
                panels.
              </p>
            )}
            {previewResult && (
              <div className="stack" aria-live="polite">
                {previewResult.ingredient_results
                  ?.filter((r) => r.status !== "HALAL")
                  .map((r, i) => (
                    <div key={i} className="notice notice-warning">
                      <div>
                        <strong>{r.ingredient}</strong>
                        <p>{r.reason}</p>
                      </div>
                    </div>
                  ))}
                {previewResult.finalVerdict === "HALAL COMPLIANT" && (
                  <label className="notice">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => {
                        setConfirmed(e.target.checked);
                        setError("");
                      }}
                    />
                    {c("confirmList")}
                  </label>
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={mustConfirm}
              className="btn btn-primary"
            >
              {c("analyze")}
            </button>
          </form>
        )}
        {error && (
          <p className="notice notice-warning" role="alert">
            {error}
          </p>
        )}
        {(text || barcode || name) && (
          <button
            className="btn btn-quiet"
            onClick={() => {
              cancelOcr();
              void stop();
              setDraft(null);
              navigate("/");
            }}
          >
            {c("cancel")}
          </button>
        )}
        <p className="field-help">{c("limit")}</p>
      </div>
    </div>
  );
}
