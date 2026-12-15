-- 023: edit, reassign and delete transactions that pay a scheduled item. FUNCTIONS ONLY: no table, column or existing row is changed by
-- applying this file (three new functions; fos_pay_bill_v2 and fos_unpay_bill replaced). Finance objects only (shared Supabase project). Safe to re-run.
-- Release order: apply FIRST, then deploy the app (older apps never call these functions).
--
-- Until now a transaction linked to a bill payment could not be edited or deleted: the payment had to be undone first, elsewhere.
-- These functions do it in ONE database transaction, reusing the existing payment operations (fos_unpay_bill, fos_pay_bill_v2,
-- fos_update_transaction, fos_delete_transaction), so balances, envelopes, debts and schedules can never end up half-changed.
--
--   fos_unlink_payment(tid)            reverses exactly what linking the transaction did:
--       partial payment                 -> its debt reduction is restored and the link removed
--       latest completed payment        -> fos_unpay_bill: the due date goes back, the debt is restored, the payment row removed
--       older completed payment         -> that occurrence becomes UNPAID again (its debt reduction is restored); later payments stay
--                                          paid. The due date moves back to it, and paying it later skips ahead past dates already paid.
--   fos_update_linked_transaction(tid, p)
--       same Plan item, still a posted expense/transfer -> the transaction is updated and the payment follows it in place
--                                          (amount, date and the exact debt reduction); a partial that now covers what is due settles
--       anything else (another item, ordinary category, income, future date) -> the payment is unlinked as above, then updated
--   fos_delete_linked_transaction(tid)  unlink as above, then the ordinary delete
-- A transaction that confirms RECEIVED INCOME is still refused here (unchanged).
-- Also replaced (so an occurrence reopened in the middle of the history stays consistent):
--   fos_pay_bill_v2   after a payment, the next due date skips any occurrence that is already paid
--   fos_unpay_bill    undoing a payment never moves the due date past an earlier unpaid occurrence
--
-- ROLLBACK (functions only):
--   drop function if exists public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint);
--   then re-run 020 (restores fos_pay_bill_v2 and fos_unpay_bill as they were).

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
    -- an older payment: that occurrence is simply unpaid again; later payments stay as they are
    select * into c from categories where id = bp.category_id for update;
    delete from bill_payments where id = bp.id;
    update categories set due_date = least(coalesce(c.due_date, bp.due_date), bp.due_date) where id = bp.category_id;
    if c.is_debt then
      update categories set balance = round(coalesce(balance, 0) + coalesce(bp.debt_applied, case when bp.mode = 'prepare' then bp.amount else 0 end), 2) where id = bp.category_id;
    end if;
    return jsonb_build_object('kind', 'payment', 'category_id', bp.category_id, 'due', bp.due_date, 'reopened_older', true);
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

