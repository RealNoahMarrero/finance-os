import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeftRight, BarChart3, CalendarDays, ChevronDown, Coins, CreditCard, Ellipsis, Gauge, Home, Landmark, Menu, ListChecks, Minus, Moon, Plus, Receipt, Settings as Cog, Sun } from 'lucide-react';
import { useStore } from './store';
import { SheetHost } from './sheets';
import { Notice } from './Login';
import { Overview } from './pages/Overview';
import { Transactions } from './pages/Transactions';
import { Plan } from './pages/PlanPage';
import { CalendarPage, IncomePage } from './pages/Plan';
import { cn } from './lib';
import { READ_ONLY } from './supabase';

// Heavier, less-visited screens load on demand so the first paint is smaller.
const Insights = lazy(() => import('./pages/Insights').then((m) => ({ default: m.Insights })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Accounts = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.Accounts })));
const AccountDetail = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.AccountDetail })));
const Credit = lazy(() => import('./pages/Credit').then((m) => ({ default: m.Credit })));

export interface Route { name: string; id?: string; query: URLSearchParams }
/** Canonical routes: '', plan, accounts, calendar, income, credit, activity, insights, settings. Every earlier address
 *  (#/bills, #/budget, #/plan?view=calendar, #/plan/income, #/transactions, #/insights/credit ...) still lands on the right screen. */
