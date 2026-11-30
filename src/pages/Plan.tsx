import { useMemo, useState } from 'react';
import { Archive, Bell, ChevronLeft, ChevronRight, Info, Pencil, Plus, Receipt, TrendingDown } from 'lucide-react';
import { useStore } from '../store';
import { envelope, readyToAssign } from '../data';
import {
  billOccurrences, buildForecast, cashEvents, expectedIncomeSummary, incomeOccurrences, shortfall, upcomingBills, type BillOcc,
} from '../data';
import { addDays, cn, compact, daysInMonth, diffDays, fmtDate, mon, money, monthKey, monthLabel, monthShift, parse, relDay, sum } from '../lib';
import { Callout, Empty, Money, Seg, StatusPill } from '../ui';
import { ForecastChart, ForecastLegend, type Scenario } from '../charts';
import { billStatusPill, PageHead } from '../shared';

// ── Expected income ─────────────────────────────────────────
/** Expected income, kept simple: what you have to assign now, what is expected, and the projection — always shown separately. */
export function IncomePage() {
  const { data, openModal } = useStore();
  const [days, setDays] = useState(30);
  const [withAnticipated, setWithAnticipated] = useState(false);
  // Same rule as Home: every PENDING entry dated within the window; entries awaiting confirmation count as arriving today; received ones never count.
  const s_ = expectedIncomeSummary(data, days);
  const rta = readyToAssign(data);
  const expected = s_.guaranteed + (withAnticipated ? s_.anticipated : 0);
  const projected = rta + expected;
  const occ = incomeOccurrences(data, data.today, addDays(data.today, days)).filter((o) => !o.overdue);
  const received = data.txns.filter((t) => t.type === 'income' && !t.adjustment && t.date <= data.today).slice(0, 5);
  const waiting = s_.overdue;
  const certainty = (c: string) => (c === 'guaranteed' ? <span className="tag proj">Guaranteed</span> : <span className="tag dashed">Anticipated</span>);
  return (
    <div className="page">
      <PageHead title="Expected income" actions={<button className="btn primary" onClick={() => openModal({ type: 'income', mode: 'add' })}><Plus />Add</button>} />
      <section className="card pad proj-card" aria-label="Projected Ready to Assign" data-testid="projection">
        <div className="proj-grid">
          <div><div className="eyebrow">Ready to assign now</div><div className={cn('amt-xl num', rta > 0 ? 'pos' : rta < 0 ? 'neg' : '')} data-testid="proj-rta"><Money v={rta} /></div></div>
          <div className="proj-op">+</div>
          <div><div className="eyebrow">Expected · next {days} days</div><div className="amt-xl num c-proj" data-testid="proj-expected"><Money v={expected} /></div></div>
          <div className="proj-op">=</div>
          <div><div className="eyebrow">Projected ready to assign</div><div className={cn('amt-xl num', projected > 0 ? 'pos' : projected < 0 ? 'neg' : '')} data-testid="proj-total"><Money v={projected} /></div></div>
        </div>
        <div className="row between" style={{ marginTop: 16, gap: 10, flexWrap: 'wrap' }}>
          <Seg value={String(days) as '30'} onChange={(v) => setDays(Number(v))} options={[{ v: '30', label: '30 days' }, { v: '60', label: '60 days' }, { v: '90', label: '90 days' }]} />
          <label className="row gap8 small" style={{ cursor: 'pointer' }}><input type="checkbox" data-testid="with-anticipated" checked={withAnticipated} onChange={(e) => setWithAnticipated(e.target.checked)} />Include anticipated ({money(s_.anticipated)})</label>
        </div>
        <div className="xs muted" style={{ marginTop: 10 }}>Counts {withAnticipated ? 'guaranteed and anticipated' : 'guaranteed'} income still pending in the next {days} days. Nothing here is in your accounts until you confirm it arrived.</div>
      </section>

      {waiting.length > 0 && (<>
        <div className="group-h"><h2>Did it arrive?</h2></div>
        <div className="group">{waiting.map((i) => (
          <button key={i.id} className="rowx" onClick={() => openModal({ type: 'income', mode: 'view', id: i.id })}>
            <div className="datebox late"><b className="num">{fmtDate(i.originalDate ?? i.date, 'day')}</b><span>{mon(i.originalDate ?? i.date)}</span></div>
            <div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{i.label}</div><div className="li-sub">Expected {fmtDate(i.originalDate!)} · tap to confirm</div></div>
            <div className="right stack" style={{ alignItems: 'flex-end', gap: 4 }}><span className="amt-md num c-proj">+<Money v={i.amount} /></span>{certainty(i.certainty)}</div>
          </button>))}</div>
      </>)}

      <div className="group-h"><h2>Coming up</h2></div>
      <div className="group">
        {occ.length === 0 && <div className="pad small muted">Nothing expected in the next {days} days.</div>}
        {occ.map((o) => (
          <button key={o.inc.id + o.date} className="rowx" onClick={() => openModal({ type: 'income', mode: 'view', id: o.inc.id })}>
            <div className="datebox proj"><b className="num">{fmtDate(o.date, 'day')}</b><span>{mon(o.date)}</span></div>
            <div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{o.inc.label}</div><div className="li-sub">{relDay(o.date, data.today)}{o.inc.repeat !== 'none' ? ' · repeats' : ''}</div></div>
            <div className="right stack" style={{ alignItems: 'flex-end', gap: 4 }}><span className="amt-md num c-proj">+<Money v={o.amount} /></span>{certainty(o.inc.certainty)}</div>
          </button>
        ))}
      </div>

      {received.length > 0 && (<>
        <div className="group-h"><h2>Recently received</h2><a className="sect-link" href="#/activity?kind=income">All<ChevronRight size={14} /></a></div>
        <div className="group">{received.map((t) => (
          <button className="rowx" key={t.id} onClick={() => openModal({ type: 'txn', mode: 'view', id: t.id })}><div className="datebox"><b className="num">{fmtDate(t.date, 'day')}</b><span>{mon(t.date)}</span></div><div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{t.payee}</div><div className="li-sub">{data.accounts.find((x) => x.id === t.accountId)?.name}</div></div><Money v={t.amount} sign className="amt-md pos" /></button>
        ))}</div>
      </>)}
    </div>
  );
}
/** Kept for older imports: the full Expected income view. */
export const IncomeTab = IncomePage;

