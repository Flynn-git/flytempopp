import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type SignalRow, type SignalQuery, type Suggestion } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { orgName } from '../lib/orgs';
import { SIGNAL_SOURCES, type SignalKind } from '../../shared/signals';
import { useApp } from '../state';
import { OrgForm, blankOrg } from '../components/OrgForm';
import { Empty, Ext, Field, Modal, Pill, Score } from '../components/ui';

export const KIND_LABEL: Record<SignalKind, string> = { news: 'News', funding: 'Funding', hiring: 'Hiring', tender: 'Tender', note: 'Team note' };
const KINDS = Object.keys(KIND_LABEL) as SignalKind[];

function SignalItem({ s, onChange, showOrgs = true }: { s: SignalRow; onChange: () => void; showOrgs?: boolean }) {
  const app = useApp();
  const [linking, setLinking] = useState(false);
  const set = async (patch: { status?: SignalRow['status']; org_ids?: string[] }) => {
    try {
      await api.patchSignal(s.id, patch);
      onChange();
    } catch (e) {
      app.toast((e as Error).message);
    }
  };
  const source = SIGNAL_SOURCES[s.source]?.name ?? s.source;
  return (
    <li className={`signal ${s.kind}${s.status === 'useful' ? ' useful' : ''}`}>
      <div className="sighead">
        <Pill tone={s.kind === 'funding' || s.kind === 'hiring' ? 'accent' : ''}>{KIND_LABEL[s.kind]}</Pill>
        <small className="muted">{fmtDate(s.published_at)} · {source}</small>
        <Score value={s.score} />
      </div>
      <h4>{s.url ? <Ext href={s.url}>{s.title}</Ext> : s.title}</h4>
      {s.summary && <p className="small">{s.summary}{s.value ? ` · ${fmtMoney(s.value, s.currency ?? 'GBP')}` : ''}</p>}
      <div className="sigfoot">
        {showOrgs && s.org_ids.map((o) => <a key={o} className="pill dim" href={`#org-${o}`}>{orgName(o)}</a>)}
        {showOrgs && !s.org_ids.length && s.org_hint && <small className="muted">Recipient: {s.org_hint} (not tracked)</small>}
        <span className="grow" />
        <span className="sigactions">
        {app.mode === 'remote' || s.source === 'team' ? (
          <>
            <button className="ghost" onClick={() => setLinking(true)}>Link</button>
            <button className="ghost" aria-pressed={s.status === 'useful'} onClick={() => set({ status: s.status === 'useful' ? 'new' : 'useful' })}>{s.status === 'useful' ? 'Useful ✓' : 'Useful'}</button>
            <button className="ghost" onClick={() => set({ status: 'dismissed' })}>Dismiss</button>
          </>
        ) : null}
        </span>
      </div>
      {linking && (
        <Modal title="Link to organisations" onClose={() => setLinking(false)}>
          <LinkPicker initial={s.org_ids} onSave={async (ids) => { await set({ org_ids: ids }); setLinking(false); }} />
        </Modal>
      )}
    </li>
  );
}

function LinkPicker({ initial, onSave }: { initial: string[]; onSave: (ids: string[]) => void }) {
  const app = useApp();
  const [ids, setIds] = useState(initial);
  const [q, setQ] = useState('');
  const all = useMemo(() => [...app.makers, ...app.accounts].filter((o) => o.meta?.status !== 'Archived').sort((a, b) => a.name.localeCompare(b.name)), [app.makers, app.accounts]);
  const shown = all.filter((o) => ids.includes(o.id) || !q || o.name.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  return (
    <div>
      <input type="search" placeholder="Find organisation" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find organisation" />
      <ul className="checklist">
        {shown.map((o) => (
          <li key={o.id}>
            <label><input type="checkbox" checked={ids.includes(o.id)} onChange={(e) => setIds(e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id))} /> {o.name}</label>
          </li>
        ))}
      </ul>
      <div className="row end"><button onClick={() => onSave(ids)}>Save links</button></div>
    </div>
  );
}

/** Signals for one organisation or for the whole market, with a form to log intel the feeds can't see. */
export function SignalList({ query, orgId, title = 'Signals', compact }: { query: SignalQuery; orgId?: string; title?: string; compact?: boolean }) {
  const app = useApp();
  const [rows, setRows] = useState<SignalRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(!compact);
  const key = JSON.stringify(query);
  const load = useCallback(async () => {
    try {
      const r = await api.signals(JSON.parse(key) as SignalQuery);
      setRows(r.signals);
      setTotal(r.total);
    } catch (e) {
      app.toast((e as Error).message);
      setRows([]);
    }
  }, [key, app]);
  useEffect(() => { void load(); }, [load, app.mode]);
  return (
    <section className="panel">
      <div className="row between">
        <h3>{title}</h3>
        <button className="secondary" onClick={() => setAdding(true)}>Log intel</button>
      </div>
      {rows == null ? (
        <p className="muted">Loading…</p>
      ) : rows.length ? (
        <>
          <ul className="signals">{(all ? rows : rows.slice(0, 5)).map((s) => <SignalItem key={s.id} s={s} onChange={load} showOrgs={!orgId} />)}</ul>
          {!all && rows.length > 5 && <button className="ghost showall" onClick={() => setAll(true)}>Show all {rows.length}</button>}
        </>
      ) : (
        <p className="muted">
          {app.mode === 'remote' ? 'No signals yet. News, funding and hiring are checked every 6 hours.' : 'Feeds need the backend: signals you log are kept in this browser.'}
        </p>
      )}
      {all && rows && total > rows.length && <p className="muted small">Showing {rows.length} of {total}.</p>}
      {adding && (
        <Modal title="Log intel" onClose={() => setAdding(false)}>
          <AddSignal orgId={orgId} onDone={async () => { setAdding(false); await load(); }} />
        </Modal>
      )}
    </section>
  );
}

