import { Plus, Landmark, ChevronRight, CircleCheck, ArrowLeftRight, ListChecks, TriangleAlert } from 'lucide-react';
import { useStore } from '../store';
import {
  cashCheck, cardsOwed, loansOwed, netWorth, netWorthSeries, upcomingBills, groupBills, allEnvelopes, overspent, readyToAssign, underfunded, monthlyFlow, usualSpend, expectedIncomeSummary, staleness, type DataState, type Account,
} from '../data';
import { cn, daysInMonth, diffDays, fmtDate, money, monthKey, parse, plural, sum } from '../lib';
import { AccountIcon, Empty, Money, StatusPill } from '../ui';
import { PageHead } from '../shared';

export interface Insight { id: string; tone: 'pos' | 'warn' | 'planned' | 'proj'; title: string; text: string; href?: string }
export function buildInsights(d: DataState): Insight[] {
  const out: Insight[] = [];
  const cur = monthKey(d.today);
  const frac = parse(d.today).getDate() / daysInMonth(cur);
  // 1) pace of the most over-pace flexible category
  const pace = allEnvelopes(d)
    .filter((e) => { const g = d.groups.find((x) => x.id === e.cat.groupId); return !!g && (g.kind === 'lifestyle' || g.kind === 'everyday') && e.env.spent > 0 && !e.cat.hidden; })
    .map((e) => ({ ...e, usual: usualSpend(d, e.cat.id), projected: Math.round(e.env.spent / frac) }))
    .filter((e) => e.usual > 0 && e.projected > e.usual * 1.25)
    .sort((a, b) => b.projected / b.usual - a.projected / a.usual)[0];
  if (pace) out.push({ id: 'pace', tone: 'warn', title: `${pace.cat.name} is running ahead of your usual`, text: `${money(pace.env.spent, { cents: false })} spent in ${Math.round(frac * daysInMonth(cur))} days — on pace for about ${money(pace.projected, { cents: false })} vs a usual ${money(pace.usual, { cents: false })}.`, href: '/insights' });
  // 2) unusually large purchase
  const recent = d.txns.filter((t) => t.type === 'expense' && !t.adjustment && diffDays(d.today, t.date) <= 12 && diffDays(d.today, t.date) >= 0);
  for (const t of recent) {
    const prior = d.txns.filter((x) => x.id !== t.id && x.payee === t.payee && x.type === 'expense' && x.date < t.date);
    if (prior.length >= 2) {
      const avg = sum(prior, (x) => x.amount) / prior.length;
      if (t.amount > avg * 2.5) { out.push({ id: 'unusual', tone: 'proj', title: `${t.payee} was larger than usual`, text: `${money(t.amount)} on ${fmtDate(t.date)} — about ${(t.amount / avg).toFixed(1)}× your typical ${money(Math.round(avg))} there.` }); break; }
    }
  }
  // 3) saving rate last full month
  const flow = monthlyFlow(d);
  const last = flow[flow.length - 2];
  if (last && last.income > 0) {
    const kept = last.income - last.expense;
    out.push({ id: 'saved', tone: 'pos', title: `You kept ${Math.round((kept / last.income) * 100)}% of last month’s income`, text: `${money(kept, { cents: false })} left after ${money(last.expense, { cents: false })} of spending in ${new Date(2000, parse(last.key + '-01').getMonth(), 1).toLocaleString('en', { month: 'long' })}.` });
  }
  void netWorthSeries;
  return out;
}

/** Exceptional items only. Missed bills live in Upcoming (with their Pay action) and overdue income in Expected income, so nothing is shown twice. */
function Attention({ d }: { d: DataState }) {
  const { openModal } = useStore();
  const items: { id: string; tone: 'neg' | 'warn' | ''; title: string; sub: string; action: string; run: () => void }[] = [];
  for (const e of overspent(d)) items.push({ id: `o${e.cat.id}`, tone: 'warn', title: `${e.cat.name} is over by ${money(-e.env.avail)}`, sub: 'Cover it from Ready to Assign or another item', action: 'Cover', run: () => openModal({ type: 'move', to: e.cat.id, amount: -e.env.avail }) });
  const rta = readyToAssign(d);
  if (rta < 0) items.push({ id: 'rta', tone: 'warn', title: `${money(-rta)} more is set aside than you have`, sub: 'Move money back to Ready to Assign', action: 'Review', run: () => openModal({ type: 'move', to: 'rta', amount: -rta }) });
  for (const g of groupBills(upcomingBills(d, 7)).filter((x) => x.missed === 0 && x.next.short > 0 && !x.next.future)) items.push({ id: `f${g.bill.id}`, tone: '', title: `${g.bill.name} needs ${money(g.next.short)} more`, sub: `Due ${fmtDate(g.next.date)} · ${money(g.next.funded)} of ${money(g.bill.amount)} set aside`, action: 'Fund', run: () => openModal({ type: 'move', from: 'rta', to: g.bill.categoryId, amount: g.next.short }) });
  for (const g of groupBills(upcomingBills(d, 0)).filter((x) => x.missed > 0)) items.unshift({ id: `m${g.bill.id}`, tone: 'neg', title: g.missed > 1 ? `${g.bill.name}: ${g.missed} payments overdue` : `${g.bill.name} is overdue`, sub: `${money(g.total)} · was due ${fmtDate(g.next.date)}`, action: 'Open', run: () => openModal({ type: 'category', id: g.bill.categoryId ?? g.bill.id }) });
  if (!items.length) return <div className="group"><div className="rowx"><CircleCheck size={22} style={{ color: 'var(--pos)' }} /><div className="grow li-title">Nothing needs your attention</div></div></div>;
  return (
    <div className="group" data-testid="attention">
      {items.slice(0, 4).map((x) => (
        <div key={x.id} className={`rowx attn-row ${x.tone}`}>
          <div className="grow"><div className="li-title" style={{ color: x.tone === 'neg' ? 'var(--neg)' : undefined }}>{x.title}</div><div className="li-sub">{x.sub}</div></div>
          <button className="btn sm" onClick={x.run}>{x.action}</button>
        </div>
      ))}
      {items.length > 4 && <div className="rowx xs muted">+ {items.length - 4} more in Plan</div>}
    </div>
  );
}

