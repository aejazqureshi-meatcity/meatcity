-- First install the checkout preparation RPC and private table. Activate the
-- INSERT trigger in a separate migration only after the updated app is live
-- and any old in-flight payments have completed. Test both on staging.
create schema if not exists meatcity_checkout;
revoke all on schema meatcity_checkout from public, anon, authenticated;

create table if not exists meatcity_checkout.payment_slots (
  order_id text primary key,
  user_id uuid not null,
  slot text not null,
  payment_method text not null check (payment_method in ('UPI', 'Online (Razorpay)')),
  reserved_at timestamptz not null,
  consumed_at timestamptz
);
alter table meatcity_checkout.payment_slots enable row level security;
revoke all on meatcity_checkout.payment_slots from public, anon, authenticated;

create or replace function meatcity_checkout.slot_error(
  p_user_id uuid, p_slot text, p_at timestamptz
) returns text language plpgsql stable set search_path = '' as $$
declare
  v_local timestamp := p_at at time zone 'Asia/Kolkata';
  v_day text := pg_catalog.to_char(v_local::date, 'YYYY-MM-DD');
  v_next text := pg_catalog.to_char((v_local::date + 1), 'YYYY-MM-DD');
  v_time time := v_local::time;
  v_b2b boolean;
begin
  select exists (
    select 1 from public.users
    where id = p_user_id and user_type = 'b2b' and status in ('active', 'approved')
  ) into v_b2b;
  if not v_b2b and (v_time < time '09:00' or v_time >= time '21:00') then
    return 'Retail orders are open daily from 9 AM to 9 PM IST.';
  end if;
  if p_slot is null then return 'Choose a delivery slot.'; end if;
  if v_b2b then
    if v_time >= time '21:00' then
      if p_slot = v_next || ' | 8 AM – 10 AM' then return null; end if;
      return 'After 9 PM only tomorrow’s 8 AM – 10 AM wholesale slot is available.';
    elsif v_time < time '08:00' then
      if p_slot = v_day || ' | 8 AM – 10 AM' then return null; end if;
      return 'Only the 8 AM – 10 AM wholesale slot is currently available.';
    elsif p_slot = v_next || ' | 8 AM – 10 AM' then
      return null;
    end if;
  elsif p_slot = 'ASAP' then
    return null;
  end if;
  if (v_time < time '10:00' and p_slot = v_day || ' | 10 AM – 12 PM')
     or (v_time < time '12:00' and p_slot = v_day || ' | 12 PM – 2 PM')
     or (v_time < time '14:00' and p_slot = v_day || ' | 2 PM – 4 PM')
     or (v_time < time '16:00' and p_slot = v_day || ' | 4 PM – 6 PM')
  then return null; end if;
  return 'That delivery slot is no longer available. Please choose a current slot.';
end
$$;

create or replace function public.reserve_meatcity_payment_slot(
  p_order_id text, p_slot text, p_method text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz := pg_catalog.statement_timestamp();
  v_error text;
  v_row meatcity_checkout.payment_slots%rowtype;
begin
  if v_uid is null or p_order_id is null or p_order_id !~ '^ORD-[0-9a-f]{32}$'
     or p_method is null or p_method not in ('UPI', 'Online (Razorpay)') then
    raise exception 'Unable to reserve a checkout slot.' using errcode = '22023';
  end if;
  v_error := meatcity_checkout.slot_error(v_uid, p_slot, v_at);
  if v_error is not null then raise exception '%', v_error using errcode = '22023'; end if;
  insert into meatcity_checkout.payment_slots(order_id,user_id,slot,payment_method,reserved_at)
    values(p_order_id,v_uid,p_slot,p_method,v_at) on conflict (order_id) do nothing;
  select * into v_row from meatcity_checkout.payment_slots where order_id=p_order_id;
  if v_row.user_id is distinct from v_uid or v_row.slot is distinct from p_slot
     or v_row.payment_method is distinct from p_method or v_row.consumed_at is not null
     or v_row.reserved_at < v_at - interval '30 minutes' then
    raise exception 'This checkout could not be reserved. Start a fresh checkout.' using errcode = '22023';
  end if;
  return true;
end
$$;
revoke all on function public.reserve_meatcity_payment_slot(text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_meatcity_payment_slot(text,text,text) to authenticated;

create or replace function meatcity_checkout.guard_new_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz := pg_catalog.statement_timestamp();
  v_reserved timestamptz;
  v_error text;
begin
  -- Scope to customer sessions. Preserve existing trusted service or admin
  -- writes; anon still cannot insert under the existing RLS policy.
  if v_uid is null or v_uid is distinct from new.user_id then return new; end if;
  if exists (select 1 from public.users where id=v_uid and user_type='admin') then
    return new;
  end if;
  if new.payment_method in ('UPI','Online (Razorpay)') then
    update meatcity_checkout.payment_slots set consumed_at = v_at
      where order_id = new.id and user_id = v_uid and slot = new.delivery_slot
        and payment_method = new.payment_method and consumed_at is null
        and reserved_at >= v_at - interval '30 minutes'
      returning reserved_at into v_reserved;
    if v_reserved is null then
      raise exception 'Payment checkout reservation is missing. If you already paid, contact support before paying again.' using errcode='22023';
    end if;
  end if;
  v_error := meatcity_checkout.slot_error(v_uid,new.delivery_slot,coalesce(v_reserved,v_at));
  if v_error is not null then raise exception '%', v_error using errcode = '22023'; end if;
  return new;
end
$$;

-- Separate activation migration:
-- create trigger guard_meatcity_order_delivery_slot before insert on public.orders
-- for each row execute function meatcity_checkout.guard_new_order();
-- Rollback if needed:
-- drop trigger if exists guard_meatcity_order_delivery_slot on public.orders;
