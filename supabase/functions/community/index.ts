// @ts-nocheck
// The guest endpoint is public. Photo submissions require a validated user.
// Scheduled cleanup uses a separate server-only bearer secret.
import { createClient } from "npm:@supabase/supabase-js@2";
const env = (key: string) => Deno.env.get(key);
const url = env("SUPABASE_URL");
const service = createClient(url, env("SUPABASE_SERVICE_ROLE_KEY"));
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, x-client-info, content-type",
  "Content-Type": "application/json",
};
const reply = (status: number, ok: boolean) =>
  new Response(JSON.stringify({ ok }), { headers, status });
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply(405, false);
  try {
    const auth = req.headers.get("Authorization");
    if (env("CLEANUP_TOKEN") && auth === "Bearer " + env("CLEANUP_TOKEN")) {
      const { data, error } = await service
        .from("evidence")
        .select("id,object_key")
        .lte("delete_after", new Date().toISOString())
        .is("deleted_at", null)
        .limit(100);
      if (error) throw error;
      let success = true;
      for (const row of data) {
        const removed = await service.storage
          .from("label-proof")
          .remove([row.object_key]);
        const failed =
          !!removed.error ||
          !!(
            await service
              .from("evidence")
              .update({ deleted_at: new Date().toISOString() })
              .eq("id", row.id)
          ).error;
        if (failed) success = false;
        await service
          .from("audit_events")
          .insert({
            action: failed ? "retry photo removal" : "photo removed",
            record_id: row.id,
          });
      }
      return reply(success ? 200 : 503, success);
    }
    if (Number(req.headers.get("content-length")) > 5600000)
      return reply(413, false);
    const body = await req.json();
    if (body.kind === "guest") {
      const ip =
        req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
        "unknown";
      const bytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          ip +
            new Date().toISOString().slice(0, 13) +
            env("SUPABASE_SERVICE_ROLE_KEY"),
        ),
      );
      const { error } = await service.rpc("guest_tip", {
        digest_key: Array.from(new Uint8Array(bytes)).join("-"),
        request_id: body.id,
        item: body.product,
        message: body.details,
        code: body.barcode || "",
      });
      return reply(error ? 429 : 200, !error);
    }
    if (body.kind === "publish" && auth) {
      const client = createClient(url, env("SUPABASE_ANON_KEY"), {
        global: { headers: { Authorization: auth } },
      });
      const { data: allowed } = await client.rpc("is_staff", {
        required_role: "admin",
      });
      if (allowed !== true) return reply(403, false);
      const key = await crypto.subtle.importKey(
        "pkcs8",
        Uint8Array.from(atob(env("CATALOG_PRIVATE_KEY")), (x) =>
          x.charCodeAt(0),
        ),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"],
      );
      const version = Date.now();
      if (!Array.isArray(body.entries)) return reply(400, false);
      const last = await client
        .from("releases")
        .select("manifest")
        .order("version", { ascending: false })
        .limit(1);
      if (last.error) throw last.error;
      const rules =
        body.rules ??
        (last.data.length
          ? JSON.parse(last.data[0].manifest.payload).rules
          : undefined);
      const payload = JSON.stringify({
        version,
        minClient: 1,
        date: new Date().toISOString().slice(0, 10),
        entries: body.entries,
        rules,
      });
      const bytes = new TextEncoder().encode(payload);
      const signed = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        bytes,
      );
      const signature = btoa(String.fromCharCode(...new Uint8Array(signed)));
      const { error } = await client
        .from("releases")
        .insert({
          version,
          manifest: { bytes: bytes.length, payload, signature },
        });
      return reply(error ? 400 : 200, !error);
    }
    if (
      body.kind !== "proof" ||
      !auth ||
      !body.photo?.startsWith("data:image/jpeg;base64,")
    )
      return reply(400, false);
    const {
      data: { user },
    } = await service.auth.getUser(auth.replace(/^Bearer /, ""));
    if (!user) return reply(401, false);
    const client = createClient(url, env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: auth } },
    });
    const { data: r } = await client
      .from("reports")
      .select("id")
      .eq("id", body.id)
      .is("decided_at", null)
      .single();
    if (!r) return reply(403, false);
    const path = user.id + "/" + r.id + "/" + crypto.randomUUID() + ".jpg";
    const bytes = Uint8Array.from(atob(body.photo.split(",")[1]), (x) =>
      x.charCodeAt(0),
    );
    if (
      bytes.length > 4194304 ||
      bytes[0] !== 255 ||
      bytes[1] !== 216 ||
      bytes[2] !== 255
    )
      return reply(400, false);
    const { error } = await service.storage
      .from("label-proof")
      .upload(path, bytes, { contentType: "image/jpeg" });
    if (error) throw error;
    const result = await client.rpc("attach_proof", {
      case_id: r.id,
      photo_key: path,
    });
    if (result.error) {
      await service.storage.from("label-proof").remove([path]);
      throw result.error;
    }
    return reply(200, true);
  } catch {
    return reply(400, false);
  }
});
