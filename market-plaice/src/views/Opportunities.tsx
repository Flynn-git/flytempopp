import { useCallback, useEffect, useState } from 'react';
import { programmes } from '../data/programmes';
import { portals } from '../data/competitors';
import { CLIENT_SECTORS, REGIONS, type Opportunity } from '../data/types';
import { api, type LiveNotice } from '../lib/api';
import { daysUntil, fmtDate, fmtMoney } from '../lib/format';
import { useApp } from '../state';
import { Tracker } from '../components/Tracker';
import { CopyButton, Empty, Ext, Field, Modal, Pill, Score, Select } from '../components/ui';
import { orgName } from './Orgs';

// Notice ids contain ':'; hashes use '--' so links stay plain.
export const noticeHash = (id: string) => id.replace(':', '--');
export const noticeId = (hash: string) => hash.replace('--', ':');

const FEED_LABEL: Record<string, string> = { fts: 'Find a Tender', cf: 'Contracts Finder', ted: 'TED', sam: 'SAM.gov', manual: 'Added by team' };
const TRACKS = [['', 'Both tracks'], ['cells', 'Cell manufacturers'], ['clients', 'Clients']] as const;

function Deadline({ d }: { d: string | null }) {
  if (!d) return <span className="muted">—</span>;
  const n = daysUntil(d);
  return (
    <span className={n < 0 ? 'muted' : n <= 14 ? 'warn' : ''}>
      {fmtDate(d)}
      {n >= 0 && <small> ({n}d)</small>}
    </span>
  );
}

export function Opportunities({ tab }: { tab: 'live' | 'programmes' | 'portals' }) {
  return (
    <div className="view">
      <header className="vhead">
        <h1>Opportunities</h1>
        <p>Live tenders from UK, EU and US procurement feeds, scored for battery relevance, plus funding programmes and industry projects the feeds miss.</p>
      </header>
      <nav className="tabs big" aria-label="Opportunity sources">
        <a className={tab === 'live' ? 'on' : ''} href="#opportunities">Live tenders</a>
        <a className={tab === 'programmes' ? 'on' : ''} href="#programmes">Programmes and projects</a>
        <a className={tab === 'portals' ? 'on' : ''} href="#portals">Other portals</a>
      </nav>
      {tab === 'live' && <Live />}
      {tab === 'programmes' && <Programmes />}
      {tab === 'portals' && <Portals />}
    </div>
  );
}

