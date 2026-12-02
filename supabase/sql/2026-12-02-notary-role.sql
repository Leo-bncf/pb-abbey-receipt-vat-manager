-- Notary account (Carnas sale): sees and corrects Carnas receipts only.
-- Role lives in auth.users.raw_app_meta_data->>'role' = 'notary' (users cannot edit app_metadata).
begin;

create or replace function public.is_notary() returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'notary', false)
$$;
revoke execute on function public.is_notary() from public, anon;
grant execute on function public.is_notary() to authenticated, service_role;

-- 1) Every existing "any signed-in user" policy now excludes the notary.
do $$
declare p record; q text; w text;
begin
  for p in select * from pg_policies
           where schemaname = 'public' and 'authenticated' = any(roles) and policyname not like 'notary_%' loop
    q := case when p.qual is null then null else format('(%s) and not public.is_notary()', p.qual) end;
    w := case when p.with_check is null then null else format('(%s) and not public.is_notary()', p.with_check) end;
    if p.qual like '%is_notary%' or p.with_check like '%is_notary%' then continue; end if;
    execute format('alter policy %I on public.%I %s %s', p.policyname, p.tablename,
                   coalesce('using (' || q || ')', ''), coalesce('with check (' || w || ')', ''));
  end loop;
end $$;

-- 2) What the notary may do.
create policy notary_select on public.receipts for select to authenticated
  using (public.is_notary() and workspace = 'carnas');
create policy notary_update on public.receipts for update to authenticated
  using (public.is_notary() and workspace = 'carnas') with check (public.is_notary() and workspace = 'carnas');
create policy notary_log on public.receipt_corrections for insert to authenticated
  with check (public.is_notary());
create policy notary_select on public.folders for select to authenticated
  using (public.is_notary() and workspace = 'carnas');
create policy notary_select on public.scan_jobs for select to authenticated
  using (public.is_notary() and workspace = 'carnas');

-- 3) Storage: the notary cannot upload, replace or delete files (reading stays via public URLs).
alter policy receipts_auth_all on storage.objects
  using (bucket_id = 'receipts' and not public.is_notary()) with check (bucket_id = 'receipts' and not public.is_notary());
alter policy "listings write" on storage.objects with check (bucket_id = 'listings' and not public.is_notary());
alter policy "listings change" on storage.objects using (bucket_id = 'listings' and not public.is_notary());
alter policy "listings delete" on storage.objects using (bucket_id = 'listings' and not public.is_notary());

-- 4) Backup tables of removed receipts had no RLS (readable with the public key): lock them.
alter table public.receipts_removed_20261128 enable row level security;
alter table public.receipts_removed_20261130 enable row level security;
alter table public.receipts_removed_audit_20261130 enable row level security;
revoke all on public.receipts_removed_20261128, public.receipts_removed_20261130, public.receipts_removed_audit_20261130 from anon, authenticated;

commit;
