import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Landmark, Pencil, Plus, Scale } from 'lucide-react';
import { useStore } from '../store';
import { balanceSeries, billOccurrences, liquidTotal, staleness, type Account } from '../data';
import { addDays, cn, compact, fmtDate, money } from '../lib';
import { AccountIcon, Callout, Empty, Money, StatusPill } from '../ui';
import { Spark } from '../charts';
import { PageHead, TxnRow, txnDisplayAmount } from '../shared';

export function StaleBadge({ a, today }: { a: Account; today: string }) {
  const s = staleness(a, today);
  if (s.level === 'never') return <StatusPill status="late">Not verified</StatusPill>;
  if (s.level === 'fresh') return <StatusPill status="ok">{s.days === 0 ? 'Reconciled today' : `Reconciled ${s.days}d ago`}</StatusPill>;
  if (s.level === 'aging') return <StatusPill status="warn">Check in · {s.days}d</StatusPill>;
  return <StatusPill status="late">Check balance · {s.days}d</StatusPill>;
}
const typeLabel = (a: Account) => (a.type === 'credit' ? 'Credit card' : a.type[0].toUpperCase() + a.type.slice(1));

export function Accounts() {
  const { data, openModal, setAccountOrder } = useStore();
  const [reorder, setReorder] = useState(false);
  if (data.accounts.length === 0) {
    return (
      <div className="page"><PageHead title="Accounts" />
        <div className="card"><Empty icon={<Landmark />} title="No accounts yet" text="Add checking, savings, cash or a credit card." action={<button className="btn primary" onClick={() => openModal({ type: 'account-add' })}><Plus />Add an account</button>} /></div></div>
    );
  }
  const cash = data.accounts.filter((a) => a.type !== 'credit');
  const cards = data.accounts.filter((a) => a.type === 'credit');
  const move = (list: Account[], i: number, dir: -1 | 1) => {
    const j = i + dir; if (j < 0 || j >= list.length) return;
    const next = [...list]; [next[i], next[j]] = [next[j], next[i]];
    const ids = (list === cash ? [...next, ...cards] : [...cash, ...next]).map((x) => x.id);
    void setAccountOrder(ids);
  };
  const orderRow = (list: Account[]) => (a: Account, i: number) => (
    <div key={a.id} className="rowx acct-row" data-testid="order-row">
      <div className="li-ico"><AccountIcon type={a.type} /></div>
      <div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{a.name}</div></div>
      <button className="icon-btn" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => move(list, i, -1)}><ChevronUp /></button>
      <button className="icon-btn" aria-label={`Move ${a.name} down`} disabled={i === list.length - 1} onClick={() => move(list, i, 1)}><ChevronDown /></button>
    </div>
  );
  const row = (a: Account) => {
    const credit = a.type === 'credit'; const util = credit && a.limit ? a.balance / a.limit : 0;
    return (
      <a key={a.id} className="rowx acct-row" href={`#/accounts/${a.id}`} aria-label={`${a.name}, ${credit ? 'owed ' : ''}${money(a.balance)}`}>
        <div className="li-ico"><AccountIcon type={a.type} /></div>
        <div className="grow" style={{ minWidth: 0 }}><div className="li-title ellipsis">{a.name}</div>
          <div className="li-sub">{credit ? (a.limit ? `${Math.round(util * 100)}% used · ${money(Math.max(0, a.limit - a.balance))} available` : 'Credit card') : typeLabel(a)}</div></div>
        <div className="right"><div className={cn('amt-lg num', !credit && a.balance < 0 && 'neg')}><Money v={a.balance} /></div>{credit && <div className="row-cap">owed</div>}</div>
        <ChevronRight size={16} className="muted" />
      </a>
    );
  };
  return (
    <div className="page">
      <PageHead title="Accounts" actions={<><button className={cn('btn', reorder && 'primary')} data-testid="reorder" onClick={() => setReorder((v) => !v)}>{reorder ? 'Done' : 'Reorder'}</button>{!reorder && <button className="btn primary" onClick={() => openModal({ type: 'account-add' })}><Plus />Add account</button>}</>} />
      <div className="group-h"><h2>Cash &amp; savings</h2><span className="small muted num">{money(liquidTotal(data))}</span></div>
      <div className="group">{reorder ? cash.map(orderRow(cash)) : cash.map(row)}</div>
      {cards.length > 0 && <><div className="group-h"><h2>Credit cards</h2><a className="sect-link" href="#/credit">Credit<ChevronRight size={14} /></a></div><div className="group">{reorder ? cards.map(orderRow(cards)) : cards.map(row)}</div></>}
      {data.allAccounts.some((x) => x.archived) && (
        <details style={{ marginTop: 18 }} data-testid="archived-accounts">
          <summary className="group-h" style={{ cursor: 'pointer', paddingTop: 0 }}><h2>Archived accounts · {data.allAccounts.filter((x) => x.archived).length}</h2></summary>
          <div className="group">{data.allAccounts.filter((x) => x.archived).map((x) => (
            <div className="rowx" key={x.id}><div className="li-ico"><AccountIcon type={x.type} /></div><div className="grow"><div className="li-title">{x.name}</div><div className="li-sub">{typeLabel(x)} · history kept</div></div>
              <a className="btn sm" href={`#/accounts/${x.id}`}>History</a><button className="btn sm" onClick={() => openModal({ type: 'account-edit', id: x.id })}>Restore…</button></div>))}</div>
        </details>
      )}
      <div style={{ marginTop: 22 }}><button className="sect-link" data-testid="opening-balances" onClick={() => openModal({ type: 'cutover' })}><Scale size={14} />Opening balances</button></div>
    </div>
  );
}

