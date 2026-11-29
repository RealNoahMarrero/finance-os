-- 021: archiving no longer requires resolving unpaid scheduled payments. FUNCTIONS ONLY: no table, column or row is changed or created.
-- Finance objects only (shared Supabase project). Safe to re-run.
-- Apply only after a verified fresh backup:  node tools/supabase-admin.mjs backup -> migrate 021_archive_cancels_schedule.sql --dry -> migrate -> verify
-- Release order: apply FIRST, then deploy the app. The previous app keeps working afterwards (old 2- and 3-argument calls still resolve).
--
-- fos_archive_item: an unpaid or overdue payment no longer blocks archiving. Archiving CANCELS the schedule (the item leaves Upcoming, overdue,
--   needs-funding and every active calculation) without recording a payment or marking anything paid. Still refused, with the reason: a linked
--   credit card, a debt that still owes money, and overspending (those are money-integrity safeguards, not scheduled payments).
--   Money held by the item goes back to Ready to Assign, or, when `move_to` names another active item, is moved there in the same transaction.
-- fos_restore_item: never brings back old overdue payments. A repeating item resumes at its next occurrence on/after `today`; a one-time item whose
--   date has passed comes back with no schedule. An explicit `resume` date is honoured.
--
-- ROLLBACK (functions only): re-run 019 (restores both functions as they were; the new overloads below are dropped first):
--   drop function if exists public.fos_archive_item(bigint, date, bigint), public.fos_restore_item(bigint, numeric, date, date);

drop function if exists public.fos_archive_item(bigint, date);
drop function if exists public.fos_restore_item(bigint, numeric, date);

create or replace function public.fos_archive_item(cat bigint, today date, move_to bigint default null) returns jsonb
language plpgsql set search_path = public as $$
declare c public.categories; m public.categories; returned numeric; cancelled int := 0; d date; guard int := 0;
begin
  perform fos_check_owner();
  perform 1 from categories where id in (cat, coalesce(move_to, cat)) order by id for update;
  select * into c from categories where id = cat;
  if not found then raise exception 'item not found'; end if;
  if c.is_hidden then raise exception 'this item is already archived'; end if;
  if exists (select 1 from accounts where payment_category_id = cat) then raise exception '% is linked to a credit card, so it stays', c.name; end if;
  if coalesce(c.is_debt, false) and coalesce(c.balance, 0) > 0 then raise exception '% still owes $%; it stays until the debt is paid or corrected', c.name, to_char(c.balance, 'FM999G999G990D00'); end if;
  if c.assigned_amount < 0 then raise exception '% is overspent by $%; cover it first so nothing is hidden', c.name, to_char(-c.assigned_amount, 'FM999G999G990D00'); end if;
  if move_to is not null then
    select * into m from categories where id = move_to;
    if not found or m.is_hidden or move_to = cat or coalesce(m.entity_id, 'personal') <> coalesce(c.entity_id, 'personal') then raise exception 'choose an active item to move the money to'; end if;
  end if;
  -- how many unpaid payments are being cancelled (information only: nothing is paid, nothing is recorded)
  if c.due_date is not null and not coalesce(c.bill_paused, false) and c.due_date < today then
    d := c.due_date;
    while d < today and guard < 400 loop
      cancelled := cancelled + 1; guard := guard + 1;
      exit when not coalesce(c.is_repeating, false);
      d := public.fos_bill_next(coalesce(c.bill_anchor, c.due_date), d, c.target_period);
    end loop;
  end if;
  returned := round(greatest(c.assigned_amount, 0), 2);
  update categories set assigned_amount = case when c.assigned_amount > 0 then 0 else assigned_amount end, is_hidden = true,
    bill_archived = (c.due_date is not null), bill_archived_at = case when c.due_date is not null then now() else bill_archived_at end,
    bill_paused = (bill_paused or c.due_date is not null) where id = cat;
  if returned > 0 and move_to is not null then update categories set assigned_amount = round(assigned_amount + returned, 2) where id = move_to; end if;
  return jsonb_build_object('returned', returned, 'name', c.name, 'moved_to', move_to, 'cancelled', cancelled);
end $$;

create or replace function public.fos_restore_item(cat bigint, reassign numeric default 0, resume date default null, today date default current_date) returns void
language plpgsql set search_path = public as $$
declare c public.categories; d date; guard int := 0;
begin
  perform fos_check_owner();
  select * into c from categories where id = cat for update;
  if not found then raise exception 'item not found'; end if;
  d := c.due_date;
  if resume is not null then d := resume;
  elsif d is not null and d < today then
    if coalesce(c.is_repeating, false) then
      while d < today and guard < 400 loop guard := guard + 1; d := public.fos_bill_next(coalesce(c.bill_anchor, c.due_date), d, c.target_period); end loop;
    else d := null; end if; -- a cancelled one-time payment is not revived
  end if;
  update categories set is_hidden = false, bill_archived = false, bill_archived_at = null, bill_paused = false,
    due_date = d,
    is_repeating = case when d is null then false else is_repeating end,
    bill_amount = case when d is null and c.due_date is not null then null else bill_amount end,
    bill_anchor = case when d is null then null else bill_anchor end
  where id = cat;
  if coalesce(reassign, 0) > 0 then perform fos_assign(jsonb_build_array(jsonb_build_object('category_id', cat, 'amount', reassign))); end if;
end $$;

grant execute on function public.fos_archive_item(bigint, date, bigint), public.fos_restore_item(bigint, numeric, date, date) to authenticated;
revoke execute on function public.fos_archive_item(bigint, date, bigint), public.fos_restore_item(bigint, numeric, date, date) from public, anon;
