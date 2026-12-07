insert into public.admin_settings(key,value,updated_at)
values ('retail_cod_enabled','false',now())
on conflict (key) do nothing;

create or replace function public.set_meatcity_retail_cod(p_enabled boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not coalesce(public.is_admin(v_user),false) then
    raise exception 'Only MeatCity admins can change retail payment settings.' using errcode='42501';
  end if;
  if p_enabled is null then raise exception 'Choose COD on or off.' using errcode='22023'; end if;
  insert into public.admin_settings(key,value,updated_at)
  values ('retail_cod_enabled',p_enabled::text,pg_catalog.statement_timestamp())
  on conflict (key) do update set value=excluded.value,updated_at=excluded.updated_at;
  return p_enabled;
end
$$;
revoke all on function public.set_meatcity_retail_cod(boolean) from public,anon,authenticated;
grant execute on function public.set_meatcity_retail_cod(boolean) to authenticated;

create or replace function meatcity_checkout.guard_retail_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or v_user is distinct from new.user_id then
    -- Existing orders RLS checks ownership; trusted service writes are unchanged.
    return new;
  end if;
  if coalesce(public.is_admin(v_user),false)
     or exists (select 1 from public.users where id=v_user and user_type='b2b' and status in ('approved','active')) then
    return new;
  end if;
  if coalesce(pg_catalog.upper(pg_catalog.btrim(new.payment_method)),'') <> 'UPI'
     and not exists(select 1 from public.admin_settings where key='retail_cod_enabled' and value='true') then
    raise exception 'Retail cash on delivery is off. Please pay using the UPI QR option.' using errcode='22023';
  end if;
  return new;
end
$$;
revoke all on function meatcity_checkout.guard_retail_payment() from public,anon,authenticated;
create trigger guard_meatcity_retail_payment before insert on public.orders
for each row execute function meatcity_checkout.guard_retail_payment();
