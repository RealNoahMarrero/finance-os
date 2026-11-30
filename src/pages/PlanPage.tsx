import { useState } from 'react';
import { Archive, ArrowLeftRight, ChevronDown, ChevronRight, Plus, Search, StickyNote, Wallet } from 'lucide-react';
import { useStore } from '../store';
import { envelope, groupBills, readyToAssign, upcomingBills, type BillGroup, type Category } from '../data';
import { cn, diffDays, fmtDate, mon, money, relDay, sum } from '../lib';
import { CatIcon, Empty, Money, Seg, StatusPill } from '../ui';
import { PageHead } from '../shared';
import { ItemDetail } from '../itemSheets';
import { CalendarTab, IncomeTab } from './Plan';

/** A compact list of what is due, one row per item (a bill missed twice is still one row). Used on Home. */
export function BillList({ groups }: { groups: BillGroup[] }) {
  const { data, openModal } = useStore();
  return (
    <div className="group">
      {groups.map((g) => {
        const n = g.next; const late = g.missed > 0; const soon = !late && diffDays(n.date, data.today) <= 3;
        return (
          <div key={g.bill.id} className="rowx">
            <div className={cn('datebox', late && 'late')}><b className="num">{fmtDate(n.date, 'day')}</b><span>{mon(n.date)}</span></div>
            <button className="grow" style={{ textAlign: 'left', minWidth: 0 }} onClick={() => openModal({ type: 'category', id: g.bill.categoryId ?? g.bill.id })} aria-label={`${g.bill.name} details`}>
              <div className="row gap8 wrapnames"><span className="li-title ellipsis">{g.bill.name}</span>{g.missed > 1 ? <StatusPill status="late">{g.missed} missed</StatusPill> : late ? <StatusPill status="late">Overdue</StatusPill> : soon ? <StatusPill status="warn">Due soon</StatusPill> : null}</div>
              <div className="li-sub ellipsis">{late ? (g.missed > 1 ? `${g.missed} payments missed · since ${fmtDate(n.date)}` : `Was due ${relDay(n.date, data.today).toLowerCase()}`) : relDay(n.date, data.today)}</div>
            </button>
            <div className="right"><div className="amt-md num"><Money v={g.bill.amount} /></div>{late && g.missed > 1 && <div className="xs muted num">{money(g.total)} total</div>}</div>
          </div>
        );
      })}
    </div>
  );
}

type Filter = 'all' | 'money' | 'due' | 'needs' | 'over' | 'debts' | 'archived';
export type PlanView = 'items';
type Sort = 'due' | 'name' | 'avail' | 'need';