-- ── fos_pay_bill_v2 and fos_unpay_bill, as in 020, with the two consistency rules above ──
create or replace function public.fos_pay_bill_v2(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare cat bigint := (p->>'category_id')::bigint; due date := (p->>'due')::date; paid_on date := coalesce((p->>'paid_on')::date, current_date);
  mode text := coalesce(p->>'mode', 'post'); amt numeric := nullif(p->>'amount','')::numeric; settle boolean := coalesce((p->>'settle')::boolean, true);
  rid uuid := nullif(p->>'request_id','')::uuid; acct bigint := nullif(p->>'account_id','')::bigint; tid bigint := nullif(p->>'transaction_id','')::bigint;
  c public.categories; t public.transactions; card public.accounts; full_amt numeric; created boolean := false; settled boolean; nxt date; ex public.transactions; applied numeric := 0;
  prior numeric := 0; guard int := 0;
begin
  perform fos_check_owner();
  if mode not in ('post','link','external') then raise exception 'unknown payment mode'; end if;
  if rid is not null then
    select * into ex from transactions where client_request_id = rid;
    if found then return jsonb_build_object('duplicate', true, 'transaction_id', ex.id, 'amount', ex.amount, 'settled', exists (select 1 from bill_payments where category_id = cat and due_date = due)); end if;
  end if;
  select * into c from categories where id = cat for update;
  if not found then raise exception 'bill not found'; end if;
  if c.bill_archived then raise exception 'this bill is archived; restore it first'; end if;
  if c.due_date is null then raise exception 'this category has no scheduled bill'; end if;
  if exists (select 1 from bill_payments where category_id = cat and due_date = due) then raise exception 'this bill occurrence is already recorded as paid'; end if;
  if c.due_date is distinct from due then raise exception 'pay the oldest unpaid due date first (%)', c.due_date; end if;
  full_amt := coalesce(c.bill_amount, c.target_amount);
  select coalesce(sum(amount), 0) into prior from bill_partials where category_id = cat and due_date = due;

  if mode = 'post' then
    amt := coalesce(amt, full_amt - prior);
    if amt is null or amt <= 0 then raise exception 'enter a payment amount'; end if;
    if acct is null then raise exception 'choose the account the payment came from'; end if;
    select * into card from accounts where payment_category_id = cat limit 1;
    tid := fos_create_transaction(jsonb_build_object('date', paid_on, 'amount', amt,
      'payee', case when card.id is not null then 'Payment to ' || card.name else c.name end,
      'type', case when card.id is not null then 'Transfer' else 'Expense' end,
      'account_id', acct, 'to_account_id', card.id, 'category_id', cat, 'entity_id', coalesce(c.entity_id, 'personal'), 'client_request_id', rid));
    created := true;
  elsif mode = 'link' then
    if tid is null then raise exception 'choose the transaction to link'; end if;
    select * into t from transactions where id = tid for update;
    if not found then raise exception 'transaction not found'; end if;
    if t.status <> 'posted' or t.is_adjustment then raise exception 'only a posted, ordinary transaction can be linked'; end if;
    if t.type not in ('Expense','Transfer') then raise exception 'income cannot pay a bill'; end if;
    if exists (select 1 from bill_payments where transaction_id = tid) or exists (select 1 from bill_partials where transaction_id = tid)
       or exists (select 1 from projected_income where transaction_id = tid) then raise exception 'that transaction is already linked to something else'; end if;
    if t.category_id is distinct from cat then raise exception 'that transaction is in a different category; change its category first'; end if;
    amt := t.amount; paid_on := t.date;
  else
    amt := coalesce(amt, full_amt - prior);
  end if;
  if amt is null or amt < 0 then raise exception 'invalid payment amount'; end if;

  settled := settle or prior + amt >= coalesce(full_amt, 0);
  if c.is_debt and amt > 0 then
    applied := least(coalesce(c.balance, 0), amt);
    update categories set balance = round(coalesce(balance, 0) - applied, 2) where id = cat;
  end if;
  if settled then
    insert into bill_payments (category_id, due_date, paid_on, amount, transaction_id, mode, debt_applied) values (cat, due, paid_on, amt, tid, case when mode = 'external' then 'reminder' else 'prepare' end, applied);
    if c.is_repeating then
      nxt := public.fos_bill_next(coalesce(c.bill_anchor, c.due_date), due, c.target_period);
      -- skip occurrences that are already paid (possible after an older payment was reopened)
      while exists (select 1 from bill_payments where category_id = cat and due_date = nxt) and guard < 500 loop
        guard := guard + 1; nxt := public.fos_bill_next(coalesce(c.bill_anchor, c.due_date), nxt, c.target_period);
      end loop;
      update categories set due_date = nxt, bill_anchor = coalesce(bill_anchor, c.due_date) where id = cat;
    end if;
  elsif tid is not null then
    insert into bill_partials (transaction_id, category_id, due_date, amount, debt_applied) values (tid, cat, due, amt, applied);
  end if;
  return jsonb_build_object('settled', settled, 'transaction_id', tid, 'created', created, 'amount', amt, 'next_due', nxt, 'duplicate', false, 'debt_applied', applied, 'paid_before', prior);
end $$;

create or replace function public.fos_unpay_bill(cat bigint, due date, delete_txn boolean default false, txn_id bigint default null, debt_restore numeric default 0) returns jsonb
language plpgsql set search_path = public as $$
declare c public.categories; bp public.bill_payments; restore numeric;
begin
  perform fos_check_owner();
  select * into c from categories where id = cat for update;
  if not found then raise exception 'bill not found'; end if;
  select * into bp from bill_payments where category_id = cat and due_date = due;
  if not found then
    if txn_id is null then raise exception 'no payment is recorded for that due date'; end if;
    if exists (select 1 from bill_partials where transaction_id = txn_id) then return fos_unpay_partial(txn_id, delete_txn); end if;
    if c.is_debt and coalesce(debt_restore, 0) > 0 then update categories set balance = round(coalesce(balance, 0) + debt_restore, 2) where id = cat; end if;
    if delete_txn then perform fos_delete_transaction(txn_id); end if;
    return jsonb_build_object('transaction_id', txn_id, 'amount', 0);
  end if;
  if exists (select 1 from bill_payments where category_id = cat and due_date > due) then raise exception 'undo the most recent payment first'; end if;
  delete from bill_payments where id = bp.id;
  update categories set due_date = least(coalesce(c.due_date, due), due) where id = cat; -- never past an earlier unpaid occurrence
  restore := coalesce(bp.debt_applied, case when bp.mode = 'prepare' then bp.amount else 0 end);
  if c.is_debt and restore > 0 then update categories set balance = round(coalesce(balance, 0) + restore, 2) where id = cat; end if;
  if delete_txn and bp.transaction_id is not null then perform fos_delete_transaction(bp.transaction_id); end if;
  return jsonb_build_object('transaction_id', bp.transaction_id, 'amount', bp.amount);
end $$;

grant execute on function public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint), public.fos_pay_bill_v2(jsonb), public.fos_unpay_bill(bigint, date, boolean, bigint, numeric) to authenticated;
revoke execute on function public.fos_unlink_payment(bigint), public.fos_update_linked_transaction(bigint, jsonb), public.fos_delete_linked_transaction(bigint), public.fos_pay_bill_v2(jsonb), public.fos_unpay_bill(bigint, date, boolean, bigint, numeric) from public, anon;
