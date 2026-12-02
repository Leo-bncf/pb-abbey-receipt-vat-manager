-- SECURITY DEFINER functions bypass RLS: refuse them to the notary explicitly.
do $$
declare f record; def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('confirm_bank_match','match_bank_transactions','refresh_actions') loop
    def := pg_get_functiondef(f.oid);
    if def like '%is_notary()%' then continue; end if;
    def := regexp_replace(def, '\mbegin\M', 'begin if public.is_notary() then raise exception ''not allowed''; end if;', 'i');
    execute def;
  end loop;
end $$;