export function Overview() {
  const { data, openModal } = useStore();
  if (data.accounts.length === 0) return <Welcome />;

  const cc = cashCheck(data);
  const rta = cc.rta;
  const cash = data.accounts.filter((a) => a.type !== 'credit');
  const cards = data.accounts.filter((a) => a.type === 'credit');
  const inSet = cc.cash - rta; // money already given a job in Plan items
  // Presentation only: Ready to Assign still counts every cash and savings account, exactly as before.
  const operating = sum(cash.filter((a) => a.type === 'checking' || a.type === 'cash'), (a) => a.balance);
  const savings = sum(cash.filter((a) => a.type === 'savings'), (a) => a.balance);
  const inc = expectedIncomeSummary(data, 30);
  const projected = rta + inc.guaranteed;
  const tone = (v: number) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const accountRow = (a: Account) => {
    const credit = a.type === 'credit';
    return (
      <a key={a.id} className="rowx acct-row" href={`#/accounts/${a.id}`} aria-label={`${a.name}, ${credit ? 'owed' : 'balance'} ${money(a.balance)}`}>
        <div className="li-ico"><AccountIcon type={a.type} /></div>
        <div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{a.name}</div>{credit && <div className="li-sub">Owed{a.limit ? ` · ${money(Math.max(0, a.limit - a.balance))} available` : ''}</div>}</div>
        <div className={cn('amt-lg num', !credit && a.balance < 0 && 'neg')}><Money v={a.balance} /></div><ChevronRight size={16} className="muted" />
      </a>
    );
  };

  return (
    <div className="page home">
      <PageHead title="Home" sub={fmtDate(data.today, 'long')} />
      <section className={cn('card pad home-summary', rta < 0 && 'over')} aria-label="Summary" data-testid="ov-summary">
        <div className="hs-main">
          <div>
            <div className="eyebrow">{rta < 0 ? 'Over-assigned' : 'Ready to assign'}</div>
            <div className={cn('amt-hero num', tone(rta))} data-testid="ov-rta-value"><Money v={rta} /></div>
          </div>
          <a className="hs-proj" href="#/income" data-testid="ov-income" aria-label="Projected Ready to Assign, from Expected income">
            <div className="eyebrow">Projected · 30 days</div>
            <div className={cn('amt-lg num', tone(projected))} data-testid="ov-projected"><Money v={projected} /></div>
            <div className="xs muted">+ <span className="c-proj num" data-testid="ov-income-g">{money(inc.guaranteed)}</span> guaranteed income{inc.overdue.length > 0 ? <span className="warn"> · {inc.overdue.length} to confirm</span> : null}</div>
          </a>
        </div>
        <div className="hs-cash" data-testid="ov-cash-line">
          <div><span className="muted">Operating cash</span><b className="num" data-testid="ov-operating">{money(operating)}</b></div>
          <div><span className="muted">Savings</span><b className="num" data-testid="ov-savings">{money(savings)}</b></div>
          <div><span className="muted">Total</span><b className="num" data-testid="ov-cash">{money(cc.cash)}</b></div>
          <div><span className="muted">In Plan items</span><b className="num">{money(inSet)}</b></div>
        </div>
        <div className="home-actions" role="group" aria-label="Quick actions">
          <button className="btn primary" data-testid="ov-rta-action" onClick={() => openModal(rta < 0 ? { type: 'move', to: 'rta', amount: -rta } : { type: 'move', from: 'rta' })}><ArrowLeftRight />{rta < 0 ? 'Fix over-assignment' : 'Move money'}</button>
          <a className="btn" href="#/plan" data-testid="ov-open-plan"><ListChecks />Plan</a>
        </div>
      </section>

      <div className="home-grid2">
        <section aria-label="Accounts" data-testid="home-accounts">
          <div className="section-h"><h2><Landmark />Accounts</h2><a className="sect-link" href="#/accounts">All<ChevronRight size={14} /></a></div>
          <div className="group">{cash.map(accountRow)}{cards.map(accountRow)}</div>
        </section>
        <section aria-label="Needs attention" data-testid="home-needs-attention">
          <div className="section-h"><h2><TriangleAlert />Needs attention</h2><a className="sect-link" href="#/calendar">Calendar<ChevronRight size={14} /></a></div>
          <Attention d={data} />
        </section>
      </div>
    </div>
  );
}

function Welcome() {
  const { openModal } = useStore();
  return (
    <div className="page">
      <PageHead title="Welcome to Finances" sub="A calm place for your household money." />
      <div className="card" style={{ maxWidth: 640 }}>
        <Empty icon={<Landmark />} title="Start with an account" text="Add the account you use most — checking is a good first one."
          action={<button className="btn primary" onClick={() => openModal({ type: 'account-add' })}><Plus />Add your first account</button>} />
      </div>
    </div>
  );
}
