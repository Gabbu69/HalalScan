import { createClient } from "@supabase/supabase-js";
import { server, anon } from "./catalog";
export const cloud =
  server && anon
    ? createClient(server, anon, {
        auth: {
          persistSession: true,
          detectSessionInUrl: false,
          storageKey: "halalscan-auth",
        },
      })
    : null;
export function requireData<T extends { error: unknown }>(result: T) {
  if (result.error) throw result.error;
  return result;
}
export async function reviewData() {
  if (!cloud) return;
  const { data: auth } = await cloud.auth.getUser();
  if (!auth.user) return;
  const role = (
    await cloud
      .from("staff_roles")
      .select("role")
      .eq("user_id", auth.user.id)
      .is("revoked_at", null)
      .maybeSingle()
  ).data?.role;
  const cases = requireData(
    await cloud
      .from("reports")
      .select("*,evidence(*),review_decisions(*)")
      .order("created_at", { ascending: false }),
  ).data;
  const admin = role === "admin";
  const variants = admin
    ? requireData(
        await cloud
          .from("catalog_variants")
          .select(
            "*,barcodes(*),catalog_revisions(*),certificate_scope(certificate_records(*,issuers(*)))",
          ),
      ).data
    : [];
  const staff = admin
    ? requireData(
        await cloud.from("staff_roles").select("*").is("revoked_at", null),
      ).data
    : [];
  const audit = admin
    ? requireData(
        await cloud
          .from("audit_events")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50),
      ).data
    : [];
  return { cases, variants, role, staff, audit, user: auth.user };
}
export function latest(v: any) {
  return v.catalog_revisions
    .slice()
    .sort((a: any, b: any) => b.created_at.localeCompare(a.created_at))[0];
}
export function publicEntries(variants: any[]) {
  return variants
    .filter((v) => latest(v) && !latest(v).withdrawn)
    .map((v) => {
      const rev = latest(v);
      return {
        id: v.id,
        name: v.name,
        brand: v.brand,
        market: v.market,
        size: v.size,
        manufacturer: v.manufacturer,
        codes: v.barcodes.map((b: any) => b.code),
        ingredients: rev.ingredients,
        observed: rev.observed,
        source: rev.source,
        certificates: v.certificate_scope.map(
          ({ certificate_records: c }: any) => ({
            issuer: c.issuers.name,
            reference: c.reference,
            status: c.status,
            checked: c.checked,
            expires: c.expires || "",
            source: c.source,
          }),
        ),
      };
    });
}
