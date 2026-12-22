-- Stock adjustments: the reason must fit the direction (SRS INV-04, the owner's decision of
-- Dec 20, 2026). Add to stock: Found or Other. Take out of stock: Damage, Loss, Expiry, Store
-- use or Other. The server refuses a pair that doesn't fit, for the Owner's adjustments and for
-- Special Sales' requests.
--
-- Only these two entry points check it. apply_stock_adjustment itself is unchanged, so a
-- request already waiting with an old pair can still be approved exactly as it was asked (the
-- owner's answer of Dec 22, 2026), and records made before keep their pair.
--
-- Dated Dec 5 so it sorts before the migrations of the feature branches still open (Dec 19),
-- which then apply after it in order.

create function private.require_adjustment_direction(p_type text, p_qty numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_qty is null or p_qty = 0 then
    return; -- apply_stock_adjustment refuses these as invalid_input.
  end if;
  if (p_type = 'found' and p_qty < 0)
    or (p_type in ('damage', 'loss', 'expiry', 'store_use') and p_qty > 0) then
    raise exception 'wrong_direction' using errcode = '22023';
  end if;
end;
$$;

revoke all on function private.require_adjustment_direction(text, numeric) from public, anon;

create or replace function private.adjust_stock(
  p_product_id uuid,
  p_type text,
  p_qty numeric,
  p_reason text,
  p_device_tag text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  perform private.require_adjustment_direction(p_type, p_qty);
  perform private.apply_stock_adjustment(p_product_id, p_type, p_qty, p_reason, p_device_tag, null, false);
end;
$$;

create or replace function private.request_stock_adjustment(
  p_product_id uuid,
  p_type text,
  p_qty numeric,
  p_reason text,
  p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.approval_requests;
begin
  if v_uid is null or not private.is_special_sales() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  perform private.require_adjustment_direction(p_type, p_qty);
  begin
    perform private.apply_stock_adjustment(p_product_id, p_type, p_qty, p_reason, p_device_tag, null, true);
  exception
    when sqlstate 'P0099' then null;
  end;
  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (
      private.current_branch(), 'stock_adjustment', 'product', p_product_id,
      '{}', jsonb_build_object('type', p_type, 'qty', p_qty),
      private.catalog_text(p_reason, 200, true), v_uid
    )
    returning * into v_row;
  exception
    when unique_violation then
      raise exception 'request_pending' using errcode = '23505';
  end;
  perform private.log_approval('approval.request', v_row, p_device_tag);
  return v_row.id;
end;
$$;