export function Plan({ query }: { query: URLSearchParams }) {
  const { data, openModal, restoreItem, toast } = useStore();
  const [filter, setFilter] = useState<Filter>(query.get('filter') === 'archived' ? 'archived' : 'all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  // Which groups are collapsed is remembered on this device.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('fos-plan-collapsed') || '{}'); } catch { return {}; } });
  const toggleGroup = (id: string) => setCollapsed((c) => { const n = { ...c, [id]: !c[id] }; try { localStorage.setItem('fos-plan-collapsed', JSON.stringify(n)); } catch { /* storage unavailable */ } return n; });
  const rta = readyToAssign(data);
  const wide = () => matchMedia('(min-width: 1101px)').matches;
  // Default order: scheduled items by next due date (overdue first), then everything else A–Z. Remembered on this device.
  const [sort, setSortS] = useState<Sort>(() => { try { const v = localStorage.getItem('fos-plan-sort'); return v === 'name' || v === 'avail' || v === 'need' ? v : 'due'; } catch { return 'due'; } });
  const setSort = (v: Sort) => { setSortS(v); try { localStorage.setItem('fos-plan-sort', v); } catch { /* storage unavailable */ } };

  const occGroups = groupBills(upcomingBills(data, 60));
  const byBill = new Map(occGroups.map((g) => [g.bill.id, g]));
  const items = data.categories.filter((c) => !c.hidden).map((cat) => {
    const bill = data.bills.find((b) => b.categoryId === cat.id);
    return { cat, env: envelope(data, cat.id), bill, g: bill ? byBill.get(bill.id) : undefined };
  });
  /** Exactly how much more this item needs: for a bill, the shortfall on every payment due by this month (missed ones included); otherwise what its funding goal still needs. */
  const needOf = (it: typeof items[number]) => (it.env.avail < 0 ? 0 : it.bill && it.g && !it.g.next.future ? sum(it.g.occs.filter((o) => !o.future), (o) => Math.max(o.short, 0)) : Math.max(it.env.remaining, 0)); // every unpaid payment due by this month, missed ones included
  const byName = (a: typeof items[number], b: typeof items[number]) => a.cat.name.localeCompare(b.cat.name);
  const order = (a: typeof items[number], b: typeof items[number]) => {
    if (sort === 'name') return byName(a, b);
    if (sort === 'avail') return b.env.avail - a.env.avail || byName(a, b);
    if (sort === 'need') return needOf(b) - needOf(a) || byName(a, b);
    const da = a.g && !a.bill?.paused ? a.g.next.date : null, db = b.g && !b.bill?.paused ? b.g.next.date : null;
    if (da && db) return da.localeCompare(db) || byName(a, b);
    if (da) return -1; if (db) return 1;
    return byName(a, b);
  };
  const status = (it: typeof items[number]): { text: string; tone: '' | 'neg' | 'pos' | 'warn' } => {
    const { cat, env, bill, g } = it;
    if (env.avail < 0) return { text: `Overspent by ${money(-env.avail, { cents: false })}`, tone: 'neg' };
    if (bill && g && g.missed > 0) return { text: g.missed > 1 ? `${g.missed} payments missed · ${money(g.total, { cents: false })}` : `Overdue · ${money(bill.amount, { cents: false })}`, tone: 'neg' };
    if (bill?.paused) return { text: 'Schedule paused', tone: '' };
    const bits: string[] = [];
    if (bill && g) bits.push(`Due ${fmtDate(g.next.date)} · ${money(bill.amount, { cents: false })}`);
    if (cat.isDebt && (cat.debtBalance ?? 0) > 0) bits.push(`owes ${money(cat.debtBalance ?? 0, { cents: false })}`);
    else if (env.remaining > 0) bits.push(`needs ${money(env.remaining, { cents: false })}`);
    return { text: bits.join(' · ') || (cat.target ? 'Funded' : ''), tone: '' };
  };
  const matches = (it: typeof items[number]) => {
    const s = q.trim().toLowerCase();
    if (s && !it.cat.name.toLowerCase().includes(s)) return false;
    if (filter === 'money') return it.env.avail > 0; // the actual available allocation — never a target or a scheduled amount
    if (filter === 'due') return !!it.g && (it.g.missed > 0 || diffDays(it.g.next.date, data.today) <= 14);
    if (filter === 'needs') return needOf(it) > 0;
    if (filter === 'over') return it.env.avail < 0;
    if (filter === 'debts') return !!it.cat.isDebt && (it.cat.debtBalance ?? 0) > 0;
    return true;
  };
  const archived = data.categories.filter((c) => c.hidden && c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const count = { money: items.filter((i) => i.env.avail > 0).length, due: items.filter((i) => i.g && (i.g.missed > 0 || diffDays(i.g.next.date, data.today) <= 14)).length, needs: items.filter((i) => needOf(i) > 0).length, over: items.filter((i) => i.env.avail < 0).length, debts: items.filter((i) => i.cat.isDebt && (i.cat.debtBalance ?? 0) > 0).length };
  const filterOpts: { v: Filter; label: string }[] = [
          { v: 'all', label: 'All' }, { v: 'money', label: `Has money${count.money ? ` · ${count.money}` : ''}` }, { v: 'due', label: `Due soon${count.due ? ` · ${count.due}` : ''}` }, { v: 'needs', label: `Needs funding${count.needs ? ` · ${count.needs}` : ''}` },
          { v: 'over', label: `Overspent${count.over ? ` · ${count.over}` : ''}` }, { v: 'debts', label: `Debts${count.debts ? ` · ${count.debts}` : ''}` }, { v: 'archived', label: 'Archived' }];
  const pick = (id: string) => { if (wide()) setSel(id); else openModal({ type: 'category', id }); };
  const selOk = sel && data.categories.some((c) => c.id === sel && !c.hidden);

  const header = (
    <PageHead title="Plan"
      actions={<><a className="btn" href="#/calendar">Calendar</a><button className="btn primary" data-testid="add-item" onClick={() => openModal({ type: 'category-add' })}><Plus />Add item</button></>} />
  );

  if (data.categories.length === 0) {
    return <div className="page">{header}<div className="card"><Empty icon={<Wallet />} title="Nothing planned yet" text="Add the things you pay for or save toward — rent, groceries, a vacation fund." action={<button className="btn primary" onClick={() => openModal({ type: 'category-add' })}><Plus />Add item</button>} /></div></div>;
  }

  return (
    <div className="page">
      {header}
      <div className={cn('rta-bar', rta < 0 && 'over')} style={{ marginBottom: 14 }} aria-label="Ready to Assign" data-testid="rta">
        <div><div className="eyebrow" style={{ color: rta < 0 ? 'var(--neg)' : undefined }}>{rta < 0 ? 'Over-assigned' : 'Ready to assign'}</div><div className={cn('amt-xl num', rta > 0 ? 'pos' : rta < 0 ? 'neg' : '')} data-testid="rta-value"><Money v={rta} /></div></div>
        <button className="btn primary" data-testid="plan-move" onClick={() => openModal(rta < 0 ? { type: 'move', to: 'rta', amount: -rta } : { type: 'move' })}><ArrowLeftRight />Move money</button>
      </div>

      <div className="plan-tools">
        <div className="search-wrap"><Search /><input className="input search" placeholder="Search" aria-label="Search the plan" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="d-only seg-scroll"><Seg value={filter} onChange={setFilter} options={filterOpts} /></div>
        <select className="select m-only" aria-label="Show" data-testid="plan-filter-select" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>{filterOpts.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
        <select className="select sort-select" aria-label="Sort" data-testid="plan-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="due">Sort: due date</option><option value="name">Sort: name</option><option value="avail">Sort: available</option><option value="need">Sort: needs most</option></select>
      </div>

      <div className="split-layout">
        <div>
          {filter === 'archived' ? (
            archived.length === 0 ? <div className="card"><Empty icon={<Archive />} title="No archived items" text="Archived items keep their history and can be restored any time." /></div> : (
              <div className="group" data-testid="archived-list">{archived.map((c) => {
                const e = envelope(data, c.id);
                return (
                  <div key={c.id} className="rowx"><div className="li-ico"><CatIcon k={c.icon} /></div>
                    <div className="grow"><div className="li-title">{c.name}</div>{e.avail !== 0 && <div className="li-sub">Still holds {money(e.avail)} from before</div>}</div>
                    <button className="btn sm" onClick={async () => { if (await restoreItem(c.id, 0)) toast(`${c.name} restored — it comes back empty`); }}>Restore</button></div>);
              })}</div>)
          ) : (<>
            {data.groups.map((g) => {
              const rows = items.filter((i) => i.cat.groupId === g.id && matches(i)).sort(order);
              if (!rows.length) return null;
              return (
                <section key={g.id} aria-label={g.name}>
                  {(() => { const open = !collapsed[g.id] || q.trim() !== '' || filter !== 'all'; return (
                  <><button className="group-toggle" aria-expanded={open} aria-label={`${g.name}, ${rows.length} items`} onClick={() => toggleGroup(g.id)}><span className="t"><ChevronDown />{g.name}<span className="muted" style={{ fontWeight: 500 }}>· {rows.length}</span></span><span className="small muted num">{money(sum(rows, (r) => r.env.avail))}</span></button>
                  {open && <div className="group">
                    {rows.map((it) => {
                      const over = it.env.avail < 0; const late = !!it.g && it.g.missed > 0; const need = needOf(it);
                      const soon = !!it.g && !late && diffDays(it.g.next.date, data.today) <= 7;
                      const debt = it.cat.isDebt && (it.cat.debtBalance ?? 0) > 0 ? it.cat.debtBalance ?? 0 : 0;
                      const funded = !over && need === 0 && (it.cat.target != null || !!it.bill);
                      return (
                        <div key={it.cat.id} className="plan-row" role="button" tabIndex={0} aria-selected={sel === it.cat.id} data-testid="plan-row" onClick={() => pick(it.cat.id)}
                          onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(it.cat.id); } }}>
                          <div className={cn('li-ico', over || late ? 'neg' : 'planned')}><CatIcon k={it.cat.icon} /></div>
                          <div className="grow" style={{ minWidth: 0 }}>
                            <div className="li-title ellipsis">{it.cat.name}{it.cat.notes && <StickyNote size={13} className="muted" role="img" aria-label="Has notes" style={{ marginLeft: 6, verticalAlign: -1 }} />}</div>
                            <div className="plan-meta">
                              {it.bill && it.bill.paused ? <span>Paused</span> : it.bill && it.g ? (<>
                                <span className={cn(late ? 'neg' : soon ? 'warn' : '')} style={late || soon ? { fontWeight: 600 } : undefined}>{late ? (it.g.missed > 1 ? `${it.g.missed} payments overdue` : `Overdue · was due ${fmtDate(it.g.next.date)}`) : `Due ${fmtDate(it.g.next.date)}`}</span>
                                <span className="num">{money(it.bill.amount)}{it.bill.recurring ? '' : ' · once'}</span></>) : null}
                              {debt > 0 && <span className="num">Owes {money(debt)}</span>}
                              {!it.bill && it.cat.target != null && <span className="num">Goal {money(it.cat.target)}</span>}
                            </div>
                            {!it.bill && it.cat.targetMode === 'save' && it.cat.target ? <div className="bar thin" style={{ marginTop: 6, maxWidth: 220 }}><i style={{ width: `${Math.max(0, Math.min(1, it.env.fundedPct)) * 100}%` }} /></div> : null}
                          </div>
                          {over ? <button className="btn sm" onClick={(e) => { e.stopPropagation(); openModal({ type: 'move', to: it.cat.id, amount: -it.env.avail }); }}>Cover</button>
                            : <button type="button" className="row-move" data-testid="row-move" aria-label={`Move money ${it.env.avail > 0 ? 'from' : 'to'} ${it.cat.name}`} title="Move money"
                                onClick={(e) => { e.stopPropagation(); openModal({ type: 'move', ...(need > 0 ? { to: it.cat.id, amount: need } : it.env.avail > 0 ? { from: it.cat.id } : { from: 'rta', to: it.cat.id }) }); }}><ArrowLeftRight size={16} /></button>}
                          <div className="plan-amt">
                            <div className={cn('amt-md num', over && 'neg')}><Money v={it.env.avail} /></div>
                            <div className={cn('row-cap num', over ? 'neg' : need > 0 ? 'warn' : funded ? 'pos' : '')} data-testid="row-cap">{over ? 'overspent' : need > 0 ? `needs ${money(need)}` : funded ? 'funded' : 'available'}</div>
                          </div>
                          <ChevronRight size={18} className="muted" />
                        </div>
                      );
                    })}
                  </div>}</>); })()}
                </section>
              );
            })}
            {items.every((i) => !matches(i)) && <div className="card"><Empty icon={<Search />} title="Nothing here" text="No items match." /></div>}
          </>)}
        </div>

        <aside className="card pane" aria-label="Item details">
          {selOk ? <ItemDetail key={sel!} id={sel!} /> : (
            <div aria-label="Plan at a glance">
              <div className="eyebrow">At a glance</div>
              <div className="kv"><span className="k">In your accounts</span><span className="v num">{money(sum(data.accounts.filter((a) => a.type !== 'credit'), (a) => a.balance), { cents: false })}</span></div>
              <div className="kv"><span className="k">Set aside in items</span><span className="v num">{money(sum(data.accounts.filter((a) => a.type !== 'credit'), (a) => a.balance) - rta, { cents: false })}</span></div>
              <div className="kv"><span className="k">Ready to assign</span><span className={cn('v num', rta < 0 && 'neg')}>{money(rta, { cents: false })}</span></div>
              {[...items.filter((i) => i.env.avail < 0), ...items.filter((i) => i.env.avail >= 0 && i.env.remaining > 0)].slice(0, 5).length > 0 && <div className="eyebrow" style={{ margin: '16px 0 2px' }}>Needs attention</div>}
              {[...items.filter((i) => i.env.avail < 0), ...items.filter((i) => i.env.avail >= 0 && i.env.remaining > 0)].slice(0, 5).map((i) => (
                <button key={i.cat.id} className="rowx" style={{ padding: '9px 0' }} onClick={() => setSel(i.cat.id)}><div className="grow"><div className="li-title" style={{ fontSize: 14 }}>{i.cat.name}</div><div className="li-sub">{i.env.avail < 0 ? `Over by ${money(-i.env.avail, { cents: false })}` : `Needs ${money(i.env.remaining, { cents: false })}`}</div></div><ChevronRight size={15} className="muted" /></button>
              ))}
              <div className="xs muted" style={{ marginTop: 12 }}>Select an item to see its details, record a payment or move money.</div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
void (null as unknown as Category);
