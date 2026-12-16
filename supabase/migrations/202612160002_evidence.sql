insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('label-proof','label-proof',false,4194304,array['image/jpeg']) on conflict(id) do nothing;
-- Only the server writes a photo. Never permit public listing or downloads after the deadline.
create policy case_photo on storage.objects for select to authenticated using(
 bucket_id='label-proof' and exists(select 1 from public.evidence e where e.object_key=name and e.deleted_at is null and (e.delete_after is null or e.delete_after>now()) and public.can_read_case(e.report_id))
);
create function public.attach_proof(case_id uuid, photo_key text default null, link text default null) returns void language plpgsql security definer set search_path='' as $$
declare r public.reports;
begin
 select * into r from public.reports where id=case_id for update;
 if not found or r.decided_at is not null or auth.uid() is null or not (auth.uid() is not distinct from r.contributor or (public.is_staff() and public.can_read_case(case_id))) then raise exception 'Report unavailable';end if;
 if photo_key is not null and (photo_key not like auth.uid()::text||'/'||case_id::text||'/%' or not exists(select 1 from storage.objects where bucket_id='label-proof' and name=photo_key)) then raise exception 'Photo unavailable';end if;
 insert into public.evidence(report_id,object_key,manufacturer_url) values(case_id,photo_key,link);
 update public.reports set revision=revision+1,state='pending' where id=case_id;
end $$;
