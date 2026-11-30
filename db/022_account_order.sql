-- 022: a manual display order for accounts, shared by every device. ADDITIVE: one nullable column; no balance, transaction or other
-- financial value is touched. Finance objects only (shared Supabase project). Safe to re-run.
-- Order of release: apply FIRST, then deploy the app (older apps simply ignore the column).
-- ROLLBACK: alter table public.accounts drop column if exists sort_order;
alter table public.accounts add column if not exists sort_order int;

-- The owner's stated preference (Cash, Daily Operations, Fixed Bills, Chase Savings, then the rest, then credit cards).
-- Matched by id AND exact name, and only where no order has been chosen yet, so it can never reorder anything unexpected.
update public.accounts a set sort_order = v.o
from (values (1, 'Cash', 1), (2, 'DAILY OPERATIONS (...7081)', 2), (6, 'FIXED BILLS', 3), (3, 'CHASE SAVINGS (...3706)', 4),
             (8, 'Mercury', 5), (7, 'Chase Business Checking (CLOSED)', 6), (4, 'Capital One', 7), (5, 'Credit One', 8)) as v(id, name, o)
where a.id = v.id and a.name = v.name and a.sort_order is null;
