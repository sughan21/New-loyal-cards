-- Deletes everything about one customer, as the privacy policy promises.
-- Run by hand in the Supabase SQL editor after checking the request. Put their mobile number below.
-- There is no undo.
do $$
declare
  p10 text := right(regexp_replace('PUT-MOBILE-NUMBER-HERE', '\D', '', 'g'), 10);
  phones text[]; uid uuid; t text;
begin
  if length(p10) <> 10 then raise exception 'put the 10-digit mobile number in first'; end if;
  select array_agg(phone) into phones from public.customers where right(regexp_replace(phone, '\D', '', 'g'), 10) = p10;
  if phones is null then raise exception 'no card with this number'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'auth_user_id') then
    execute 'select auth_user_id from public.customers where phone = any($1) and auth_user_id is not null limit 1' into uid using phones;
  end if;
  foreach t in array array['customer_sessions','stamp_requests','vouchers','setup_codes','orders','feedback','customers'] loop
    if to_regclass('public.' || t) is not null then execute format('delete from public.%I where phone = any($1)', t) using phones; end if;
  end loop;
  if to_regclass('public.pin_attempts') is not null then
    delete from public.pin_attempts where right(regexp_replace(phone, '\D', '', 'g'), 10) = p10;
  end if;
  -- Never the shop's own sign-in, even if it was linked to a card.
  if uid is not null then
    delete from auth.users u where u.id = uid
      and not exists (select 1 from public.owners o where o.user_id = u.id)
      and not exists (select 1 from public.owner_emails e where lower(e.email) = lower(u.email));
  end if;
  raise notice 'deleted %', phones;
end $$;
