import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { LockKeyhole } from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import {
  options,
  pick,
  seal,
  unseal,
  restore,
  type Archive,
} from "../lib/vault";
import { selected } from "../lib/products";
import { useCopy } from "../utils/copy";
async function download(blob: Blob) {
  const name = "HalalScan-" + new Date().toISOString().slice(0, 10) + ".hscan";
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");
    const reader = new FileReader();
    const data = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const file = { path: name, directory: Directory.Cache };
    const { uri } = await Filesystem.writeFile({ ...file, data });
    await Share.share({ files: [uri], title: name });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export default function Vault() {
  const c = useCopy(),
    state = useAppStore(),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [include, setInclude] = useState(options),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState<Archive>();
  const conflicts = pending?.products.filter((p) =>
    state.products.some((l) => l.id === p.id),
  ).length;
  async function run(file?: File) {
    setBusy(true);
    setMessage("");
    setPending(undefined);
    try {
      if (file) setPending(await unseal(file, password));
      else
        await download(
          await seal(
            pick(state.products, state.scans, state, include),
            password,
          ),
        );
      setPassword("");
    } catch (e) {
      setMessage(
        file
          ? "Check your password and file. Nothing was imported."
          : String(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="technical spaced"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setPassword("");
          setPending(undefined);
        }
      }}
    >
      <summary>
        <LockKeyhole size={17} className="inline" /> {c("vault")}
      </summary>
      <p>
        Choose what to include. Keep your password safe. A lost password cannot
        be recovered.
      </p>
      <div className="choices">
        {Object.entries(include).map(([name, on]) => (
          <label key={name}>
            <input
              type="checkbox"
              checked={on}
              disabled={
                !include.products &&
                !["products", "history", "preferences"].includes(name)
              }
              onChange={() => setInclude({ ...include, [name]: !on })}
            />{" "}
            {name}
          </label>
        ))}
      </div>
      <label>
        Backup password · 10+ characters
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <div className="actions spaced">
        <button
          className="btn btn-primary"
          disabled={busy || password.length < 10}
          onClick={() => run()}
        >
          Encrypt & save
        </button>
        <label className="btn btn-secondary import-button">
          Open encrypted file
          <input
            className="sr-only"
            type="file"
            disabled={busy || password.length < 10}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void run(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {pending && (
        <section className="notice">
          <div>
            <h3>Restore preview</h3>
            <p>
              {pending.products.length} products · {pending.history.length}{" "}
              checks · {conflicts} matching products
            </p>
            <p>
              {pending.products
                .slice(0, 4)
                .map((p) => selected(p).name)
                .join(" · ")}
            </p>
            <p>
              Merge missing versions and keep existing selections and history.
              {pending.preferences ? " Replace display preferences." : ""}
            </p>
            <button
              className="btn btn-primary"
              onClick={async () => {
                if (await state.updateLibrary(() => restore(pending))) {
                  if (pending.preferences)
                    useAppStore.setState({
                      language: pending.preferences.language,
                      isDarkMode: pending.preferences.isDarkMode,
                    });
                  setPending(undefined);
                  setMessage(c("restored"));
                }
              }}
            >
              Merge backup
            </button>
            <button
              className="btn btn-quiet"
              onClick={() => setPending(undefined)}
            >
              {c("cancel")}
            </button>
          </div>
        </section>
      )}
      <p role="status">{busy ? "Working…" : message}</p>
    </details>
  );
}
