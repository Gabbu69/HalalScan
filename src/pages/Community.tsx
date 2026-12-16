import { useState, useEffect, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import {
  cloud,
  requireData as check,
  reviewData,
  latest,
  publicEntries,
} from "../lib/cloud";
import { get, put } from "../lib/device";
import { useCopy } from "../utils/copy";
import {
  preparePhoto,
  readLabelFile,
  validateLabelFile,
  validBarcode,
} from "../utils/scanInput";
import { PhotoReview } from "../components/PhotoReview";

type Data = NonNullable<Awaited<ReturnType<typeof reviewData>>>;
type Run = (job: () => Promise<string>) => Promise<void>;
function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
function field(
  name: string,
  label: string,
  value = "",
  type = "text",
  required = true,
) {
  return (
    <label>
      {label}
      <input
        className="input"
        name={name}
        type={type}
        defaultValue={value}
        required={required}
        maxLength={500}
      />
    </label>
  );
}
async function rpc(name: string, values: Record<string, unknown>) {
  check(await cloud!.rpc(name, values));
}
async function send(body: object) {
  check(await cloud!.functions.invoke("community", { body }));
}

function Proof({ objectKey, run }: { objectKey: string; run: Run }) {
  const [url, setUrl] = useState("");
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url ? (
    <img src={url} alt="Submitted ingredient label" />
  ) : (
    <button
      className="btn btn-secondary"
      onClick={() =>
        run(async () => {
          const { data } = check(
            await cloud!.storage.from("label-proof").download(objectKey),
          );
          setUrl(URL.createObjectURL(data!));
          return "Private evidence opened.";
        })
      }
    >
      View private evidence
    </button>
  );
}

function Case({ row: r, data, run }: { row: any; data: Data; run: Run }) {
  const admin = data.role === "admin",
    [variant, setVariant] = useState("");
  const v = data.variants.find((x) => x.id === variant);
  return (
    <details className="technical review-report">
      <summary>
        {r.product} · {r.state}
      </summary>
      <div className="stack">
        <p>
          {r.market} · {r.barcode} · {r.created_at.slice(0, 10)}
        </p>
        <p>{r.details}</p>
        {r.evidence.map((o: any) =>
          o.object_key ? (
            <Proof key={o.id} objectKey={o.object_key} run={run} />
          ) : (
            <a
              key={o.id}
              className="text-link"
              target="_blank"
              rel="noreferrer"
              href={o.manufacturer_url}
            >
              {o.manufacturer_url} ↗
            </a>
          ),
        )}
        {r.review_decisions.map((d: any) => (
          <p key={d.revision}>
            {d.outcome} · {d.reason}
          </p>
        ))}
        {!r.decided_at && (
          <>
            <form
              className="stack"
              onSubmit={(e) => {
                const f = values(e);
                run(async () => {
                  await rpc("attach_proof", { case_id: r.id, link: f.link });
                  return "Evidence attached.";
                });
              }}
            >
              {field("link", "Manufacturer reference", "", "url")}
              <button className="btn btn-secondary">Add source</button>
            </form>
            {admin && (
              <label>
                Assign reviewer
                <select
                  className="input"
                  value={r.assigned || ""}
                  onChange={(e) => {
                    const person = e.target.value;
                    run(async () => {
                      await rpc("assign_case", { case_id: r.id, person });
                      return "Assigned.";
                    });
                  }}
                >
                  <option value="" disabled>
                    Select reviewer
                  </option>
                  {data.staff
                    .filter((s) => s.user_id !== r.contributor)
                    .map((s) => (
                      <option key={s.user_id}>{s.user_id}</option>
                    ))}
                </select>
              </label>
            )}
            {r.contributor === data.user.id && (
              <label>
                Attach an updated label photo
                <input
                  type="file"
                  className="input"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    run(async () => {
                      if (
                        !file.type.startsWith("image/") ||
                        !(await validateLabelFile(file))
                      )
                        throw Error("Unsupported photo");
                      const photo = await preparePhoto(
                        await readLabelFile(file),
                      );
                      if (
                        !confirm(
                          "Share " +
                            file.name +
                            " with reviewers for " +
                            r.product +
                            "?",
                        )
                      )
                        return "Canceled";
                      await send({ kind: "proof", id: r.id, photo });
                      return "Label evidence attached.";
                    });
                  }}
                />
              </label>
            )}
            {data.role && r.contributor !== data.user.id && (
              <form
                className="stack"
                onSubmit={(e) => {
                  const f = values(e);
                  run(async () => {
                    if (
                      f.outcome === "approved" &&
                      !confirm(
                        "I checked the evidence for the exact product, market and variant.",
                      )
                    )
                      return "Canceled";
                    await rpc("decide_case", {
                      case_id: r.id,
                      expected: r.revision,
                      outcome: f.outcome,
                      reason: f.reason,
                    });
                    return "Decision recorded.";
                  });
                }}
              >
                <label>
                  Decision
                  <select className="input" name="outcome">
                    <option value="requested">Request evidence</option>
                    <option value="rejected">Reject</option>
                    <option disabled={!r.evidence.length} value="approved">
                      Approve
                    </option>
                  </select>
                </label>
                {field("reason", "Reason visible to contributor")}
                <button className="btn btn-primary">Record decision</button>
              </form>
            )}
          </>
        )}
        {admin &&
          r.state === "approved" &&
          !data.variants.some((x) =>
            x.catalog_revisions.some((y: any) => y.report_id === r.id),
          ) && (
            <form
              className="stack"
              onSubmit={(e) => {
                const f = values(e);
                run(async () => {
                  await rpc("stage_product", {
                    ...f,
                    case_id: r.id,
                    existing: variant || null,
                    expected_id: v ? latest(v)?.id || null : null,
                  });
                  return "Staged for publication.";
                });
              }}
            >
              <label>
                Exact catalog variant
                <select
                  className="input"
                  value={variant}
                  onChange={(e) => setVariant(e.target.value)}
                >
                  <option value="">New variant</option>
                  {data.variants.map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.brand} {x.name} · {x.size} · {x.market}
                    </option>
                  ))}
                </select>
              </label>
              {v && <p>Current list · {latest(v)?.ingredients}</p>}
              <div className="stack" key={variant}>
                {field("product_name", "Name", v?.name || r.product)}
                {field("brand_name", "Brand", v?.brand)}
                {field("maker", "Manufacturer", v?.manufacturer)}
                {field("package_size", "Size", v?.size)}
              </div>
              <label>
                Confirmed ingredients
                <textarea
                  className="input"
                  name="label"
                  required
                  maxLength={10000}
                />
              </label>
              {field("observed_on", "Date observed", "", "date")}
              <button className="btn btn-secondary">
                Stage catalog change
              </button>
            </form>
          )}
      </div>
    </details>
  );
}
function Administration({ data, run }: { data: Data; run: Run }) {
  const entries = publicEntries(data.variants);
  const [rules, setRules] = useState<any[]>();
  const [preview, setPreview] = useState("");

  return (
    <section className="panel stack">
      <h2>Administration</h2>
      <details>
        <summary>Trusted reviewers</summary>
        {data.staff
          .filter((x) => x.role === "reviewer")
          .map((x) => (
            <p key={x.user_id}>
              {x.user_id}
              <button
                className="btn btn-quiet"
                onClick={() =>
                  run(async () => {
                    await rpc("manage_reviewer", {
                      person: x.user_id,
                      enabled: false,
                    });
                    return "Reviewer access revoked.";
                  })
                }
              >
                Revoke
              </button>
            </p>
          ))}
        <form
          onSubmit={(e) => {
            const f = values(e);
            run(async () => {
              await rpc("manage_reviewer", { person: f.person, enabled: true });
              return "Reviewer appointed.";
            });
          }}
        >
          {field("person", "Account ID")}
          <button className="btn btn-secondary">Appoint reviewer</button>
        </form>
      </details>
      <details>
        <summary>Issuer records</summary>
        <form
          className="stack"
          onSubmit={(e) => {
            const f = values(e);
            run(async () => {
              if (
                !confirm(
                  "I checked the official issuer, manufacturer and exact scope.",
                )
              )
                return "Canceled";
              await rpc("stage_certificate", {
                ...f,
                valid_until: f.valid_until || null,
              });
              return "Certificate reference staged.";
            });
          }}
        >
          <label>
            Covered variant
            <select className="input" required name="variant">
              {entries.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.brand} {v.name} · {v.size} · {v.market}
                </option>
              ))}
            </select>
          </label>
          {field("issuer_name", "Issuer")}
          {field("issuer_url", "Issuer website", "", "url")}
          {field("proof", "Official record", "", "url")}
          {field("ref", "Reference")}
          {field("valid_until", "Valid through", "", "date", false)}
          <label>
            Status
            <select name="finding" className="input">
              {["unverified", "matched", "withdrawn", "expired"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <button className="btn btn-secondary">Record issuer check</button>
        </form>
      </details>
      <details>
        <summary>Preview release · {entries.length} variants</summary>
        {data.variants.map((v) => (
          <div key={v.id} className="notice">
            <div>
              <strong>
                {v.brand} {v.name} · {v.size}
              </strong>
              <p>{latest(v)?.ingredients}</p>
              <button
                className="btn btn-quiet"
                onClick={() =>
                  run(async () => {
                    const rev = latest(v);
                    check(
                      await cloud!
                        .from("catalog_revisions")
                        .update({ withdrawn: !rev.withdrawn })
                        .eq("id", rev.id),
                    );
                    return "Draft updated.";
                  })
                }
              >
                {latest(v)?.withdrawn ? "Reinstate" : "Withdraw"}
              </button>
            </div>
          </div>
        ))}
        <label>
          Reviewed rule file (optional)
          <input
            className="input"
            type="file"
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setRules(undefined);
              setPreview("");
              if (!file) return;
              try {
                if (file.size > 1000000) throw Error();
                const { rules } = JSON.parse(await file.text());
                if (!Array.isArray(rules) || !rules.length) throw Error();
                setRules(rules);
                setPreview(
                  rules.length +
                    " rules · verify that both server engines are updated before publishing.",
                );
              } catch {
                setPreview("Invalid rule file.");
              }
            }}
          />
        </label>
        <p>{preview}</p>
        <button
          className="btn btn-primary"
          onClick={() =>
            run(async () => {
              if (!confirm("Publish these public records to all shoppers?"))
                return "Canceled";
              await send({ kind: "publish", entries, rules });
              return "Signed release published.";
            })
          }
        >
          Publish signed catalog
        </button>
      </details>
      <details>
        <summary>Recent staff actions</summary>
        {data.audit.map((x) => (
          <p key={x.id}>
            {x.created_at} · {x.actor} · {x.action} · {x.record_id}
          </p>
        ))}
      </details>
    </section>
  );
}

