-- Orders and feedback in the database, server-side stamps and vouchers,
-- counter setup codes instead of empty / default passwords, and a required Gmail for every card.
-- Apply once, after 20261130_rls_hardening.sql. Safe to run again.

-- ---------------------------------------------------------------- tables
alter table public.customers add column if not exists auth_user_id uuid;
-- Birthday: day and month only, for one gift a year. The customer sets it once; only the shop changes it.
alter table public.customers add column if not exists bday_day smallint;
alter table public.customers add column if not exists bday_month smallint;
alter table public.customers add column if not exists bday_gift_year int;
create unique index if not exists customers_auth_user_id on public.customers(auth_user_id) where auth_user_id is not null;

create sequence if not exists public.order_no start 1001;
create table if not exists public.orders (
  id text primary key,
  phone text not null,
  customer_name text not null default '',
  items jsonb not null default '[]',
  total numeric not null default 0,
  fulfillment text not null default 'pickup',
  pickup_slot text,
  status text not null default 'placed' check (status in ('placed','ready','delivered')),
  created_at timestamptz not null default now()
);
alter table public.orders add column if not exists address text;
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  phone text not null,
  customer_name text not null default '',
  message text not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.vouchers (
  code text primary key,
  phone text not null,
  kind text not null check (kind in ('off20','off50','gift')),
  cycle int not null,
  status text not null default 'issued' check (status in ('issued','redeemed')),
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  unique (phone, kind, cycle)
);
create table if not exists public.setup_codes (
  phone text primary key,
  code_hash text not null,
  expires_at timestamptz not null,
  tries int not null default 0
);

alter table public.orders enable row level security;
alter table public.feedback enable row level security;
alter table public.vouchers enable row level security;
alter table public.setup_codes enable row level security;
revoke all on public.orders, public.feedback, public.vouchers, public.setup_codes from anon;
revoke all on public.setup_codes from authenticated;
grant select, update on public.orders, public.feedback to authenticated;
grant select on public.vouchers to authenticated;
drop policy if exists "Owner orders" on public.orders;
create policy "Owner orders" on public.orders for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "Owner feedback" on public.feedback;
create policy "Owner feedback" on public.feedback for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "Owner vouchers" on public.vouchers;
create policy "Owner vouchers" on public.vouchers for select to authenticated using (public.is_owner());

-- ---------------------------------------------------------------- no empty / default passwords
-- Sessions are kept: a phone that is already signed in is where that customer sees their setup code.
update public.customers set password = ''
  where password in ('password123', 'sha256:' || encode(extensions.digest('password123', 'sha256'), 'hex'));

-- Older cards still hold the password as typed.
update public.customers set password = 'sha256:' || encode(extensions.digest(password, 'sha256'), 'hex')
  where coalesce(password,'') <> '' and password not like 'sha256:%' and phone not like '\_\_%';

-- An out-of-date app must not blank a password or put the default back.
create or replace function public._keep_password() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  if new.password in ('password123', 'sha256:' || encode(extensions.digest('password123', 'sha256'), 'hex')) then
    new.password := case when tg_op = 'UPDATE' then old.password else '' end;
  elsif tg_op = 'UPDATE' and coalesce(new.password,'') = '' and coalesce(new.name,'') <> '__DELETED__' then
    new.password := old.password;
  end if;
  return new;
end $$;
drop trigger if exists keep_password on public.customers;
create trigger keep_password before insert or update on public.customers for each row execute function public._keep_password();

-- ---------------------------------------------------------------- helpers (not callable from the app)
create or replace function public._public_row(c public.customers) returns jsonb
language sql stable set search_path = public as $$
  select (to_jsonb(c) - 'password' - 'auth_user_id') || jsonb_build_object('linked', c.auth_user_id is not null,
    -- discounts earned on an earlier card and not used yet
    'saved', coalesce((select jsonb_agg(v.kind order by v.kind desc) from public.vouchers v where v.phone = c.phone
      and v.status = 'issued' and v.kind <> 'gift' and v.cycle < coalesce(c.gifts_earned,0)), '[]'::jsonb));
$$;

create or replace function public._history_line(p_type text, p_note text) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('date', to_char(now() at time zone 'Asia/Kolkata', 'FMDD Mon, HH24:MI'), 'type', p_type, 'note', p_note);
$$;

