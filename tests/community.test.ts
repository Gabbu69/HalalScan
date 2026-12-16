import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
test("roles, guest quota, evidence gate, approval conflicts, revocation and retention", async () => {
  const db = new PGlite();
  const [admin, reviewer, shopper, id] = Array.from({ length: 4 }, () =>
    crypto.randomUUID(),
  );
  const run = (sql: string) => db.exec(sql);
  try {
    await run(
      "create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated; create schema storage; create table storage.objects(bucket_id text,name text);create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[])",
    );
    for (const f of [
      "202612160001_catalog",
      "202612160002_evidence",
      "202612160003_stage",
    ])
      await run(readFileSync("supabase/migrations/" + f + ".sql", "utf8"));
    await run(
      "insert into auth.users values ('" +
        admin +
        "'),('" +
        reviewer +
        "'),('" +
        shopper +
        "');insert into staff_roles values ('" +
        admin +
        "','admin',null)",
    );
    const as = (who: string) =>
      run("reset role; set role authenticated; set test.uid='" + who + "'");
    const count = async () =>
      Number(
        (await db.query<{ n: number }>("select count(*) n from reports"))
          .rows[0].n,
      );
    await run("set role anon");
    await assert.rejects(run("select * from reports"));
    await assert.rejects(run("select guest_tip('a','" + id + "','a','b','')"));
    await run("reset role;set role service_role");
    const tip =
      "select guest_tip('guest','" + crypto.randomUUID() + "','x','y','')";
    for (let i = 0; i < 8; i++) await run(tip);
    await assert.rejects(run(tip));
    await as(shopper);
    await run(
      "insert into reports(id,product,details) values('" +
        id +
        "','biscuit','gelatin')",
    );
    assert.equal(await count(), 1);
    await assert.rejects(run("select manage_reviewer('" + shopper + "',true)"));
    await as(admin);
    assert.equal(await count(), 2);
    await run(
      "select manage_reviewer('" +
        reviewer +
        "',true);select assign_case('" +
        id +
        "','" +
        reviewer +
        "')",
    );
    await as(reviewer);
    assert.equal(await count(), 1);
    const approve = (rev: number) =>
      run(
        "select decide_case('" +
          id +
          "'," +
          rev +
          ",'approved','label checked')",
      );
    await assert.rejects(approve(2));
    await as(shopper);
    const key = shopper + "/" + id + "/img.jpg";
    await run(
      "reset role;insert into storage.objects values ('label-proof','" +
        key +
        "')",
    );
    await as(shopper);
    await run("select attach_proof('" + id + "','" + key + "',null)");
    await assert.rejects(approve(3));
    await as(reviewer);
    await assert.rejects(approve(2));
    await approve(3);
    await assert.rejects(approve(3));
    assert.equal(
      (
        await db.query(
          "select id from evidence where delete_after>now()+interval '29 days'",
        )
      ).rows.length,
      1,
    );
    await as(admin);
    await run(
      "select stage_product('" +
        id +
        "',null,'Biscuit','Brand','100g','Maker','sugar, gelatin',current_date,null)",
    );
    const variant = (
      await db.query<{ id: string }>("select id from catalog_variants")
    ).rows[0].id;
    await run(
      "select stage_certificate('" +
        variant +
        "','Test issuer','https://example.org','demo',null,'unverified','https://example.org/check')",
    );
    assert.equal(
      (await db.query("select * from certificate_scope")).rows.length,
      1,
    );
    await run("select manage_reviewer('" + reviewer + "',false)");
    await as(reviewer);
    assert.equal(await count(), 0);
    await run(
      "reset role; update evidence set delete_after=now()-interval '1 day'",
    );
    await as(shopper);
    assert.equal((await db.query("select id from evidence")).rows.length, 0);
  } finally {
    await db.close();
  }
});