// ── Forecast ────────────────────────────────────────────────
export function ForecastTab() {
  const { data } = useStore();
  const [horizon, setHorizon] = useState(90);
  const [scenario, setScenario] = useState<Scenario>('both');
  const f = useMemo(() => buildForecast(data, 365), [data]);
  const sf = shortfall(f, horizon);
  const cons = f.conservative[horizon], opt = f.optimistic[horizon];
  const events = cashEvents(data, addDays(data.today, 1), addDays(data.today, 35));
  const balAt = (date: string, s: 'conservative' | 'optimistic') => f[s][Math.max(0, diffDays(date, data.today))]?.balance ?? 0;
  const firstShort = f.conservative.slice(0, horizon + 1).find((p) => p.balance < 0);
  const trigger = firstShort ? [...cashEvents(data, addDays(data.today, 1), firstShort.date)].filter((e) => e.amount < 0).pop() : undefined;
  return (
    <div className="fade-in">
      <div className="row between" style={{ marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
        <Seg value={scenario} onChange={setScenario} options={[{ v: 'both', label: 'Both' }, { v: 'conservative', label: 'Conservative' }, { v: 'optimistic', label: 'Optimistic' }]} />
        <Seg value={String(horizon) as '90'} onChange={(v) => setHorizon(Number(v))} options={[{ v: '30', label: '30D' }, { v: '90', label: '90D' }, { v: '365', label: '12M' }]} />
      </div>
      <section className="card pad" style={{ marginBottom: 16 }}>
        <div className="sect-head"><div><h2 className="sect-title">Checking &amp; cash <StatusPill status="proj">Projected</StatusPill></h2><div className="small muted">Solid line is recorded history. Everything right of “Today” is a projection.</div></div></div>
        <ForecastChart f={f} horizon={horizon} scenario={scenario} today={data.today} height={400} />
        <div style={{ marginTop: 12 }}><ForecastLegend scenario={scenario} /></div>
      </section>

      <div className="grid g12" style={{ marginBottom: 16 }}>
        <div className="card pad" style={{ gridColumn: 'span 4' }}>
          <div className="eyebrow">Conservative low point</div>
          <div className={cn('amt-xl num', sf.min.balance < 0 && 'neg')} style={{ marginTop: 4 }}><Money v={sf.min.balance} cents={false} /></div>
          <div className="small muted" style={{ marginTop: 2 }}>{fmtDate(sf.min.date)} · guaranteed income only</div></div>
        <div className="card pad" style={{ gridColumn: 'span 4' }}>
          <div className="eyebrow">Optimistic low point</div>
          <div className={cn('amt-xl num', sf.optMin.balance < 0 && 'neg')} style={{ marginTop: 4 }}><Money v={sf.optMin.balance} cents={false} /></div>
          <div className="small muted" style={{ marginTop: 2 }}>{fmtDate(sf.optMin.date)} · with anticipated income</div></div>
        <div className="card pad" style={{ gridColumn: 'span 4' }}>
          <div className="eyebrow">In {horizon === 365 ? '12 months' : `${horizon} days`}</div>
          <div className="amt-lg num" style={{ marginTop: 6 }}><span className="c-proj"><Money v={cons.balance} cents={false} /></span> <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>to</span> <span className="c-proj"><Money v={opt.balance} cents={false} /></span></div>
          <div className="small muted" style={{ marginTop: 2 }}>Conservative → optimistic</div></div>
      </div>

      {firstShort ? (
        <div style={{ marginBottom: 16 }}><Callout tone="warn" icon={<TrendingDown />}>
          <b>Possible shortfall from {fmtDate(firstShort.date)}.</b> Counting only guaranteed income, checking &amp; cash would go below $0{trigger ? <> — {trigger.label} ({money(-trigger.amount, { cents: false })}) leaves on {fmtDate(trigger.date)}</> : ''}. Moving a bill, trimming a flexible category, or confirming an anticipated payment would close the gap. This is a projection, not a balance.</Callout></div>
      ) : <div style={{ marginBottom: 16 }}><Callout icon={<Info />}>No shortfall projected in this window.</Callout></div>}

      <section className="card" style={{ overflow: 'hidden' }}>
        <div className="pad" style={{ paddingBottom: 6 }}><div className="sect-head" style={{ marginBottom: 0 }}><h2 className="sect-title">Next 5 weeks, event by event</h2><span className="small muted">Conservative running balance</span></div></div>
        <div className="list">
          {events.map((e, i) => {
            const bal = balAt(e.date, 'conservative');
            return (
              <div className="li" key={i} style={{ padding: '11px 20px' }}>
                <div className={cn('datebox', e.kind.startsWith('income') && 'proj')}><b className="num">{fmtDate(e.date, 'day')}</b><span>{mon(e.date)}</span></div>
                <div className="grow"><div className="li-title ellipsis" style={{ fontSize: 13.5 }}>{e.label}</div>
                  <div className="li-sub" style={{ fontSize: 12 }}>{e.kind === 'income-g' ? 'Guaranteed income' : e.kind === 'income-a' ? 'Anticipated income · optimistic only' : e.kind === 'scheduled' ? 'Scheduled transaction' : 'Bill'}</div></div>
                <div className="right"><div className={cn('amt-md num', e.amount > 0 ? 'c-proj' : '')}>{money(e.amount, { sign: true, cents: false })}</div>
                  <div className={cn('xs num', bal < 0 ? 'neg' : 'muted')} style={{ fontWeight: bal < 0 ? 650 : 500 }}>{e.kind === 'income-a' ? 'not counted' : `bal ${money(bal, { cents: false })}`}</div></div>
              </div>
            );
          })}
        </div>
      </section>
      <p className="xs muted" style={{ marginTop: 10 }}>Assumes ~{money(f.flexDaily, { cents: false })}/day of everyday spending (your 2-month average), all bills on their due dates, and planned items below. Savings accounts are excluded.</p>
    </div>
  );
}
// ── Calendar ────────────────────────────────────────────────
export function CalendarTab() {
  const { data, openModal } = useStore();
  const [month, setMonth] = useState(monthKey(data.today));
  const [sel, setSel] = useState(data.today);
  // Completed occurrences are history (kept in Activity and the item's payment history): the default calendar shows only what is still to be paid.
  const [showPaid, setShowPaid] = useState(false);
  const first = parse(`${month}-01`);
  const lead = first.getDay();
  const dim = daysInMonth(month);
  const cells: string[] = [];
  for (let i = -lead; i < 42 - lead; i++) cells.push(addDays(`${month}-01`, i));
  const from = cells[0], to = cells[cells.length - 1];
  const bills = billOccurrences(data, from, to).filter((b) => showPaid || !b.paid);
  const incomes = incomeOccurrences(data, from, to);
  const planned = cashEvents(data, from, to).filter((e) => e.kind === 'scheduled');
  const evFor = (d: string) => ({
    bills: bills.filter((b) => b.date === d), income: incomes.filter((i) => i.date === d), planned: planned.filter((p) => p.date === d),
  });
  const selEv = evFor(sel);
  const rows = Math.ceil((lead + dim) / 7);
  return (
    <div className="fade-in">
      <section className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
        <div className="pad row between" style={{ paddingBottom: 12 }}>
          <h2 className="sect-title" style={{ fontSize: 17 }}>{monthLabel(month, true)}</h2>
          <div className="row gap8">
            <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(monthShift(month, -1))}><ChevronLeft /></button>
            <button className="btn sm" onClick={() => { setMonth(monthKey(data.today)); setSel(data.today); }}>Today</button>
            <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(monthShift(month, 1))}><ChevronRight /></button>
          </div>
        </div>
        <div className="cal">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div className="cal-h" key={d}>{d}</div>)}
          {cells.slice(0, rows * 7).map((d) => {
            const e = evFor(d);
            const out = monthKey(d) !== month;
            const items = [
              ...e.bills.map((b) => ({ k: `b${b.bill.id}`, label: b.bill.name, cls: b.paid ? 'paid' : b.status === 'overdue' ? 'late' : 'bill', fn: () => openModal({ type: 'bill', billId: b.bill.id, date: b.date }) })),
              ...e.income.map((i) => ({ k: `i${i.inc.id}`, label: `+${compact(i.amount)} ${i.inc.label.split(' · ')[0]}`, cls: i.inc.certainty === 'guaranteed' ? 'inc-g' : 'inc-a', fn: () => openModal({ type: 'income', mode: 'view', id: i.inc.id }) })),
              ...e.planned.map((p) => ({ k: `p${p.label}`, label: p.label, cls: 'bill', fn: () => setSel(d) })),
            ];
            return (
              <div key={d} className={cn('cal-d', out && 'out', d === data.today && 'today')} role="button" tabIndex={0} aria-label={`${fmtDate(d, 'long')}, ${items.length} events`}
                onClick={() => setSel(d)} onKeyDown={(ev) => { if (ev.key === 'Enter') setSel(d); }} style={{ cursor: 'pointer', ...(d === sel ? { boxShadow: 'inset 0 0 0 2px var(--planned)' } : {}) }}>
                <span className="n num">{fmtDate(d, 'day')}</span>
                <div className="cal-evs">
                  {items.slice(0, 3).map((it) => <button key={it.k} className={cn('ev', it.cls)} title={it.label} onClick={(ev) => { ev.stopPropagation(); setSel(d); it.fn(); }}>{it.label}</button>)}
                  {items.length > 3 && <span className="xs muted" style={{ paddingLeft: 4 }}>+{items.length - 3}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <div className="legend" style={{ marginBottom: 16 }}>
        <span><i className="sw" style={{ background: 'var(--surface-3)', border: '1px solid var(--line-2)' }} />Bill</span>
        <span><i className="sw" style={{ background: 'var(--neg-soft)', border: '1px solid var(--neg)' }} />Overdue</span>
        {showPaid && <span><i className="sw" style={{ background: 'var(--pos-soft)', border: '1px solid var(--pos)' }} />Paid</span>}
        <span><i className="sw" style={{ background: 'var(--proj-soft)', border: '1px solid var(--proj)' }} />Guaranteed income</span>
        <span><i className="sw" style={{ border: '1.5px dashed var(--proj)' }} />Anticipated income</span>
        <label className="row gap8" style={{ marginLeft: 'auto', cursor: 'pointer' }}><input type="checkbox" data-testid="show-paid" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} />Show paid</label>
      </div>
      <section className="card" style={{ overflow: 'hidden' }}>
        <div className="pad" style={{ paddingBottom: 6 }}><h2 className="sect-title">{fmtDate(sel, 'long')}</h2></div>
        {selEv.bills.length + selEv.income.length + selEv.planned.length === 0 ? <div className="small muted" style={{ padding: '4px 20px 18px' }}>Nothing scheduled.</div> : (
          <div className="list">
            {selEv.bills.map((b) => <button className="li" key={b.bill.id} onClick={() => openModal({ type: 'bill', billId: b.bill.id, date: b.date })}><div className="li-ico"><Bell /></div><div className="grow"><div className="li-title">{b.bill.name}</div><div className="li-sub">Bill</div></div><div className="right stack" style={{ alignItems: 'flex-end', gap: 4 }}><Money v={-b.bill.amount} className="amt-md" />{billStatusPill(b, data.today)}</div></button>)}
            {selEv.income.map((i) => <button className="li" key={i.inc.id} onClick={() => openModal({ type: 'income', mode: 'view', id: i.inc.id })}><div className="li-ico proj"><Receipt /></div><div className="grow"><div className="li-title">{i.inc.label}</div><div className="li-sub">Expected · {i.inc.certainty}</div></div><Money v={i.amount} sign className="amt-md c-proj" /></button>)}
            {selEv.planned.map((p) => <div className="li" key={p.label}><div className="li-ico"><Info /></div><div className="grow"><div className="li-title">{p.label}</div><div className="li-sub">Scheduled transaction</div></div><Money v={p.amount} className="amt-md" /></div>)}
          </div>
        )}
      </section>
    </div>
  );
}

export function CalendarPage() {
  const { openModal } = useStore();
  return <div className="page"><PageHead title="Calendar" actions={<button className="btn" onClick={() => openModal({ type: 'income', mode: 'add' })}><Plus />Expected income</button>} /><CalendarTab /></div>;
}