create or replace function public._grant_stamp(p_phone text, p_how text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c public.customers;
begin
  select * into c from public.customers where phone = p_phone for update;
  if not found or coalesce(c.stamps,0) >= 11 then return false; end if;
  update public.customers set
    stamps = coalesce(c.stamps,0) + 1,
    last_stamp_date = public._today_ist(),
    history = jsonb_build_array(public._history_line('stamp',
      'Store Purchase (' || p_how || ') - Tick #' || (coalesce(c.stamps,0) + 1) || ' of 11 Collected')) || coalesce(c.history,'[]'::jsonb),
    last_updated = (extract(epoch from now())*1000)::bigint
  where phone = p_phone;
  return true;
end $$;

create or replace function public._pin_ok(p_phone text, p_pin text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  if (select count(*) from public.pin_attempts where phone = p_phone and at > now() - interval '15 minutes') >= 5 then raise exception 'too many tries'; end if;
  select value into h from public.app_secrets where key = 'cashier_pin';
  if h is null or extensions.crypt(coalesce(p_pin,''), h) <> h then
    insert into public.pin_attempts(phone) values (p_phone);
    return false;
  end if;
  return true;
end $$;

-- A discount given before vouchers existed is only in the history (newest first, back to the last gift).
create or replace function public._given_before(p_history jsonb, p_kind text) returns boolean
language plpgsql immutable set search_path = public as $$
declare h jsonb;
begin
  for h in select value from jsonb_array_elements(coalesce(p_history,'[]'::jsonb)) with ordinality order by ordinality loop
    if h->>'type' = 'reward' then
      exit when strpos(upper(h->>'note'), 'GIFT') > 0;
      if strpos(upper(h->>'note'), case p_kind when 'off20' then '20% OFF' else '50% OFF' end) > 0 then return true; end if;
    end if;
  end loop;
  return false;
end $$;

create or replace function public._voucher(p_phone text, p_kind text) returns public.vouchers
language plpgsql security definer set search_path = public, extensions as $$
declare c public.customers; v public.vouchers; need int;
begin
  need := case p_kind when 'off20' then 5 when 'off50' then 8 when 'gift' then 11 end;
  if need is null then raise exception 'unknown reward'; end if;
  select * into c from public.customers where phone = p_phone for update;
  -- A discount left over from an earlier card is used first.
  select * into v from public.vouchers where phone = p_phone and kind = p_kind and kind <> 'gift' and status = 'issued'
    and cycle < coalesce(c.gifts_earned,0) order by cycle limit 1;
  if found then return v; end if;
  select * into v from public.vouchers where phone = p_phone and kind = p_kind and cycle = coalesce(c.gifts_earned,0);
  if found then return v; end if;
  if coalesce(c.stamps,0) < need then raise exception 'not enough stamps'; end if;
  insert into public.vouchers(code, phone, kind, cycle)
  values (upper(p_kind) || '-' || upper(encode(extensions.gen_random_bytes(4), 'hex')), p_phone, p_kind, coalesce(c.gifts_earned,0))
  returning * into v;
  return v;
end $$;

-- The one place a reward is spent. The voucher row says which customer it belongs to.
create or replace function public._redeem(p_code text, p_how text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v public.vouchers; c public.customers; need int; label text;
begin
  select * into v from public.vouchers where code = upper(trim(p_code)) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if v.status = 'redeemed' then return jsonb_build_object('ok', false, 'error', 'used'); end if;
  select * into c from public.customers where phone = v.phone for update;
  need := case v.kind when 'off20' then 5 when 'off50' then 8 else 11 end;
  -- A discount from an earlier card stays good. On the current card the stamps must still be there.
  if not found or coalesce(c.name,'') = '__DELETED__' or v.cycle > coalesce(c.gifts_earned,0)
     or (v.cycle < coalesce(c.gifts_earned,0) and v.kind = 'gift')
     or (v.cycle = coalesce(c.gifts_earned,0) and coalesce(c.stamps,0) < need) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  label := case v.kind when 'off20' then '20% OFF' when 'off50' then '50% OFF' else 'FREE GIFT' end;
  update public.vouchers set status = 'redeemed', redeemed_at = now() where code = v.code;
  -- The gift starts a new card, so unused discounts from the full card are saved first.
  if v.kind = 'gift' then
    insert into public.vouchers(code, phone, kind, cycle)
    select upper(k) || '-' || upper(encode(extensions.gen_random_bytes(4), 'hex')), v.phone, k, v.cycle
    from unnest(array['off20','off50']) k where not public._given_before(c.history, k)
    on conflict (phone, kind, cycle) do nothing;
  end if;
  -- Using a reward takes the day: no stamp on the same day.
  update public.customers set
    last_stamp_date = public._today_ist(),
    stamps = case when v.kind = 'gift' then 0 else stamps end,
    gifts_earned = coalesce(gifts_earned,0) + case when v.kind = 'gift' then 1 else 0 end,
    history = jsonb_build_array(public._history_line('reward', label || ' redeemed (' || p_how || ')')) || coalesce(history,'[]'::jsonb),
    last_updated = (extract(epoch from now())*1000)::bigint
  where phone = v.phone returning * into c;
  perform public._log_scan(v.phone, 'reward', v.kind);
  return jsonb_build_object('ok', true, 'kind', v.kind, 'phone', c.phone, 'name', c.name, 'row', public._public_row(c));
end $$;

-- Earned rewards do not expire. This says which one a visit would use: the gift on a full card, else one
-- discount (50% before 20%), including any saved from an earlier card. The rest wait for a later visit.
create or replace function public._due_reward(p_phone text) returns text
language plpgsql stable security definer set search_path = public as $$
declare c public.customers; k text;
begin
  select * into c from public.customers where phone = p_phone;
  if coalesce(c.stamps,0) >= 11 then return 'gift'; end if;
  if exists (select 1 from public.vouchers where phone = p_phone and status = 'redeemed'
      and (redeemed_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date) then return null; end if;
  foreach k in array array['off50','off20'] loop
    if exists (select 1 from public.vouchers where phone = p_phone and kind = k and status = 'issued' and cycle < coalesce(c.gifts_earned,0))
       or (coalesce(c.stamps,0) >= case k when 'off20' then 5 else 8 end
           and not public._given_before(c.history, k)
           and not exists (select 1 from public.vouchers where phone = p_phone and kind = k and cycle = coalesce(c.gifts_earned,0) and status = 'redeemed')) then
      return k;
    end if;
  end loop;
  return null;
end $$;

-- Uses it. Only called after the shop location was checked, or when the owner approved.
create or replace function public._claim_reward(p_phone text, p_how text) returns text
language plpgsql security definer set search_path = public as $$
declare v public.vouchers; k text;
begin
  perform 1 from public.customers where phone = p_phone for update;
  k := public._due_reward(p_phone);
  if k is null then return null; end if;
  v := public._voucher(p_phone, k);
  if v.status = 'redeemed' then return null; end if;
  if not coalesce((public._redeem(v.code, p_how)->>'ok')::boolean, false) then return null; end if;
  return k;
end $$;

-- ---------------------------------------------------------------- birthday
create or replace function public._bday_ok(p_day int, p_month int) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_month between 1 and 12 and p_day between 1 and (array[31,29,31,30,31,30,31,31,30,31,30,31])[p_month], false);
$$;

-- One gift per calendar year (India date), on the birthday. Called only after the shop location was
-- checked or the owner approved. A 29 February birthday is honoured on 28 February in other years.
create or replace function public._claim_birthday(p_phone text, p_how text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c public.customers; d date := (now() at time zone 'Asia/Kolkata')::date; y int := extract(year from d);
begin
  select * into c from public.customers where phone = p_phone for update;
  if c.bday_day is null or coalesce(c.bday_gift_year, 0) >= y then return false; end if;
  if not ((c.bday_month = extract(month from d) and c.bday_day = extract(day from d))
       or (c.bday_month = 2 and c.bday_day = 29 and to_char(d, 'MM-DD') = '02-28' and to_char(d + 1, 'MM-DD') = '03-01')) then
    return false;
  end if;
  -- The note must not say GIFT: _claim_reward reads that word as the end of a card.
  update public.customers set bday_gift_year = y, last_stamp_date = public._today_ist(),
    history = jsonb_build_array(public._history_line('reward', 'Birthday dessert given (' || p_how || ')')) || coalesce(history,'[]'::jsonb),
    last_updated = (extract(epoch from now())*1000)::bigint
  where phone = p_phone;
  perform public._log_scan(p_phone, 'reward', 'birthday');
  return true;
end $$;

create or replace function public.cust_set_birthday(p_token text, p_day int, p_month int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); c public.customers;
begin
  if not public._bday_ok(p_day, p_month) then return jsonb_build_object('ok', false, 'error', 'bad_date'); end if;
  update public.customers set bday_day = p_day, bday_month = p_month, last_updated = (extract(epoch from now())*1000)::bigint
  where phone = ph and bday_day is null returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'already_set'); end if;
  return jsonb_build_object('ok', true, 'row', public._public_row(c));
end $$;

-- The shop corrects or (with nulls) clears a birthday. A gift already given this year stays given.
create or replace function public.owner_set_birthday(p_phone text, p_day int, p_month int) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  ph := public._find_phone(p_phone);
  if ph is null or not (public._bday_ok(p_day, p_month) or (p_day is null and p_month is null)) then return false; end if;
  update public.customers set bday_day = p_day, bday_month = p_month, last_updated = (extract(epoch from now())*1000)::bigint where phone = ph;
  return true;
end $$;

-- Everything about one customer, by the last 10 digits of the mobile number.
-- supabase/delete_customer.sql does the same by hand. Only the two functions below may call this.
create or replace function public._delete_customer(p10 text, p_signed_in uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare phones text[]; uids uuid[];
begin
  if p10 is null or length(p10) <> 10 then return false; end if;
  select array_agg(phone), array_remove(array_agg(auth_user_id) || p_signed_in, null) into phones, uids
    from public.customers where right(regexp_replace(phone, '\D', '', 'g'), 10) = p10 and phone not like '\_\_%';
  if phones is null then return false; end if;
  delete from public.customer_sessions where phone = any(phones);
  delete from public.stamp_requests where phone = any(phones);
  delete from public.vouchers where phone = any(phones);
  delete from public.setup_codes where phone = any(phones);
  delete from public.orders where phone = any(phones);
  delete from public.feedback where phone = any(phones);
  -- Failed sign-in attempts, on the live database only.
  if to_regclass('public.pin_attempts') is not null then
    execute 'delete from public.pin_attempts where right(regexp_replace(phone, ''\D'', '''', ''g''), 10) = $1' using p10;
  end if;
  delete from public.customers where phone = any(phones);
  -- Never the shop's own sign-in, and never a sign-in that another card still uses.
  delete from auth.users u where u.id = any(uids)
    and not exists (select 1 from public.owners o where o.user_id = u.id)
    and not exists (select 1 from public.owner_emails e where lower(e.email) = lower(u.email))
    and not exists (select 1 from public.customers c where c.auth_user_id = u.id);
  return true;
end $$;

create or replace function public.owner_delete_customer(p_phone text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  return public._delete_customer(right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10), null);
end $$;

-- "Delete my account" in the app. The card is the one the session token belongs to; the caller
-- cannot name another.
create or replace function public.cust_delete_account(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token);
begin
  return public._delete_customer(right(regexp_replace(ph, '\D', '', 'g'), 10), auth.uid());
end $$;

-- The signed-in user's confirmed Gmail, or null. Confirmed means Google sign-in (or an email link)
-- proved it, so "Confirm email" must stay on in Supabase Auth.
create or replace function public._my_gmail() returns text
language sql stable security definer set search_path = public as $$
  select lower(email) from auth.users
  where id = auth.uid() and email_confirmed_at is not null and lower(email) ~ '@(gmail|googlemail)\.com$';
$$;

-- ---------------------------------------------------------------- customer account
create or replace function public.cust_register(p_row jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare bd int := case when p_row->>'bday_day' ~ '^\d{1,2}$' then (p_row->>'bday_day')::int end;
  bm int := case when p_row->>'bday_month' ~ '^\d{1,2}$' then (p_row->>'bday_month')::int end;
  ph text := trim(p_row->>'phone'); pw text := coalesce(p_row->>'password',''); code text := coalesce(trim(p_row->>'setup_code'),'');
  ex public.customers; s public.setup_codes; c public.customers; uid uuid := auth.uid();
begin
  if ph is null or ph !~ '^\d{10,12}$' then raise exception 'bad phone'; end if;
  if pw !~ '^sha256:[0-9a-f]{64}$' or pw = 'sha256:' || encode(extensions.digest('password123', 'sha256'), 'hex') then
    raise exception 'choose another password';
  end if;
  if public._my_gmail() is null then return jsonb_build_object('error', 'needs_gmail'); end if;
  select * into ex from public.customers where phone = coalesce(public._find_phone(ph), ph) for update;
  if exists (select 1 from public.customers where auth_user_id = uid and coalesce(name,'') <> '__DELETED__' and phone is distinct from ex.phone) then
    return jsonb_build_object('error', 'gmail_used');
  end if;
  update public.customers set auth_user_id = null where auth_user_id = uid and name = '__DELETED__';
  if ex.phone is not null and coalesce(ex.name,'') <> '__DELETED__' then
    -- An existing card can only be claimed or reset with the code the cashier hands out.
    if code = '' then
      return jsonb_build_object('error', case when coalesce(ex.password,'') = '' then 'needs_code' else 'exists' end);
    end if;
    select * into s from public.setup_codes where phone = ex.phone for update;
    if not found or s.expires_at < now() or s.tries >= 5 then return jsonb_build_object('error', 'bad_code'); end if;
    if extensions.crypt(code, s.code_hash) <> s.code_hash then
      update public.setup_codes set tries = tries + 1 where phone = ex.phone;
      return jsonb_build_object('error', 'bad_code');
    end if;
    delete from public.setup_codes where phone = ex.phone;
    delete from public.customer_sessions where phone = ex.phone;
    update public.customers set password = pw, auth_user_id = uid,
      device_name = p_row->>'device_name', device_id = p_row->>'device_id', last_updated = (extract(epoch from now())*1000)::bigint
      where phone = ex.phone returning * into c;
  else
    insert into public.customers(phone, name, password, stamps, gifts_earned, member_id, history, last_stamp_date, last_updated, device_name, device_id, auth_user_id)
    values (coalesce(ex.phone, ph), p_row->>'name', pw, 1, 0, p_row->>'member_id',
      jsonb_build_array(public._history_line('stamp', 'Welcome Reward: Tick #1 of 11')),
      public._today_ist(), (extract(epoch from now())*1000)::bigint, p_row->>'device_name', p_row->>'device_id', uid)
    on conflict (phone) do update set name = excluded.name, password = excluded.password, stamps = 1, gifts_earned = 0,
      member_id = excluded.member_id, history = excluded.history, bday_day = null, bday_month = null, bday_gift_year = null, auth_user_id = excluded.auth_user_id, last_updated = excluded.last_updated
    returning * into c;
    delete from public.vouchers where phone = c.phone;
  end if;
  if public._bday_ok(bd, bm) then
    update public.customers set bday_day = bd, bday_month = bm where phone = c.phone and bday_day is null;
    select * into c from public.customers where phone = c.phone;
  end if;
  return jsonb_build_object('token', public._new_session(c.phone), 'row', public._public_row(c));
end $$;

create or replace function public.cust_login(p_phone text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c public.customers; ph text;
begin
  ph := public._find_phone(p_phone);
  if ph is null then return null; end if;
  select * into c from public.customers where phone = ph;
  -- Ten wrong passwords in 15 minutes lock this number's password sign-in for a while.
  if (select count(*) from public.pin_attempts where phone = 'pw:' || ph and at > now() - interval '15 minutes') >= 10 then
    return jsonb_build_object('ok', false, 'locked', true);
  end if;
  if not public._pw_ok(c.password, p_password) then
    delete from public.pin_attempts where at < now() - interval '1 day';
    insert into public.pin_attempts(phone) values ('pw:' || ph);
    return jsonb_build_object('ok', false);
  end if;
  delete from public.pin_attempts where phone = 'pw:' || ph;
  if c.password not like 'sha256:%' then
    update public.customers set password = 'sha256:' || encode(extensions.digest(p_password, 'sha256'), 'hex') where phone = ph returning * into c;
  end if;
  return jsonb_build_object('ok', true, 'token', public._new_session(ph), 'row', public._public_row(c) || jsonb_build_object('password', c.password));
end $$;

create or replace function public.cust_needs_password(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers where phone = public._find_phone(p_phone) and coalesce(password,'') = '');
$$;

create or replace function public.cust_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers;
begin
  select * into c from public.customers where phone = public._session_phone(p_token);
  return public._public_row(c);
end $$;

-- Name, device and password only. Stamps and rewards are never taken from the customer's phone.
create or replace function public.cust_save(p_token text, p_row jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); c public.customers; ver text := left(p_row->'history'->0->>'appVersion', 20);
begin
  -- Choosing a password on a cleared card ends its code and signs out every other phone.
  if coalesce(p_row->>'password','') ~ '^sha256:[0-9a-f]{64}$'
     and exists (select 1 from public.customers where phone = ph and coalesce(password,'') = '') then
    delete from public.setup_codes where phone = ph;
    delete from public.customer_sessions where phone = ph and token <> p_token;
  end if;
  update public.customers set
    name = coalesce(nullif(left(p_row->>'name', 80),''), name),
    history = case when ver ~ '^[0-9.]+$' and jsonb_array_length(coalesce(history,'[]'::jsonb)) > 0
                   then jsonb_set(history, '{0,appVersion}', to_jsonb(ver)) else history end,
    device_name = coalesce(left(p_row->>'device_name', 80), device_name),
    device_id = coalesce(left(p_row->>'device_id', 80), device_id),
    password = case when coalesce(p_row->>'password','') ~ '^sha256:[0-9a-f]{64}$' then p_row->>'password' else password end,
    last_updated = (extract(epoch from now())*1000)::bigint
  where phone = ph returning * into c;
  return public._public_row(c);
end $$;

-- Each card is linked to one Gmail, once.
create or replace function public.cust_link_auth(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); uid uuid := auth.uid(); c public.customers;
begin
  if uid is null then raise exception 'sign in with Google first'; end if;
  if public._my_gmail() is null then return jsonb_build_object('ok', false, 'error', 'not_gmail'); end if;
  update public.customers set auth_user_id = null where auth_user_id = uid and name = '__DELETED__';
  select * into c from public.customers where phone = ph for update;
  if c.auth_user_id = uid then return jsonb_build_object('ok', true); end if;
  if c.auth_user_id is not null then return jsonb_build_object('ok', false, 'error', 'card_already_linked'); end if;
  if exists (select 1 from public.customers where auth_user_id = uid) then return jsonb_build_object('ok', false, 'error', 'login_used_elsewhere'); end if;
  update public.customers set auth_user_id = uid where phone = ph;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cust_auth_login() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.customers;
begin
  if auth.uid() is null then raise exception 'sign in with Google first'; end if;
  select * into c from public.customers where auth_user_id = auth.uid() and coalesce(name,'') <> '__DELETED__';
  if not found then return null; end if;
  return jsonb_build_object('token', public._new_session(c.phone), 'row', public._public_row(c));
end $$;

create or replace function public._new_setup_code(p_phone text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare code text; n bigint;
begin
  n := ('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint;
  code := lpad((n % 1000000)::text, 6, '0');
  insert into public.setup_codes(phone, code_hash, expires_at, tries)
  values (p_phone, extensions.crypt(code, extensions.gen_salt('bf')), now() + interval '24 hours', 0)
  on conflict (phone) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0;
  return code;
end $$;

create or replace function public.owner_make_setup_code(p_phone text) returns text
language plpgsql security definer set search_path = public as $$
declare ph text;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  ph := public._find_phone(p_phone);
  if ph is null then raise exception 'no such customer'; end if;
  return public._new_setup_code(ph);
end $$;

-- A customer's own code, only for a phone already signed in to a card whose password was cleared.
-- Knowing the phone number is not enough: this needs that phone's session token.
create or replace function public.cust_my_setup_code(p_token text) returns text
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token);
begin
  if not exists (select 1 from public.customers where phone = ph and coalesce(password,'') = '') then return null; end if;
  return public._new_setup_code(ph);
end $$;

-- ---------------------------------------------------------------- stamps
-- The first scan of the day at the shop adds a stamp. Anything else waits for the owner.
-- Every scan is kept in stamp_requests, so the owner's dashboard can show the day.
alter table public.stamp_requests add column if not exists reason text;

-- Midnight today in India, in the same milliseconds as stamp_requests.timestamp.
create or replace function public._day_start_ms() returns bigint
language sql stable set search_path = public as $$
  select (extract(epoch from (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'))*1000)::bigint;
$$;

create or replace function public._log_scan(p_phone text, p_status text, p_reason text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare c public.customers; rid text := 'req_' || encode(extensions.gen_random_bytes(12), 'hex'); t timestamp := now() at time zone 'Asia/Kolkata';
begin
  select * into c from public.customers where phone = p_phone;
  insert into public.stamp_requests(id, phone, name, member_id, current_stamps, time_str, date_str, timestamp, status, reason)
  values (rid, p_phone, c.name, c.member_id, c.stamps, to_char(t, 'HH12:MI AM'), to_char(t, 'FMDD Mon YYYY'),
    (extract(epoch from now())*1000)::bigint, p_status, p_reason);
  return rid;
end $$;

-- What one visit gives: one reward if one is waiting (birthday first, as it is only for that day),
-- otherwise one stamp. Never both. Only called after the location was checked, or when the owner approved.
create or replace function public._visit(p_phone text, p_how text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bday boolean; reward text; stamped boolean := false;
begin
  bday := public._claim_birthday(p_phone, p_how);
  if not bday then reward := public._claim_reward(p_phone, p_how); end if;
  if not bday and reward is null then stamped := public._grant_stamp(p_phone, p_how); end if;
  return jsonb_build_object('stamped', stamped, 'reward', reward, 'birthday', bday);
end $$;

-- A customer scanned the shop's QR. Where they are is used for this check only and is not stored.
-- One scan a day: it gives one stamp or one reward. Any later scan that day gives nothing.
create or replace function public.cust_scan(p_token text, p_store text, p_lat double precision, p_lng double precision, p_accuracy double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); c public.customers; shop text; why text; rid text; got jsonb;
  slat double precision; slng double precision; radius double precision; dist double precision;
begin
  if coalesce(p_store,'') not like 'LOYALTY-REWARD-%' then return jsonb_build_object('result', 'bad_code'); end if;
  -- The lock makes two scans at the same moment count one after the other.
  select * into c from public.customers where phone = ph for update;
  if coalesce(c.last_stamp_date,'') = public._today_ist() then return jsonb_build_object('result', 'once_a_day'); end if;

  select value into shop from public.app_secrets where key = 'shop_location';
  if shop is null then
    why := 'shop_not_set';
  elsif p_lat is null or p_lng is null then
    why := 'no_location';
  else
    slat := split_part(shop, ',', 1)::double precision;
    slng := split_part(shop, ',', 2)::double precision;
    radius := split_part(shop, ',', 3)::double precision;
    dist := 2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(p_lat - slat) / 2), 2) +
      cos(radians(slat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - slng) / 2), 2))));
    if dist - greatest(coalesce(p_accuracy, 0), 0) > radius then
      return jsonb_build_object('result', 'away', 'distance', round(dist));
    end if;
    if dist > radius or coalesce(p_accuracy, 1000000) > 100 then why := 'weak_location'; end if;
  end if;

  if why is null then
    got := public._visit(ph, 'Shop QR');
    if (got->>'stamped')::boolean then perform public._log_scan(ph, 'auto', 'first_visit'); end if;
    -- An earlier "could not check location" request from today is now answered.
    update public.stamp_requests set status = 'replaced' where phone = ph and status = 'pending' and timestamp >= public._day_start_ms();
    select * into c from public.customers where phone = ph;
    return jsonb_build_object('result', case when (got->>'stamped')::boolean then 'stamped'
        when got->>'reward' is not null or (got->>'birthday')::boolean then 'reward' else 'full' end,
      'reward', got->>'reward', 'birthday', (got->>'birthday')::boolean, 'row', public._public_row(c));
  end if;

  -- Scanning again while waiting does not pile up requests.
  select id into rid from public.stamp_requests where phone = ph and status = 'pending' and timestamp >= public._day_start_ms()
    order by timestamp desc limit 1;
  if rid is null then
    if (select count(*) from public.stamp_requests where phone = ph and status not in ('auto','reward') and timestamp >= public._day_start_ms()) >= 4 then
      return jsonb_build_object('result', 'limit');
    end if;
    rid := public._log_scan(ph, 'pending', why);
  end if;
  return jsonb_build_object('result', 'request', 'id', rid, 'reason', why);
end $$;

-- Rewards used today, so the customer's phone can show the same thing as the owner's.
create or replace function public.cust_rewards_today(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', reason, 'name', name, 'time', time_str, 'date', date_str) order by timestamp), '[]'::jsonb)
  from public.stamp_requests
  where phone = public._session_phone(p_token) and status = 'reward' and timestamp >= public._day_start_ms();
$$;

-- App version 1.6.27 does not send a location, so its requests always go to the owner.
create or replace function public.cust_request(p_token text, p_req jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); c public.customers;
begin
  select * into c from public.customers where phone = ph;
  if coalesce(c.last_stamp_date,'') = public._today_ist() then return false; end if;
  if (select count(*) from public.stamp_requests where phone = ph and status = 'pending'
        and timestamp > (extract(epoch from now() - interval '12 hours')*1000)::bigint) >= 3 then return false; end if;
  insert into public.stamp_requests(id, phone, name, member_id, current_stamps, time_str, date_str, timestamp, status, reason)
  values (left(coalesce(p_req->>'id', 'req_' || (extract(epoch from now())*1000)::bigint), 80), ph, c.name, c.member_id, c.stamps,
    left(p_req->>'timeStr', 20), left(p_req->>'dateStr', 30), (extract(epoch from now())*1000)::bigint, 'pending', 'old_app');
  return true;
end $$;

create or replace function public.owner_resolve_request(p_id text, p_action text) returns boolean
language plpgsql security definer set search_path = public as $$
declare r public.stamp_requests; was text; today boolean; had boolean; got jsonb;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  if p_action not in ('approved','declined') then raise exception 'bad action'; end if;
  update public.stamp_requests set status = p_action where id = p_id and status = 'pending' returning * into r;
  if not found then return false; end if;
  if p_action = 'approved' then
    select last_stamp_date into was from public.customers where phone = r.phone;
    today := r.timestamp >= public._day_start_ms();
    -- One a day: nothing more if the day of this request already gave a stamp or a reward.
    had := (today and coalesce(was,'') = public._today_ist()) or exists (select 1 from public.stamp_requests s
      where s.phone = r.phone and s.id <> r.id and s.status in ('auto','approved','reward')
        and (to_timestamp(s.timestamp / 1000.0) at time zone 'Asia/Kolkata')::date = (to_timestamp(r.timestamp / 1000.0) at time zone 'Asia/Kolkata')::date);
    if had then
      update public.stamp_requests set status = 'replaced' where id = p_id;
      return false;
    end if;
    -- An old request only adds its stamp: a reward is not spent while the customer is not there.
    if today then got := public._visit(r.phone, 'Owner Approved');
    else got := jsonb_build_object('stamped', public._grant_stamp(r.phone, 'Owner Approved')); end if;
    if not (got->>'stamped')::boolean and got->>'reward' is null and not coalesce((got->>'birthday')::boolean, false) then
      -- Card already full: leave the request as it was.
      update public.stamp_requests set status = 'pending' where id = p_id;
      return false;
    end if;
    -- Approving an earlier day's visit must not use up today's scan.
    if not today then update public.customers set last_stamp_date = was where phone = r.phone; end if;
  end if;
  return true;
end $$;

-- What the owner's Approvals dashboard shows: today's scans, plus anything still waiting.
create or replace function public.owner_stamp_log() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'phone', phone, 'name', name, 'stamps', current_stamps,
      'status', status, 'reason', reason, 'time', time_str, 'date', date_str, 'timestamp', timestamp) order by timestamp desc)
    from public.stamp_requests
    where timestamp >= public._day_start_ms()
       or (status = 'pending' and timestamp >= public._day_start_ms() - 7 * 86400000::bigint)), '[]'::jsonb);
end $$;

create or replace function public.owner_set_shop_location(p_lat double precision, p_lng double precision, p_radius int default 100) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  if p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 or coalesce(p_radius, 0) not between 30 and 1000 then
    raise exception 'bad location';
  end if;
  insert into public.app_secrets(key, value) values ('shop_location', p_lat || ',' || p_lng || ',' || p_radius)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return true;
end $$;

create or replace function public.owner_shop_location() returns jsonb
language plpgsql security definer set search_path = public as $$
declare shop text;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  select value into shop from public.app_secrets where key = 'shop_location';
  if shop is null then return null; end if;
  return jsonb_build_object('lat', split_part(shop, ',', 1)::double precision, 'lng', split_part(shop, ',', 2)::double precision,
    'radius', split_part(shop, ',', 3)::int);
end $$;

-- ---------------------------------------------------------------- rewards
create or replace function public.cust_voucher(p_token text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.vouchers;
begin
  v := public._voucher(public._session_phone(p_token), p_kind);
  return jsonb_build_object('code', v.code, 'kind', v.kind, 'status', v.status);
end $$;

-- There is no cashier PIN: only the signed-in owner spends a voucher.
drop function if exists public.cust_pin_redeem(text,text,text);
drop function if exists public.cust_pin_approve(text,text,text);
drop function if exists public._pin_ok(text,text);
drop function if exists public.owner_set_cashier_pin(text);
drop function if exists public.owner_pin_is_set();
delete from public.app_secrets where key = 'cashier_pin';

create or replace function public.owner_redeem_voucher(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  return public._redeem(p_code, 'Counter');
end $$;

-- Owner tapping a reward on a customer's card.
create or replace function public.owner_redeem_for(p_phone text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.vouchers; ph text;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  ph := public._find_phone(p_phone);
  if ph is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v := public._voucher(ph, p_kind);
  return public._redeem(v.code, 'Counter');
end $$;

-- ---------------------------------------------------------------- orders and feedback
-- The menu the shop saved, or the printed one until they save their own.
create or replace function public._menu() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(
    (select history->0->'value' from public.customers
      where phone = '__APP_CONFIG_MENU__'
        and case when jsonb_typeof(history->0->'value') = 'array' then jsonb_array_length(history->0->'value') > 0 else false end),
    '[
  {"id":"classic-tres","name":"Classic Tres Leches","price":160},
  {"id":"biscoff-tres","name":"Biscoff Tres Leches","price":160},
  {"id":"rose-tres","name":"Rose Milk Tres Leches","price":160},
  {"id":"mango-tres","name":"Mango Tres Leches (Seasonal Only)","price":160},
  {"id":"tiramisu","name":"Tiramisu","price":180},
  {"id":"triple-choco-cake","name":"Triple Chocolate Cake","price":150},
  {"id":"cloud-cake","name":"Cloud Cake","price":175},
  {"id":"matilda-cake","name":"Matilda Cake","price":170},
  {"id":"cheesecake","name":"Cheesecake (Classic, Chocolate, Nutella)","price":160},
  {"id":"london-caramel","name":"London Caramell Cake","price":150},
  {"id":"triple-choco-cubes","name":"Triple Choco Brownie Cubes","price":150},
  {"id":"triple-choco-banana","name":"Triple Chocolate Banana","price":70},
  {"id":"triple-choco-strawberry","name":"Triple Chocolate Strawberry","price":140},
  {"id":"triple-choco-brownie","name":"Triple Choco Brownie","price":100},
  {"id":"classic-brownie","name":"Classic Brownie","price":70},
  {"id":"hot-choco-brownie","name":"Hot Chocolate Brownie","price":150},
  {"id":"triple-choco-marshmallow","name":"Triple Chocolate Marshmallow","price":70},
  {"id":"puddle-cake","name":"Puddle Cake","price":150},
  {"id":"brownie-icecream","name":"Brownie with Ice-Cream","price":100},
  {"id":"hot-choc","name":"Hot Chocolate","price":120},
  {"id":"hot-choc-cookies","name":"Hot Chocolate with Cookies","price":140},
  {"id":"scoop-cookie","name":"Scoop Cookie","price":150},
  {"id":"scoop-cookie-icecream","name":"Scoop Cookie Ice-Cream","price":180},
  {"id":"cold-milo","name":"Cold Milo","price":140},
  {"id":"nutella-shake","name":"Nutella Shake","price":140},
  {"id":"biscoff-shake","name":"Biscoff Shake","price":160},
  {"id":"strawberry-shake","name":"Strawberry Shake","price":160},
  {"id":"brownie-shake","name":"Brownie Shake","price":150},
  {"id":"korean-cheese-bun","name":"Korean Cheese Bun","price":120},
  {"id":"fried-veg-momos","name":"Fried Veg Momos","price":70},
  {"id":"fried-chicken-momos","name":"Fried Chicken Momos","price":89},
  {"id":"classic-fries","name":"Classic French Fries","price":79},
  {"id":"peri-peri-fries","name":"Peri Peri Fries","price":99},
  {"id":"triple-delight-platter","name":"Triple Delight Platter","price":300}
]'::jsonb);
$$;
revoke all on function public._menu() from public, anon, authenticated;

-- The phone sends what was picked; names and prices come from the shop's menu and Today's Special.
create or replace function public.cust_place_order(p_token text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); o public.orders; lines jsonb := p_order->'lines';
  menu jsonb := public._menu(); special jsonb; line jsonb; item jsonb;
  sp_name text; sp_price numeric; nm text; price numeric; qty int; items jsonb := '[]'; total numeric := 0;
  delivery boolean := coalesce(p_order->>'fulfillment' = 'delivery', false);
  addr text := btrim(coalesce(p_order->>'address', ''));
begin
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 50
     or length(lines::text) > 4000 then raise exception 'bad order'; end if;
  if delivery and length(addr) < 10 then raise exception 'need address'; end if;
  select history->0->'value' into special from public.customers where phone = '__APP_CONFIG_SPECIAL__';
  sp_name := lower(btrim(coalesce(special->>'name', '')));
  if special->>'price' ~ '^\d{1,5}(\.\d{1,2})?$' then sp_price := nullif((special->>'price')::numeric, 0); end if;
  for line in select value from jsonb_array_elements(lines) loop
    if coalesce(line->>'qty', '') !~ '^\d{1,2}$' or (line->>'qty')::int not between 1 and 20 then raise exception 'bad order'; end if;
    qty := (line->>'qty')::int;
    if line->>'id' = 'today-special' then
      if sp_name = '' or sp_price is null then raise exception 'not on menu'; end if;
      nm := btrim(special->>'name'); price := sp_price;
    else
      select value into item from jsonb_array_elements(menu)
        where value->>'id' = line->>'id' and coalesce(value->>'enabled', 'true') <> 'false' limit 1;
      if item is null then raise exception 'not on menu'; end if;
      nm := item->>'name';
      price := greatest(coalesce((item->>'price')::numeric, 0), 0);
      if sp_price is not null and lower(btrim(nm)) = sp_name then price := sp_price; end if;
    end if;
    items := items || to_jsonb(qty || '× ' || nm);
    total := total + qty * price;
  end loop;
  if (select count(*) from public.orders where phone = ph and status <> 'delivered' and created_at > now() - interval '12 hours') >= 5 then
    raise exception 'too many open orders';
  end if;
  insert into public.orders(id, phone, customer_name, items, total, fulfillment, pickup_slot, address)
  select 'ORD-' || nextval('public.order_no'), ph, coalesce(name,''), items, total,
    case when delivery then 'delivery' else 'pickup' end,
    left(p_order->>'pickupSlot', 30),
    case when delivery then left(addr, 300) end
  from public.customers where phone = ph
  returning * into o;
  return to_jsonb(o);
end $$;

create or replace function public.cust_my_orders(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at desc), '[]'::jsonb)
  from (select * from public.orders where phone = public._session_phone(p_token) order by created_at desc limit 20) o;
$$;

create or replace function public.cust_feedback(p_token text, p_message text) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); msg text := left(trim(coalesce(p_message,'')), 1000);
begin
  if msg = '' then return false; end if;
  if (select count(*) from public.feedback where phone = ph and created_at > now() - interval '1 day') >= 10 then return false; end if;
  insert into public.feedback(phone, customer_name, message)
  select ph, coalesce(name,''), msg from public.customers where phone = ph;
  return true;
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function
  public._keep_password(), public._public_row(public.customers), public._history_line(text,text),
  public._my_gmail(), public._new_setup_code(text), public._grant_stamp(text,text), public._voucher(text,text), public._redeem(text,text), public._claim_reward(text,text),
  public._given_before(jsonb,text), public._due_reward(text), public._visit(text,text), public._day_start_ms(), public._log_scan(text,text,text), public._bday_ok(int,int), public._claim_birthday(text,text),
  public._delete_customer(text,uuid)
  from public, anon, authenticated;
revoke execute on function
  public.owner_make_setup_code(text), public.owner_resolve_request(text,text), public.owner_redeem_voucher(text),
  public.owner_redeem_for(text,text), public.cust_link_auth(text), public.cust_auth_login(),
  public.owner_stamp_log(), public.owner_set_shop_location(double precision,double precision,int), public.owner_shop_location(),
  public.owner_set_birthday(text,int,int), public.owner_delete_customer(text)
  from public, anon;
grant execute on function
  public.owner_make_setup_code(text), public.owner_resolve_request(text,text), public.owner_redeem_voucher(text),
  public.owner_redeem_for(text,text), public.cust_link_auth(text), public.cust_auth_login(),
  public.owner_stamp_log(), public.owner_set_shop_location(double precision,double precision,int), public.owner_shop_location(),
  public.owner_set_birthday(text,int,int), public.owner_delete_customer(text)
  to authenticated;
grant execute on function
  public.cust_register(jsonb), public.cust_login(text,text), public.cust_get(text), public.cust_save(text,jsonb),
  public.cust_request(text,jsonb), public.cust_scan(text,text,double precision,double precision,double precision), public.cust_voucher(text,text),
  public.cust_rewards_today(text), public.cust_set_birthday(text,int,int),
  public.cust_place_order(text,jsonb), public.cust_my_orders(text),
  public.cust_feedback(text,text), public.cust_needs_password(text), public.cust_my_setup_code(text),
  public.cust_delete_account(text)
  to anon, authenticated;