function Live() {
  const app = useApp();
  const [track, setTrack] = useState('');
  const [sector, setSector] = useState<(typeof CLIENT_SECTORS)[number] | ''>('');
  const [q, setQ] = useState('');
  const [min, setMin] = useState(40);
  const [open, setOpen] = useState(true);
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('score');
  const [res, setRes] = useState<{ total: number; notices: LiveNotice[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const region = app.region === 'Global' ? '' : app.region;

  const load = useCallback(async () => {
    try {
      setRes(await api.notices({ track, region, sector, q, min, open, status, sort }));
    } catch (e) {
      app.toast((e as Error).message);
    }
  }, [track, region, sector, q, min, open, status, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = window.setTimeout(load, 250);
    return () => window.clearTimeout(t);
  }, [load, app.mode]);

  const act = async (n: LiveNotice, s: LiveNotice['status']) => {
    await api.setNoticeStatus(n.id, s);
    app.toast(s === 'dismissed' ? 'Dismissed' : s === 'shortlisted' ? 'Shortlisted' : 'Restored');
    void load();
  };

  return (
    <>
      {app.mode !== 'remote' && (
        <p className="notice">
          {app.mode === 'locked' ? 'Enter the team access token in Settings to load live tenders.' : 'The backend is not connected, so live feed notices are unavailable here. Notices you add are kept in this browser.'}
        </p>
      )}
      <div className="filters">
        <input type="search" placeholder="Search title, buyer, description" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notices" />
        <label className="sel"><span className="sr">Track</span>
          <select value={track} onChange={(e) => setTrack(e.target.value)} aria-label="Track">{TRACKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <Select label="Sector" value={sector} onChange={setSector} options={CLIENT_SECTORS} all="All sectors" />
        <label className="sel"><span className="sr">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">Active</option><option value="shortlisted">Shortlisted</option><option value="dismissed">Dismissed</option>
          </select>
        </label>
        <label className="sel"><span className="sr">Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            <option value="score">Best match</option><option value="deadline">Closing soonest</option><option value="new">Newest</option>
          </select>
        </label>
        <label className="inline"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Open only</label>
        <label className="inline">Min score <input type="range" min={0} max={90} step={5} value={min} onChange={(e) => setMin(Number(e.target.value))} aria-label="Minimum score" /> <b>{min}</b></label>
        <button className="secondary" onClick={() => setAdding(true)}>Add opportunity</button>
      </div>
      <p className="muted small">{res ? `${res.total} notices` : 'Loading…'}{region && ` in ${region}`}</p>
      <div className="scroll">
        <table className="stack list">
          <thead><tr><th>Score</th><th>Notice</th><th>Buyer</th><th>Sector</th><th>Closes</th><th>Value</th><th></th></tr></thead>
          <tbody>
            {res?.notices.map((n) => (
              <tr key={n.id} className={n.status === 'shortlisted' ? 'starred' : ''}>
                <td><Score value={n.score} title={n.reasons.join(' · ')} /></td>
                <td>
                  <a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a>
                  <br /><small className="muted">{FEED_LABEL[n.feed] ?? n.feed} · {n.track === 'cells' ? 'Cell track' : 'Client track'}{n.country ? ` · ${n.country}` : ''}</small>
                </td>
                <td>{n.buyer}</td>
                <td>{n.sector}</td>
                <td><Deadline d={n.deadline} /></td>
                <td>{fmtMoney(n.value, n.currency ?? 'GBP')}</td>
                <td className="actions">
                  {n.status !== 'shortlisted' && <button className="ghost" onClick={() => act(n, 'shortlisted')} title="Shortlist">★</button>}
                  {n.status !== 'dismissed' ? <button className="ghost" onClick={() => act(n, 'dismissed')} title="Dismiss">✕</button> : <button className="ghost" onClick={() => act(n, 'new')}>Restore</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {res && !res.notices.length && <Empty>No notices match. Lower the minimum score, widen the region, or add one by hand.</Empty>}
      {adding && <AddNotice onClose={() => { setAdding(false); void load(); }} />}
    </>
  );
}

function AddNotice({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [f, setF] = useState({ title: '', buyer: '', url: '', deadline: '', value: '', currency: 'GBP', region: 'UK', sector: 'Defence', track: 'clients', description: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Add an opportunity" onClose={onClose}>
      <form
        className="grid2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.addNotice({ ...f, deadline: f.deadline || null, value: f.value ? Number(f.value) : null, track: f.track as 'cells' | 'clients' });
            app.toast('Opportunity added');
            onClose();
          } catch (err) {
            app.toast((err as Error).message);
          }
        }}
      >
        <Field label="Title"><input id="n-title" required value={f.title} onChange={set('title')} /></Field>
        <Field label="Buyer / owner"><input id="n-buyer" value={f.buyer} onChange={set('buyer')} /></Field>
        <Field label="Link"><input id="n-url" type="url" value={f.url} onChange={set('url')} placeholder="https://" /></Field>
        <Field label="Deadline"><input id="n-deadline" type="date" value={f.deadline} onChange={set('deadline')} /></Field>
        <Field label="Value"><input id="n-value" inputMode="decimal" value={f.value} onChange={set('value')} /></Field>
        <Field label="Currency"><input id="n-cur" value={f.currency} onChange={set('currency')} /></Field>
        <Field label="Region"><select id="n-region" value={f.region} onChange={set('region')}>{['Global', ...REGIONS].map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Sector"><select id="n-sector" value={f.sector} onChange={set('sector')}>{[...CLIENT_SECTORS, 'Cell manufacturing'].map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Track"><select id="n-track" value={f.track} onChange={set('track')}><option value="clients">Clients</option><option value="cells">Cell manufacturers</option></select></Field>
        <Field label="Description"><textarea id="n-desc" rows={3} value={f.description} onChange={set('description')} /></Field>
        <div className="row end span2"><button type="submit">Add</button></div>
      </form>
    </Modal>
  );
}

function Programmes() {
  const { region } = useApp();
  const [track, setTrack] = useState('');
  const rows = programmes.filter((p) => (region === 'Global' || p.region === region) && (!track || p.track === track));
  return (
    <>
      <div className="filters">
        <label className="sel"><span className="sr">Track</span>
          <select value={track} onChange={(e) => setTrack(e.target.value)} aria-label="Track">{TRACKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <span className="muted">{rows.length} programmes · windows are described, not dated: check the source</span>
      </div>
      <div className="cards">
        {rows.map((p) => <ProgrammeCard key={p.id} p={p} />)}
      </div>
    </>
  );
}

function ProgrammeCard({ p }: { p: Opportunity }) {
  const { pipeline } = useApp();
  const tracked = pipeline.find((x) => x.kind === 'notice' && x.ref_id === p.id);
  return (
    <a className="card" href={`#opp-${p.id}`}>
      <div className="row between"><h3>{p.title}</h3><Pill tone={p.status === 'Open' ? 'good' : p.status === 'Monitor' ? 'dim' : 'accent'}>{p.status}</Pill></div>
      <div className="row wrap gap"><Pill>{p.type}</Pill><Pill tone="dim">{p.region}</Pill><Pill tone="dim">{p.sector}</Pill>{tracked && <Pill tone="accent">{tracked.stage}</Pill>}</div>
      <p>{p.summary}</p>
      <small className="muted">{p.window}</small>
    </a>
  );
}

function Portals() {
  const { region } = useApp();
  const rows = portals.filter((p) => region === 'Global' || p.region === region);
  return (
    <div className="scroll">
      <table className="stack">
        <thead><tr><th>Portal</th><th>Region</th><th>Suggested search</th><th>In feeds</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.name}>
              <td><Ext href={p.url}>{p.name}</Ext></td>
              <td>{p.region}</td>
              <td>{p.query ? <><code>{p.query}</code> <CopyButton text={p.query} /></> : <span className="muted">Browse</span>}</td>
              <td>{p.covered ? 'Yes, ingested automatically' : 'Check by hand'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ detail pages

export function ProgrammePage({ id }: { id: string }) {
  const p = programmes.find((x) => x.id === id);
  if (!p) return <div className="view"><Empty>Programme not found. <a href="#programmes">Back</a></Empty></div>;
  return (
    <div className="view org">
      <a className="back" href="#programmes">← Programmes and projects</a>
      <header className="orghead">
        <div>
          <h1>{p.title}</h1>
          <div className="row wrap gap"><Pill>{p.type}</Pill><Pill tone="dim">{p.owner}</Pill><Pill tone="dim">{p.region}</Pill><Pill tone="accent">{p.status}</Pill></div>
        </div>
      </header>
      <div className="split">
        <div className="col">
          <section className="panel">
            <h3>Summary</h3><p>{p.summary}</p>
            <h4>Window</h4><p>{p.window}{p.value ? ` · ${p.value}` : ''}</p>
            <h4>Fit for About:Energy</h4><p>{p.fit}</p>
            <h4>Next step</h4><p>{p.next}</p>
            <p><Ext href={p.source.url}>{p.source.label}</Ext></p>
          </section>
          {p.related?.length ? (
            <section className="panel">
              <h3>Related organisations</h3>
              <ul className="links">{p.related.map((r) => <li key={r}><a href={`#org-${r}`}>{orgName(r)}</a></li>)}</ul>
            </section>
          ) : null}
        </div>
        <div className="col">
          <Tracker kind="notice" refId={p.id} title={p.title} track={p.track} seed={{ why_now: `${p.window}. ${p.summary}`, solution: p.fit }} />
          <section className="panel"><h3>Outreach</h3><a className="button" href={`#outreach-${p.id}`}>Draft outreach</a></section>
        </div>
      </div>
    </div>
  );
}

export function NoticePage({ hash }: { hash: string }) {
  const { mode } = useApp();
  const id = noticeId(hash);
  const [n, setN] = useState<LiveNotice | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    api.notice(id).then((x) => !off && setN(x));
    return () => { off = true; };
  }, [id, mode]);
  if (n === undefined) return <div className="view"><p className="muted">Loading…</p></div>;
  if (!n) return <div className="view"><Empty>Notice not found{mode !== 'remote' ? ' (backend not connected)' : ''}. <a href="#opportunities">Back</a></Empty></div>;
  return (
    <div className="view org">
      <a className="back" href="#opportunities">← Live tenders</a>
      <header className="orghead">
        <div>
          <h1>{n.title}</h1>
          <div className="row wrap gap"><Pill>{FEED_LABEL[n.feed] ?? n.feed}</Pill><Pill tone="dim">{n.buyer}</Pill><Pill tone="dim">{n.country || n.region}</Pill><Pill tone="dim">{n.sector}</Pill></div>
        </div>
        <div className="bigscore"><Score value={n.score} /><small>{n.reasons.join(' · ')}</small></div>
      </header>
      <div className="split">
        <div className="col">
          <section className="panel">
            <div className="facts">
              <div><small>Closes</small><b><Deadline d={n.deadline} /></b></div>
              <div><small>Published</small><b>{fmtDate(n.published_at)}</b></div>
              <div><small>Value</small><b>{fmtMoney(n.value, n.currency ?? 'GBP')}</b></div>
              <div><small>Track</small><b>{n.track === 'cells' ? 'Cell manufacturers' : 'Clients'}</b></div>
            </div>
            <h3>Description</h3>
            <p className="pre">{n.description || 'No description in the feed. Open the source notice.'}</p>
            {n.cpv.length > 0 && <p className="muted small">Codes: {n.cpv.join(', ')}</p>}
            {n.url && <p><Ext href={n.url}>Open the source notice</Ext></p>}
          </section>
        </div>
        <div className="col">
          <Tracker kind="notice" refId={n.id} title={n.title} track={n.track} seed={{ why_now: n.deadline ? `Tender closes ${fmtDate(n.deadline)}.` : '', problem: n.description.slice(0, 600) }} />
          <section className="panel"><h3>Outreach</h3><a className="button" href={`#outreach-${noticeHash(n.id)}`}>Draft clarification email</a></section>
        </div>
      </div>
    </div>
  );
}