function AddSignal({ orgId, onDone }: { orgId?: string; onDone: () => void }) {
  const app = useApp();
  const [f, setF] = useState({ title: '', summary: '', url: '', kind: 'note' as SignalKind, published_at: new Date().toISOString().slice(0, 10) });
  const [ids, setIds] = useState<string[]>(orgId ? [orgId] : []);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.title.trim()) return app.toast('Say what you heard');
        try {
          await api.addSignal({ ...f, org_ids: ids });
          app.toast('Logged');
          onDone();
        } catch (err) {
          app.toast((err as Error).message);
        }
      }}
    >
      <Field label="What happened"><input id="s-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Head of cell validation said they are re-testing suppliers in Q2" required /></Field>
      <div className="grid2">
        <Field label="Type">
          <select id="s-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as SignalKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        </Field>
        <Field label="Date"><input id="s-date" type="date" value={f.published_at} onChange={(e) => setF({ ...f, published_at: e.target.value })} /></Field>
      </div>
      <Field label="Detail"><textarea id="s-summary" rows={3} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
      <Field label="Link (optional)"><input id="s-url" type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>
      {!orgId && <Field label="About"><LinkPicker initial={ids} onSave={setIds} /></Field>}
      <div className="row end"><button type="submit">Log intel</button></div>
    </form>
  );
}

export function Signals({ tab }: { tab: 'feed' | 'leads' }) {
  const app = useApp();
  const [kind, setKind] = useState('');
  const [scope, setScope] = useState<'' | '1' | '0'>('1');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  return (
    <div className="view">
      <header className="vhead">
        <h1>Signals</h1>
        <p>Why now: industry news, UK funding awards and battery hiring, matched to the organisations you track. Funding recipients you don’t track yet become leads.</p>
      </header>
      <div className="tabs">
        <a className={tab === 'feed' ? 'on' : ''} href="#signals">Feed</a>
        <a className={tab === 'leads' ? 'on' : ''} href="#leads">New leads from funding</a>
        <a href="#digest">Weekly digest</a>
      </div>
      {tab === 'feed' ? (
        <>
          <div className="filters">
            <input type="search" placeholder="Search signals" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search signals" />
            <label className="sel"><span className="sr">Type</span>
              <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
                <option value="">All types</option>
                {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label className="sel"><span className="sr">Scope</span>
              <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} aria-label="Scope">
                <option value="1">Tracked organisations</option>
                <option value="0">Market (not linked)</option>
                <option value="">Everything</option>
              </select>
            </label>
            <label className="sel"><span className="sr">Status</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                <option value="">Open</option>
                <option value="useful">Marked useful</option>
                <option value="dismissed">Dismissed</option>
              </select>
            </label>
          </div>
          <SignalList title="Latest" query={{ kind: kind || undefined, matched: scope || undefined, q: q || undefined, status: status || undefined, limit: 150 }} />
        </>
      ) : (
        <Leads key={app.mode} />
      )}
    </div>
  );
}

function Leads() {
  const app = useApp();
  const [rows, setRows] = useState<Suggestion[] | null>(null);
  const [adding, setAdding] = useState<Suggestion | null>(null);
  const load = useCallback(() => api.suggestions().then(setRows).catch(() => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  if (app.mode !== 'remote') return <Empty>Leads come from the UKRI funding feed, which needs the backend.</Empty>;
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <section className="panel">
      <h3>Funded for battery work, not tracked yet</h3>
      <p className="muted">Companies awarded UK funding for battery projects in the last two years. Funding usually means they will soon need cell data and models.</p>
      {rows.length ? (
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Company</th><th>Best-fit project</th><th>Awards</th><th>Total</th><th>Latest</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td><b>{r.name}</b></td>
                  <td>{r.top_title} <Score value={r.best} /></td>
                  <td>{r.awards}</td>
                  <td>{r.total ? fmtMoney(r.total, 'GBP') : '—'}</td>
                  <td>{fmtDate(r.latest)}</td>
                  <td><button className="secondary" onClick={() => setAdding(r)}>Add as organisation</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No untracked funding recipients right now.</p>
      )}
      {adding && (
        <Modal title={`Add ${adding.name}`} onClose={() => setAdding(null)} wide>
          <OrgForm
            initial={{ ...blankOrg('account', adding.name.replace(/\s+(Ltd|Limited|PLC|plc)\.?$/, '')), aliases: [adding.name], region: 'UK', summary: `UK-funded battery work: ${adding.top_title}.` }}
            onDone={async (saved) => { setAdding(null); if (saved) { await load(); location.hash = `org-${saved.id}`; } }}
          />
        </Modal>
      )}
    </section>
  );
}
