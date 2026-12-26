-- New-order notifications for the owner app.
-- Apply after 20261225_orders_auth_vouchers.sql, then deploy the notify-order function. Safe to run again.

create extension if not exists pg_net;

create table if not exists public.push_devices (
  token text primary key,
  updated_at timestamptz not null default now()
);
alter table public.push_devices enable row level security;
-- No policies: only the functions below and the server function touch this table.
revoke all on public.push_devices from anon, authenticated;

alter table public.orders add column if not exists notified_at timestamptz;

create or replace function public.owner_register_push(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  if length(coalesce(p_token, '')) not between 20 and 4096 then return false; end if;
  insert into public.push_devices(token) values (p_token)
    on conflict (token) do update set updated_at = now();
  return true;
end $$;

create or replace function public.owner_unregister_push(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  delete from public.push_devices where token = p_token;
  return true;
end $$;

revoke all on function public.owner_register_push(text), public.owner_unregister_push(text) from public, anon;
grant execute on function public.owner_register_push(text), public.owner_unregister_push(text) to authenticated;

-- Tell the server function about a new order. An order is saved even if this fails.
create or replace function public._order_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url := 'https://rhqpiskqgfmotazjzbnm.supabase.co/functions/v1/notify-order',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := jsonb_build_object('order_id', new.id)
    );
  exception when others then
    raise warning 'order notification not queued: %', sqlerrm;
  end;
  return new;
end $$;
revoke all on function public._order_push() from public, anon, authenticated;

drop trigger if exists order_push on public.orders;
create trigger order_push after insert on public.orders for each row execute function public._order_push();
