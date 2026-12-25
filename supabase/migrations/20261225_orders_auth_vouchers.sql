-- Orders and feedback in the database, server-side stamps and vouchers,
-- counter setup codes instead of empty / default passwords, and a required Gmail for every card.
-- Apply once, after 20261130_rls_hardening.sql. Safe to run again.

-- ---------------------------------------------------------------- tables
alter table public.customers add column if not exists auth_user_id uuid;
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
  select (to_jsonb(c) - 'password' - 'auth_user_id') || jsonb_build_object('linked', c.auth_user_id is not null);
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

create or replace function public._voucher(p_phone text, p_kind text) returns public.vouchers
language plpgsql security definer set search_path = public, extensions as $$
declare c public.customers; v public.vouchers; need int;
begin
  need := case p_kind when 'off20' then 5 when 'off50' then 8 when 'gift' then 11 end;
  if need is null then raise exception 'unknown reward'; end if;
  select * into c from public.customers where phone = p_phone for update;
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
language plpgsql security definer set search_path = public as $$
declare v public.vouchers; c public.customers; need int; label text;
begin
  select * into v from public.vouchers where code = upper(trim(p_code)) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if v.status = 'redeemed' then return jsonb_build_object('ok', false, 'error', 'used'); end if;
  select * into c from public.customers where phone = v.phone for update;
  need := case v.kind when 'off20' then 5 when 'off50' then 8 else 11 end;
  if not found or coalesce(c.name,'') = '__DELETED__' or v.cycle <> coalesce(c.gifts_earned,0) or coalesce(c.stamps,0) < need then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  label := case v.kind when 'off20' then '20% OFF' when 'off50' then '50% OFF' else 'FREE GIFT' end;
  update public.vouchers set status = 'redeemed', redeemed_at = now() where code = v.code;
  update public.customers set
    stamps = case when v.kind = 'gift' then 0 else stamps end,
    gifts_earned = coalesce(gifts_earned,0) + case when v.kind = 'gift' then 1 else 0 end,
    history = jsonb_build_array(public._history_line('reward', label || ' redeemed (' || p_how || ')')) || coalesce(history,'[]'::jsonb),
    last_updated = (extract(epoch from now())*1000)::bigint
  where phone = v.phone returning * into c;
  return jsonb_build_object('ok', true, 'kind', v.kind, 'phone', c.phone, 'name', c.name, 'row', public._public_row(c));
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
declare ph text := trim(p_row->>'phone'); pw text := coalesce(p_row->>'password',''); code text := coalesce(trim(p_row->>'setup_code'),'');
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
      member_id = excluded.member_id, history = excluded.history, auth_user_id = excluded.auth_user_id, last_updated = excluded.last_updated
    returning * into c;
    delete from public.vouchers where phone = c.phone;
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
  if not public._pw_ok(c.password, p_password) then return jsonb_build_object('ok', false); end if;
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
create or replace function public.cust_request(p_token text, p_req jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); c public.customers;
begin
  select * into c from public.customers where phone = ph;
  if (select count(*) from public.stamp_requests where phone = ph and status = 'pending'
        and timestamp > (extract(epoch from now() - interval '12 hours')*1000)::bigint) >= 3 then return false; end if;
  insert into public.stamp_requests(id, phone, name, member_id, current_stamps, time_str, date_str, timestamp, status)
  values (left(coalesce(p_req->>'id', 'req_' || (extract(epoch from now())*1000)::bigint), 80), ph, c.name, c.member_id, c.stamps,
    left(p_req->>'timeStr', 20), left(p_req->>'dateStr', 30), (extract(epoch from now())*1000)::bigint, 'pending');
  return true;
end $$;

create or replace function public.cust_pin_approve(p_token text, p_id text, p_pin text) returns boolean
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); rid text;
begin
  if not public._pin_ok(ph, p_pin) then return false; end if;
  select id into rid from public.stamp_requests where phone = ph and status = 'pending' and (p_id is null or id = p_id)
    order by timestamp desc limit 1 for update;
  -- A request the owner already handled must not give a second stamp.
  if rid is null and p_id is not null and exists (select 1 from public.stamp_requests where id = p_id and phone = ph) then return false; end if;
  if rid is not null then update public.stamp_requests set status = 'approved' where id = rid; end if;
  return public._grant_stamp(ph, 'Cashier PIN');
end $$;

create or replace function public.owner_resolve_request(p_id text, p_action text) returns boolean
language plpgsql security definer set search_path = public as $$
declare r public.stamp_requests;
begin
  if not public.is_owner() then raise exception 'not owner'; end if;
  if p_action not in ('approved','declined') then raise exception 'bad action'; end if;
  update public.stamp_requests set status = p_action where id = p_id and status = 'pending' returning * into r;
  if not found then return false; end if;
  if p_action = 'approved' then perform public._grant_stamp(r.phone, 'Owner Approved'); end if;
  return true;
end $$;

-- ---------------------------------------------------------------- rewards
create or replace function public.cust_voucher(p_token text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.vouchers;
begin
  v := public._voucher(public._session_phone(p_token), p_kind);
  return jsonb_build_object('code', v.code, 'kind', v.kind, 'status', v.status);
end $$;

create or replace function public.cust_pin_redeem(p_token text, p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token);
begin
  if not exists (select 1 from public.vouchers where code = upper(trim(p_code)) and phone = ph) then
    return jsonb_build_object('ok', false, 'error', 'unknown');
  end if;
  if not public._pin_ok(ph, p_pin) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return public._redeem(p_code, 'Cashier PIN');
end $$;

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
create or replace function public.cust_place_order(p_token text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := public._session_phone(p_token); o public.orders; items jsonb := p_order->'items';
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 50
     or length(items::text) > 4000 then raise exception 'bad order'; end if;
  if (select count(*) from public.orders where phone = ph and status <> 'delivered' and created_at > now() - interval '12 hours') >= 5 then
    raise exception 'too many open orders';
  end if;
  insert into public.orders(id, phone, customer_name, items, total, fulfillment, pickup_slot)
  select 'ORD-' || nextval('public.order_no'), ph, coalesce(name,''), items,
    least(greatest(coalesce((p_order->>'total')::numeric, 0), 0), 100000),
    case when p_order->>'fulfillment' = 'delivery' then 'delivery' else 'pickup' end,
    left(p_order->>'pickupSlot', 30)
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
  public._my_gmail(), public._new_setup_code(text), public._grant_stamp(text,text), public._pin_ok(text,text), public._voucher(text,text), public._redeem(text,text)
  from public, anon, authenticated;
revoke execute on function
  public.owner_make_setup_code(text), public.owner_resolve_request(text,text), public.owner_redeem_voucher(text),
  public.owner_redeem_for(text,text), public.cust_link_auth(text), public.cust_auth_login()
  from public, anon;
grant execute on function
  public.owner_make_setup_code(text), public.owner_resolve_request(text,text), public.owner_redeem_voucher(text),
  public.owner_redeem_for(text,text), public.cust_link_auth(text), public.cust_auth_login()
  to authenticated;
grant execute on function
  public.cust_register(jsonb), public.cust_login(text,text), public.cust_get(text), public.cust_save(text,jsonb),
  public.cust_request(text,jsonb), public.cust_pin_approve(text,text,text), public.cust_voucher(text,text),
  public.cust_pin_redeem(text,text,text), public.cust_place_order(text,jsonb), public.cust_my_orders(text),
  public.cust_feedback(text,text), public.cust_needs_password(text), public.cust_my_setup_code(text)
  to anon, authenticated;
