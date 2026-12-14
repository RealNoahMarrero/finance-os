-- 023: edit, reassign and delete transactions that pay a scheduled item. FUNCTIONS ONLY: no table, column or existing row is changed by
-- applying this file. Finance objects only (shared Supabase project). Safe to re-run.
-- Release order: apply FIRST, then deploy the app (older apps never call these functions).
--
-- Until now a transaction linked to a bill payment could not be edited or deleted: the payment had to be undone first, elsewhere.
-- These functions do it in ONE database transaction, reusing the existing payment operations (fos_unpay_bill, fos_pay_bill_v2,
-- fos_update_transaction, fos_delete_transaction), so balances, envelopes, debts and schedules can never end up half-changed.
--
--   fos_unlink_payment(tid)            reverses exactly what linking the transaction did:
--       partial payment                 -> its debt reduction is restored and the link removed
--       latest completed payment        -> fos_unpay_bill: the due date goes back, the debt is restored, the payment row removed
--       older completed payment         -> later payments exist, so that occurrence STAYS paid, now as "paid outside your accounts"
--                                          (the schedule cannot hold a hole in the middle); its debt reduction stays as it was
--   fos_update_linked_transaction(tid, p)
--       same Plan item, still a posted expense/transfer -> the transaction is updated and the payment follows it in place
--                                          (amount, date and the exact debt reduction); a partial that now covers what is due settles
--       anything else (another item, ordinary category, income, future date) -> the payment is unlinked as above, then updated
--   fos_delete_linked_transaction(tid)  unlink as above, then the ordinary delete
-- A transaction that confirms RECEIVED INCOME is still refused here (unchanged).
--
-- ROLLBACK (functions only):
--   drop function if exists public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint);

create or replace function public.fos_unlink_payment(tid bigint) returns jsonb
language plpgsql set search_path = public as $$
declare bp public.bill_payments; pp public.bill_partials; c public.categories;
begin
  perform fos_check_owner();
  select * into pp from bill_partials where transaction_id = tid for update;
  if found then
    select * into c from categories where id = pp.category_id for update;
    if c.is_debt and coalesce(pp.debt_applied, 0) > 0 then update categories set balance = round(coalesce(balance, 0) + pp.debt_applied, 2) where id = pp.category_id; end if;
    delete from bill_partials where transaction_id = tid;
    return jsonb_build_object('kind', 'partial', 'category_id', pp.category_id, 'due', pp.due_date, 'debt_restored', coalesce(pp.debt_applied, 0));
  end if;
  select * into bp from bill_payments where transaction_id = tid for update;
  if not found then return jsonb_build_object('kind', 'none'); end if;
  if exists (select 1 from bill_payments where category_id = bp.category_id and due_date > bp.due_date) then
    update bill_payments set transaction_id = null, mode = 'reminder' where id = bp.id;
    return jsonb_build_object('kind', 'payment_kept', 'category_id', bp.category_id, 'due', bp.due_date);
  end if;
  perform fos_unpay_bill(bp.category_id, bp.due_date, false);
  return jsonb_build_object('kind', 'payment', 'category_id', bp.category_id, 'due', bp.due_date);
end $$;

create or replace function public.fos_update_linked_transaction(tid bigint, p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare old public.transactions; bp public.bill_payments; pp public.bill_partials; c public.categories;
  link_cat bigint; link_due date; new_cat bigint; sched boolean := coalesce((p->>'scheduled')::boolean, false);
  amt numeric := round((p->>'amount')::numeric, 2); old_applied numeric := 0; new_applied numeric := 0; full_amt numeric; covered numeric; info jsonb;
begin
  perform fos_check_owner();
  select * into old from transactions where id = tid for update;
  if not found then raise exception 'transaction not found'; end if;
  if old.is_adjustment then raise exception 'reconciliation adjustments cannot be edited'; end if;
  if exists (select 1 from projected_income where transaction_id = tid and status = 'received') then raise exception 'this transaction confirms received income, so it cannot be changed here'; end if;
  select * into pp from bill_partials where transaction_id = tid;
  if found then link_cat := pp.category_id; link_due := pp.due_date;
  else
    select * into bp from bill_payments where transaction_id = tid;
    if found then link_cat := bp.category_id; link_due := bp.due_date; end if;
  end if;
  new_cat := case when jsonb_array_length(coalesce(p->'splits', '[]'::jsonb)) > 0 then null else nullif(p->>'category_id', '')::bigint end;

  if link_cat is null then -- not a payment: the ordinary update
    perform fos_update_transaction(tid, p);
    return jsonb_build_object('mode', 'plain');
  end if;

  if new_cat is not distinct from link_cat and not sched and p->>'type' in ('Expense', 'Transfer') then
    -- same Plan item: the payment follows the transaction
    perform fos_update_transaction(tid, p);
    select * into c from categories where id = link_cat for update;
    if pp.transaction_id is not null then old_applied := coalesce(pp.debt_applied, 0);
    else old_applied := coalesce(bp.debt_applied, case when bp.mode = 'prepare' then bp.amount else 0 end); end if;
    if c.is_debt then
      new_applied := least(greatest(coalesce(c.balance, 0) + old_applied, 0), amt);
      update categories set balance = round(coalesce(balance, 0) + old_applied - new_applied, 2) where id = link_cat;
    end if;
    if pp.transaction_id is not null then
      update bill_partials set amount = amt, debt_applied = new_applied where transaction_id = tid;
      -- a partial that now covers what is due completes the occurrence through the ordinary payment path
      full_amt := coalesce(c.bill_amount, c.target_amount);
      select coalesce(sum(amount), 0) into covered from bill_partials where category_id = link_cat and due_date = link_due;
      if c.due_date = link_due and not exists (select 1 from bill_payments where category_id = link_cat and due_date = link_due) and covered >= coalesce(full_amt, 0) then
        perform fos_unlink_payment(tid);
        perform fos_pay_bill_v2(jsonb_build_object('category_id', link_cat, 'due', link_due, 'mode', 'link', 'transaction_id', tid, 'settle', false));
        return jsonb_build_object('mode', 'in_place', 'settled', true, 'category_id', link_cat, 'due', link_due);
      end if;
    else
      update bill_payments set amount = amt, paid_on = (p->>'date')::date, debt_applied = new_applied where id = bp.id;
    end if;
    return jsonb_build_object('mode', 'in_place', 'category_id', link_cat, 'due', link_due);
  end if;

  -- moved to another Plan item, an ordinary category, income, or a future date: reverse the payment, then update
  info := fos_unlink_payment(tid);
  perform fos_update_transaction(tid, p);
  return jsonb_build_object('mode', 'unlinked', 'unlinked', info);
end $$;

create or replace function public.fos_delete_linked_transaction(tid bigint) returns jsonb
language plpgsql set search_path = public as $$
declare info jsonb; res jsonb;
begin
  perform fos_check_owner();
  if exists (select 1 from projected_income where transaction_id = tid and status = 'received') then raise exception 'this transaction confirms received income, so it cannot be deleted here'; end if;
  info := fos_unlink_payment(tid);
  res := fos_delete_transaction(tid);
  return res || jsonb_build_object('unlinked', info);
end $$;

grant execute on function public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint) to authenticated;
revoke execute on function public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint) from public, anon;