function normalize(name: string, id: string | undefined, query: URLSearchParams): Route {
  if (name === 'transactions') return { name: 'activity', id, query };
  if (name === 'insights' && id === 'credit') return { name: 'credit', query };
  if (name === 'plan' || name === 'budget' || name === 'bills') {
    if (name === 'plan' && id === 'forecast') return { name: 'insights', id: 'forecast', query };
    if (query.get('tab') === 'income' || id === 'income' || query.get('view') === 'income') return { name: 'income', query };
    if (id === 'calendar' || query.get('view') === 'calendar') return { name: 'calendar', query };
    const q = new URLSearchParams(query);
    if (query.get('tab') === 'paused') q.set('filter', 'archived');
    q.delete('tab'); q.delete('view');
    return { name: 'plan', query: q };
  }
  return { name, id, query };
}
function useRoute(): Route {
  const [h, setH] = useState(() => location.hash.slice(1) || '/');
  useEffect(() => { const f = () => { setH(location.hash.slice(1) || '/'); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const [path, qs = ''] = h.split('?');
  const seg = path.split('/').filter(Boolean);
  return normalize(seg[0] ?? '', seg[1], new URLSearchParams(qs));
}

/** Everyday destinations first; the rest lives under More. */
export const NAV = [
  { to: '/', key: '', label: 'Home', icon: Home },
  { to: '/plan', key: 'plan', label: 'Plan', icon: ListChecks },
  { to: '/accounts', key: 'accounts', label: 'Accounts', icon: Landmark },
  { to: '/calendar', key: 'calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/income', key: 'income', label: 'Expected income', icon: Coins },
];
export const MORE_NAV = [
  { to: '/credit', key: 'credit', label: 'Credit', icon: CreditCard },
  { to: '/activity', key: 'activity', label: 'Activity', icon: Receipt },
  { to: '/insights', key: 'insights', label: 'Insights', icon: BarChart3 },
  { to: '/insights/forecast', key: 'forecast', label: 'Forecast', icon: Gauge },
  { to: '/settings', key: 'settings', label: 'Settings', icon: Cog },
];

export function App() {
  const { data, openModal, status, loadError, refresh, resolvedTheme, toggleTheme } = useStore();
  const r = useRoute();
  const [addOpen, setAddOpen] = useState(false);
  // The Add menu closes on any click outside it.
  useEffect(() => { if (!addOpen) return; const f = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.quick-add')) setAddOpen(false); }; addEventListener('mousedown', f); return () => removeEventListener('mousedown', f); }, [addOpen]);
  const [moreSaved, setMoreSaved] = useState(() => { try { return localStorage.getItem('fos-nav-more') === '1'; } catch { return false; } });
  const setMore = (v: boolean) => { setMoreSaved(v); try { localStorage.setItem('fos-nav-more', v ? '1' : '0'); } catch { /* storage unavailable */ } };

  // Keyboard: E expense, I income, T transfer, M move money (never while typing, in a field, with a modifier, or with a dialog open).
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable || document.querySelector('[role=dialog]') || !data.accounts.length) return;
      const k = e.key.toLowerCase();
      if (k === 'e') { e.preventDefault(); openModal({ type: 'txn', mode: 'add' }); }
      else if (k === 'i') { e.preventDefault(); openModal({ type: 'txn', mode: 'add', prefill: { type: 'income' } }); }
      else if (k === 't') { e.preventDefault(); openModal({ type: 'txn', mode: 'add', prefill: { type: 'transfer' } }); }
      else if (k === 'm') { e.preventDefault(); openModal({ type: 'move' }); }
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [openModal, data.accounts.length]);

  let page;
  switch (r.name) {
    case 'activity': page = <Transactions query={r.query} />; break;
    case 'accounts': page = r.id ? <AccountDetail id={r.id} /> : <Accounts />; break;
    case 'plan': page = <Plan query={r.query} />; break;
    case 'calendar': page = <CalendarPage />; break;
    case 'income': page = <IncomePage />; break;
    case 'credit': page = <Credit />; break;
    case 'insights': page = <Insights tab={r.id === 'forecast' ? 'forecast' : 'overview'} />; break;
    case 'settings': page = <Settings />; break;
    default: page = <Overview />;
  }
  if (status === 'loading') return <div className="boot" aria-busy="true" aria-label="Loading your finances"><span className="boot-dot" /></div>;
  if (status === 'error') return <Notice title="Couldn’t load your data" action={<button className="btn primary" onClick={() => void refresh()}>Try again</button>}>{loadError || 'The database didn’t respond.'} Nothing has been changed.</Notice>;
  const here = r.name === 'insights' && r.id === 'forecast' ? 'forecast' : r.name;
  // More stays open when you open it (remembered), and is always open while you are on one of its pages.
  const inMore = MORE_NAV.some((n) => n.key === here);
  const moreOpen = moreSaved || inMore;
  const active = (k: string) => (here === k ? 'page' : undefined);
  const tab = (to: string, key: string, label: string, Icon: typeof Home) => (
    <a href={`#${to}`} aria-current={active(key)}><Icon /><span>{label}</span></a>
  );

  return (
    <div className="app">
      {READ_ONLY && <div role="status" style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 90, background: 'var(--warn-soft)', color: 'var(--warn)', textAlign: 'center', fontSize: 12.5, fontWeight: 650, padding: '5px 12px' }}>Read-only preview of your data — nothing you do here is saved</div>}
      <a href="#main" className="sr" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand"><div className="brand-mark"><div><i style={{ width: 16 }} /><i style={{ width: 11, opacity: 0.8 }} /><i style={{ width: 7, opacity: 0.6 }} /></div></div><div className="brand-name">Finances</div></div>
        <div className="quick-add">
          <button className="btn primary add-btn" data-testid="add-txn" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}><Plus />Add transaction<ChevronDown className={cn('chev', addOpen && 'open')} /></button>
          {addOpen && (
            <div className="add-menu" role="menu" aria-label="Add transaction" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAddOpen(false); } }}>
              <button role="menuitem" className="btn qa qa-exp" data-testid="add-expense" aria-keyshortcuts="E" autoFocus onClick={() => { setAddOpen(false); openModal({ type: 'txn', mode: 'add' }); }}><Minus />Expense<kbd className="kbd">E</kbd></button>
              <button role="menuitem" className="btn qa qa-inc" data-testid="add-income" aria-keyshortcuts="I" onClick={() => { setAddOpen(false); openModal({ type: 'txn', mode: 'add', prefill: { type: 'income' } }); }}><Plus />Income<kbd className="kbd">I</kbd></button>
              <button role="menuitem" className="btn qa qa-xfer" data-testid="add-transfer" aria-keyshortcuts="T" onClick={() => { setAddOpen(false); openModal({ type: 'txn', mode: 'add', prefill: { type: 'transfer' } }); }}><ArrowLeftRight />Transfer<kbd className="kbd">T</kbd></button>
            </div>
          )}
        </div>
        <nav className="nav" aria-label="Primary">
          {NAV.map((n) => <a key={n.to} href={`#${n.to}`} aria-current={active(n.key)}><n.icon />{n.label}</a>)}
        </nav>
        <div className="side-spacer" />
        <nav className="nav nav-more" aria-label="More">
          <button className="nav-btn more-toggle" data-testid="more-toggle" aria-expanded={moreOpen} onClick={() => setMore(!moreOpen)}><Ellipsis />More<ChevronDown className={cn('chev', moreOpen && 'open')} /></button>
          {moreOpen && <div className="more-items">
            {MORE_NAV.map((n) => <a key={n.to} href={`#${n.to}`} aria-current={active(n.key)}><n.icon />{n.label}</a>)}
            <button className="nav-btn" data-testid="theme-toggle" onClick={toggleTheme} aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}>{resolvedTheme === 'dark' ? <Sun /> : <Moon />}{resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
          </div>}
        </nav>
      </aside>

      <main className="main" id="main" tabIndex={-1}>
        <header className="mobile-head">
          <div className="brand"><div className="brand-mark"><div><i style={{ width: 14 }} /><i style={{ width: 10, opacity: 0.8 }} /><i style={{ width: 6, opacity: 0.6 }} /></div></div><div className="brand-name">Finances</div></div>
          <button className="more-btn" aria-label="More: Expected income, Credit, Activity, Insights, Settings" onClick={() => openModal({ type: 'menu' })}><Menu />More</button>
        </header>
        <Suspense fallback={<div className="page" aria-busy="true"><div className="skeleton" style={{ height: 120 }} /></div>}>{page}</Suspense>
      </main>

      <nav className="tabbar" aria-label="Primary">
        {tab('/', '', 'Home', Home)}
        {tab('/plan', 'plan', 'Plan', ListChecks)}
        <button className="tab" aria-label="Add: expense, income, transfer or move money" data-testid="fab" onClick={() => openModal({ type: 'quick' })}><span className={cn('fab')}><Plus /></span></button>
        {tab('/accounts', 'accounts', 'Accounts', Landmark)}
        {tab('/calendar', 'calendar', 'Calendar', CalendarDays)}
      </nav>
      <SheetHost />
    </div>
  );
}
