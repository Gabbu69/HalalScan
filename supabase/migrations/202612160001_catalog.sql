-- Shared records only. Personal scans never enter these tables.
create table public.staff_roles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in ('admin','reviewer')), revoked_at timestamptz
);
create table public.reports (
 id uuid primary key, contributor uuid default auth.uid(), product text not null check(length(product) between 1 and 160),
 details text not null check(length(details) between 1 and 3000), barcode text not null default '' check(barcode ~ '^[0-9]{0,14}$'),
 market text not null default 'PH' check(length(market)=2),
 assigned uuid references public.staff_roles(user_id), state text not null default 'pending' check(state in ('pending','requested','approved','rejected')),
 revision integer not null default 1, created_at timestamptz default now(), decided_at timestamptz
);
create table public.evidence (
 id uuid primary key default gen_random_uuid(), report_id uuid not null references public.reports(id),
 object_key text unique, manufacturer_url text check(manufacturer_url ~ '^https://[^ ]+' and length(manufacturer_url)<1000),
 delete_after timestamptz, deleted_at timestamptz, check(num_nonnulls(object_key,manufacturer_url)=1)
);
create table public.review_decisions (
 report_id uuid references public.reports(id),revision integer,actor uuid not null, outcome text not null,
 reason text not null check(length(trim(reason)) between 1 and 2000), at_time timestamptz default now(),primary key(report_id,revision)
);
create table public.catalog_variants (
 id uuid primary key default gen_random_uuid(), name text not null,brand text not null, size text not null, market text not null,manufacturer text not null
);
create table public.barcodes (
 variant_id uuid references public.catalog_variants(id), code text check(code ~ '^([0-9]{8}|[0-9]{12,14})$'),primary key(variant_id,code)
);
create table public.catalog_revisions (
 id uuid primary key default gen_random_uuid(),variant_id uuid not null references public.catalog_variants(id),
 report_id uuid unique references public.reports(id), ingredients text not null check(length(ingredients) between 1 and 10000), source text not null,
 observed date not null, created_at timestamptz not null default now(),withdrawn boolean default false
);
create table public.issuers (id uuid primary key default gen_random_uuid(),name text unique not null, url text not null check(url ~ '^https://'));
create table public.certificate_records (
 id uuid primary key default gen_random_uuid(), issuer_id uuid not null references public.issuers(id),reference text not null,
 checked date not null,expires date,status text not null check(status in ('matched','withdrawn','unverified','expired')),source text not null check(source ~ '^https://'),
 unique(issuer_id,reference)
);
create table public.certificate_scope (certificate_id uuid references public.certificate_records(id), variant_id uuid references public.catalog_variants(id),primary key(certificate_id,variant_id));
create table public.releases(version bigint primary key,manifest jsonb not null,created_at timestamptz default now());
create table public.audit_events(id bigint generated always as identity primary key, actor uuid,action text,record_id text,created_at timestamptz default now());
create function public.is_staff(required_role text default null) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.staff_roles where user_id=auth.uid() and revoked_at is null and (required_role is null or role=required_role))
$$;
create function public.can_read_case(case_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.reports r where r.id=case_id and (r.contributor=auth.uid() or public.is_staff('admin') or (r.assigned=auth.uid() and public.is_staff('reviewer'))))
$$;
do $$ declare t text; begin
 foreach t in array array['reports','evidence','review_decisions','staff_roles','catalog_variants','barcodes','catalog_revisions','issuers','certificate_records','certificate_scope','releases','audit_events'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy admin_read on public.%I for select to authenticated using (public.is_staff(''admin''))',t);
 end loop;
 foreach t in array array['catalog_variants','barcodes','catalog_revisions','issuers','certificate_records','certificate_scope','releases'] loop
 execute format('grant insert,update on public.%I to authenticated',t);
 execute format('create policy admin_write on public.%I for all to authenticated using(public.is_staff(''admin'')) with check(public.is_staff(''admin''))',t);
 end loop;
end $$;
grant select on public.releases to anon;
create policy released on public.releases for select using(true);
create policy own_role on public.staff_roles for select to authenticated using(user_id=auth.uid());
create policy assigned_case on public.reports for select to authenticated using(public.can_read_case(id));
create policy read_evidence on public.evidence for select to authenticated using(public.can_read_case(report_id) and (delete_after is null or delete_after>now()));
create policy read_decision on public.review_decisions for select to authenticated using(public.can_read_case(report_id));
grant insert(id,product,details,barcode,market) on public.reports to authenticated;
create policy submit on public.reports for insert to authenticated with check(contributor=auth.uid());
create function public.manage_reviewer(person uuid, enabled boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_staff('admin') or exists(select 1 from public.staff_roles where user_id=person and role='admin') then raise exception 'Administrator required';end if;
 insert into public.staff_roles values(person,'reviewer',case when enabled then null else now() end)
 on conflict(user_id) do update set revoked_at=excluded.revoked_at;
 insert into public.audit_events(actor,action,record_id) values(auth.uid(),case when enabled then 'appoint' else 'revoke' end,person::text);
end $$;
create function public.assign_case(case_id uuid,person uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_staff('admin') or not exists(select 1 from public.staff_roles where user_id=person and revoked_at is null) then raise exception 'Invalid assignment';end if;
 update public.reports set assigned=person,revision=revision+1 where id=case_id and contributor is distinct from person and decided_at is null;
 if not found then raise exception 'Assignment unavailable'; end if;
 insert into public.audit_events(actor,action,record_id) values(auth.uid(),'assign',case_id::text);
end $$;
create function public.decide_case(case_id uuid,expected integer,outcome text,reason text) returns void language plpgsql security definer set search_path='' as $$
declare r public.reports;
begin
 select * into r from public.reports where id=case_id for update;
 if not found or not public.is_staff() or not public.can_read_case(case_id) or r.contributor=auth.uid() or r.revision<>expected or r.decided_at is not null or outcome not in ('approved','rejected','requested') then raise exception 'Access denied or revision changed';end if;
 if outcome='approved' and not exists(select 1 from public.evidence where report_id=case_id and deleted_at is null) then raise exception 'Label or manufacturer evidence required';end if;
 insert into public.review_decisions(report_id,revision,actor,outcome,reason) values(case_id,expected,auth.uid(),outcome,reason);
 update public.reports set state=outcome, revision=revision+1,decided_at=case when outcome='requested' then null else now() end where id=case_id;
 if outcome<>'requested' then update public.evidence set delete_after=now()+interval '30 days' where report_id=case_id and object_key is not null;end if;
end $$;
create function public.check_revision() returns trigger language plpgsql set search_path='' as $$
begin
 if new.report_id is not null and not exists(select 1 from public.reports where id=new.report_id and state='approved') then raise exception 'Review pending';end if;
 return new;
end $$;
create trigger approved_only before insert or update on public.catalog_revisions for each row execute function public.check_revision();
create function public.log_publication() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.audit_events(actor,action,record_id) values(auth.uid(),TG_TABLE_NAME||'.'||TG_OP,coalesce(to_jsonb(new)->>'id',to_jsonb(new)->>'version',to_jsonb(new)->>'variant_id'));return new;
end $$;
do $$ declare t text;begin
 foreach t in array array['catalog_variants','barcodes','catalog_revisions','issuers','certificate_records','certificate_scope','releases'] loop
 execute format('create trigger log_changes after insert or update on public.%I for each row execute function public.log_publication()',t);
 end loop;
end $$;
-- Service-only guest quota. Store a rotating digest, never the raw IP.
create table public.report_limits (digest text primary key, hits int default 1, created_at timestamptz default now());
alter table public.report_limits enable row level security;
revoke all on public.report_limits from anon, authenticated;
create function public.guest_tip(digest_key text, request_id uuid, item text, message text,code text) returns void language plpgsql security definer set search_path='' as $$
declare n int;
begin
 delete from public.report_limits where created_at<now()-interval '2 hours';
 insert into public.report_limits(digest) values(digest_key) on conflict(digest) do update set hits=public.report_limits.hits+1 returning hits into n;
 if n>8 then raise exception 'Limit reached';end if;
 insert into public.reports(id,product,details,barcode,contributor) values(request_id,item,message,code,null) on conflict(id) do nothing;
end $$;
revoke execute on function public.guest_tip from public,anon,authenticated;
grant execute on function public.guest_tip to service_role;
grant select,update on public.evidence to service_role;
grant insert on public.audit_events to service_role;
grant usage,select on sequence public.audit_events_id_seq to service_role;