export default function Community() {
  const c = useCopy(),
    initial = useLocation().state || {};
  const [data, setData] = useState<Data>(),
    [product, setProduct] = useState(initial.product || ""),
    [barcode, setBarcode] = useState(initial.barcode || ""),
    [details, setDetails] = useState(""),
    [photo, setPhoto] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [id, setId] = useState(() => crypto.randomUUID());
  const reload = async () => setData(await reviewData());
  useEffect(() => {
    get("draft")
      .then((d) => {
        if (d && !initial.product) {
          setProduct(d.product);
          setBarcode(d.barcode);
          setDetails(d.details);
          setId(d.id);
        }
      })
      .catch(() => {});
    reload().catch(() => setMessage("Review service unavailable."));
  }, []);
  const run: Run = async (job) => {
    setBusy(true);
    setMessage("");
    try {
      const result = await job();
      setMessage(result);
      await reload();
    } catch (e) {
      setMessage(
        (e as Error).message ||
          "Request failed. Check your connection or sign in again.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page page-narrow stack">
      <h1>{c("community")}</h1>
      <p>
        Flag a label error in text as a guest. Sign in for private evidence and
        follow-up. Your personal library stays on this device.
      </p>
      {!cloud && (
        <div className="notice">
          Offline draft mode. A Supabase project is required to submit and
          review reports.
        </div>
      )}
      <div role="status" className="feedback">
        {busy ? "Working…" : message}
      </div>
      <fieldset disabled={busy} className="stack">
        {cloud &&
          (data ? (
            <div>
              <p>
                {data.role || "Contributor"} · {data.user.email}
              </p>
              <p className="small">{data.user.id}</p>
              <button
                className="btn btn-quiet"
                onClick={() =>
                  run(async () => {
                    check(await cloud.auth.signOut({ scope: "local" }));
                    setData(undefined);
                    setPhoto("");
                    return "Signed out.";
                  })
                }
              >
                Sign out
              </button>
              <button
                className="btn btn-quiet"
                onClick={() => run(async () => "Queue refreshed.")}
              >
                Refresh
              </button>
            </div>
          ) : (
            <details className="technical">
              <summary>Sign in or create account</summary>
              <form
                className="stack"
                onSubmit={(e) => {
                  const f = values(e);
                  const signup =
                    (e.nativeEvent as SubmitEvent).submitter?.id === "signup";
                  run(async () => {
                    const fields = { email: f.email, password: f.password };
                    check(
                      signup
                        ? await cloud.auth.signUp(fields)
                        : await cloud.auth.signInWithPassword(fields),
                    );
                    return signup
                      ? "Check your email to confirm."
                      : "Signed in.";
                  });
                }}
              >
                {field("email", "Email", "", "email")}
                {field("password", "Password", "", "password")}
                <div className="actions">
                  <button className="btn btn-primary">Sign in</button>
                  <button id="signup" className="btn btn-secondary">
                    Create account
                  </button>
                </div>
              </form>
            </details>
          ))}
        <section className="panel stack">
          <h2>Report a product</h2>
          <label>
            Product and variant
            <input
              className="input"
              value={product}
              maxLength={160}
              onChange={(e) => setProduct(e.target.value)}
            />
          </label>
          <label>
            Barcode (optional)
            <input
              className="input"
              value={barcode}
              maxLength={14}
              onChange={(e) => setBarcode(e.target.value)}
            />
          </label>
          <label>
            Describe the change and where you saw it
            <textarea
              className="input"
              value={details}
              maxLength={3000}
              onChange={(e) => setDetails(e.target.value)}
            />
          </label>
          {data && (
            <>
              <label>
                Private label evidence
                <input
                  type="file"
                  className="input"
                  accept="image/jpeg,image/webp,image/png"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    setPhoto("");
                    if (!f) return;
                    try {
                      if (
                        !f.type.startsWith("image/") ||
                        !(await validateLabelFile(f))
                      )
                        throw Error();
                      setPhoto(await preparePhoto(await readLabelFile(f)));
                    } catch {
                      setMessage(c("invalidFile"));
                    }
                  }}
                />
              </label>
              {photo && (
                <>
                  <PhotoReview proof src={photo} retry={setPhoto} />
                  <button
                    className="btn btn-quiet"
                    onClick={() => setPhoto("")}
                  >
                    Remove photo
                  </button>
                  <p>
                    Crop out personal details. Only authorized case participants
                    can see this photo. Deleted 30 days after approval or
                    rejection.
                  </p>
                </>
              )}
            </>
          )}
          <div className="actions">
            <button
              className="btn btn-secondary"
              onClick={() =>
                run(async () => {
                  await put("draft", { id, product, barcode, details });
                  return "Text saved locally. Attach photos again before sending.";
                })
              }
            >
              Save text draft
            </button>
            <button
              className="btn btn-primary"
              disabled={
                !cloud ||
                !product.trim() ||
                !details.trim() ||
                (!!barcode && !validBarcode(barcode))
              }
              onClick={() =>
                run(async () => {
                  if (
                    !confirm(
                      [
                        product,
                        barcode,
                        details,
                        photo ? "Include the displayed photo." : "Text only.",
                        "Send to HalalScan reviewers?",
                      ].join("\n"),
                    )
                  )
                    return "Canceled";
                  const record = { id, product, barcode, details };
                  if (data) {
                    const res = await cloud!.from("reports").insert(record);
                    if (res.error && res.error.code !== "23505")
                      throw res.error;
                    if (photo) await send({ id, kind: "proof", photo });
                  } else await send({ ...record, kind: "guest" });
                  await put("draft", null);
                  setId(crypto.randomUUID());
                  setDetails("");
                  setPhoto("");
                  return "Sent for review.";
                })
              }
            >
              Submit report
            </button>
          </div>
        </section>
        {data && (
          <section className="stack">
            <h2>
              {data.role ? "Review queue" : "My reports"} · {data.cases.length}
            </h2>
            {data.cases.map((r) => (
              <Case key={r.id + r.revision} data={data} row={r} run={run} />
            ))}
          </section>
        )}
        {data?.role === "admin" && <Administration data={data} run={run} />}
      </fieldset>
    </div>
  );
}