export function AccountDetail({ id }: { id: string }) {
  const { data, openModal } = useStore();
  const [limit, setLimit] = useState(25);
  const a = data.allAccounts.find((x) => x.id === id);
  if (!a) return <div className="page"><Empty icon={<Landmark />} title="Account not found" text="It may no longer exist." action={<a className="btn" href="#/accounts">Back to accounts</a>} /></div>;
  const credit = a.type === 'credit';
  const txns = data.txns.filter((t) => (t.accountId === a.id || t.toAccountId === a.id) && t.date <= data.today).sort((x, y) => y.date.localeCompare(x.date));
  const s30 = balanceSeries(data, a.id, 30);
  const delta = s30[s30.length - 1] - s30[0];
  const bills = billOccurrences(data, data.today, addDays(data.today, 30)).filter((o) => !o.paid && (o.bill.accountId === a.id || o.bill.toAccountId === a.id)).slice(0, 3);
  return (
    <div className="page">
      <a href="#/accounts" className="sect-link" style={{ marginBottom: 12, display: 'inline-flex' }}><ChevronLeft size={16} />Accounts</a>
      <div className="topbar">
        <div><div className="eyebrow">{typeLabel(a)}{a.archived ? ' · archived' : ''}</div><h1 className="page-title" style={{ fontSize: 28 }}>{a.name}</h1></div>
        <div className="top-actions"><button className="btn" data-testid="edit-account" onClick={() => openModal({ type: 'account-edit', id: a.id })}><Pencil />{a.archived ? 'Restore…' : 'Edit'}</button>{!a.archived && <button className="btn primary" data-testid="update-balance" onClick={() => openModal({ type: 'reconcile', id: a.id })}><Scale />Update balance</button>}</div>
      </div>
      <div className="row gap24" style={{ alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 18 }}>
        <div><div className="eyebrow">{credit ? 'Recorded amount owed' : 'Recorded balance'}</div><div className={cn('amt-hero num', !credit && a.balance < 0 && 'neg')}><Money v={a.balance} /></div>
          <div className="small muted num" style={{ marginTop: 4, fontWeight: 560 }}>{money(delta, { sign: true })} in 30 days</div></div>
        <Spark values={s30} width={180} height={54} color={credit ? 'var(--ink-3)' : 'var(--accent)'} />
      </div>
      <div className="split-layout">
        <section>
          <div className="group-h"><h2>Transactions</h2><span className="small muted">{txns.length}</span></div>
          <div className="group">{txns.slice(0, limit).map((t, i, arr) => (
            <div key={t.id}>
              {a.baseline && t.date <= a.baseline && (i === 0 || arr[i - 1].date > a.baseline) && <div className="tx-day"><span>History through {fmtDate(a.baseline, 'long')} · not counted in the balance</span></div>}
              <div style={a.baseline && t.date <= a.baseline ? { opacity: 0.6 } : undefined}><TxnRow t={t} pov={a.id} onOpen={() => openModal({ type: 'txn', mode: 'view', id: t.id })} /></div>
            </div>
          ))}</div>
          {txns.length > limit && <div style={{ padding: 14, textAlign: 'center' }}><button className="btn" onClick={() => setLimit(limit + 25)}>Show more</button></div>}
        </section>
        <div className="rail">
          <details className="advanced" data-testid="balance-details"><summary className="group-h" style={{ cursor: 'pointer' }}><h2>Balance history &amp; opening balance</h2></summary>
            <div className="group">
              <div className="rowx"><div className="grow li-sub">Last verified</div><div className="small" style={{ fontWeight: 560 }}>{a.lastReconciled ? fmtDate(a.lastReconciled, 'long') : 'Never'}</div></div>
              {a.baseline && <div className="rowx"><div className="grow li-sub">Opening balance</div><div className="small num" style={{ fontWeight: 560 }}>{money(a.openingBalance ?? 0)} · {fmtDate(a.baseline)}</div></div>}
              {credit && a.limit && <div className="rowx"><div className="grow li-sub">Credit limit</div><div className="small num" style={{ fontWeight: 560 }}>{money(a.limit, { cents: false })}</div></div>}
              {data.reconciliations.filter((r) => r.accountId === a.id).slice(0, 3).map((r) => <div className="rowx" key={r.id}><div className="grow li-sub">{fmtDate(r.date)}</div><div className="small num">{r.diff === 0 ? 'matched' : `adjusted ${money(r.diff, { sign: true })}`}</div></div>)}
              {a.baseline && <div className="rowx" style={{ justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => openModal({ type: 'cutover', id: a.id })}>Change opening balance</button></div>}
            </div>
            {a.derived != null && a.derived !== a.balance && (() => {
              const diff = a.balance - a.derived;
              const day = a.baseline ? txns.filter((t) => t.date === a.baseline && !t.adjustment) : [];
              const eff = day.reduce((n, t) => n + (credit ? -1 : 1) * txnDisplayAmount(data, t, a.id).v, 0);
              const explained = day.length > 0 && eff === diff;
              return <div style={{ marginTop: 10 }} data-testid="drift-note"><Callout tone="warn">{explained
                ? <>The recorded balance is <b className="num">{money(Math.abs(diff))}</b> {diff < 0 ? 'lower' : 'higher'} than the opening balance plus later transactions — exactly {day.length === 1 ? 'one transaction' : `${day.length} transactions`} dated on the opening-balance day ({day.map((t) => `${t.payee} ${money(t.amount)}`).join(', ')}). Reconcile against your bank to settle it.</>
                : <>Opening balance plus later transactions is <b className="num">{money(a.derived)}</b>; the recorded balance is <b className="num">{money(a.balance)}</b>. Reconcile against your bank to see which is right.</>}</Callout></div>;
            })()}
            {!a.baseline && <div className="rowx" style={{ justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => openModal({ type: 'cutover', id: a.id })}>Set opening balance</button></div>}
          </details>
          {bills.length > 0 && <div><div className="group-h"><h2>Coming from this account</h2></div><div className="group">{bills.map((o) => (
            <button key={o.bill.id + o.date} className="rowx" onClick={() => openModal({ type: 'bill', billId: o.bill.id, date: o.date })}><div className="grow"><div className="li-title">{o.bill.name}</div><div className="li-sub">{fmtDate(o.date)}</div></div><div className="amt-md num"><Money v={o.bill.amount} /></div></button>))}</div></div>}
        </div>
      </div>
    </div>
  );
}
