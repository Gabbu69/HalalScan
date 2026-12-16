create function public.stage_product(case_id uuid, existing uuid, product_name text, brand_name text, package_size text, maker text, label text, observed_on date, expected_id uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.reports; v uuid; latest uuid;
begin
 if not public.is_staff('admin') then raise exception 'Admin only';end if;
 select * into r from public.reports where id=case_id and state='approved' for update;
 if not found then raise exception 'Approved report required';end if;
 if existing is null then
 insert into public.catalog_variants(name,brand,size,market,manufacturer) values(product_name,brand_name,package_size,r.market,maker) returning id into v;
 if r.barcode<>'' then insert into public.barcodes values(v,r.barcode);end if;
 else
 select id into v from public.catalog_variants where id=existing and market=r.market for update;
 if not found then raise exception 'Variant mismatch';end if;
 select id into latest from public.catalog_revisions where variant_id=v order by created_at desc limit 1;
 if latest is distinct from expected_id then raise exception 'Refresh the variant and review again';end if;
 end if;
 insert into public.catalog_revisions(variant_id,report_id,ingredients,source,observed) values(v,case_id,label,'Reviewed package or manufacturer record',observed_on);
 return v;
end $$;
create function public.stage_certificate(variant uuid,issuer_name text,issuer_url text,ref text,valid_until date,finding text,proof text) returns void language plpgsql security definer set search_path='' as $$
declare org uuid; cert uuid;
begin
 if not public.is_staff('admin') then raise exception 'Admin only';end if;
 insert into public.issuers(name,url) values(issuer_name,issuer_url) on conflict(name) do update set url=excluded.url returning id into org;
 insert into public.certificate_records(issuer_id,reference,checked,expires,status,source) values(org,ref,current_date,valid_until,finding,proof)
 on conflict(issuer_id,reference) do update set checked=current_date,expires=excluded.expires,status=excluded.status,source=excluded.source returning id into cert;
 insert into public.certificate_scope values(cert,variant) on conflict do nothing;
end $$;
