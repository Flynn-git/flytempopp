import { useEffect, useState } from 'react';
import { AppProvider, useApp, useRoute } from './state';
import { REGIONS, type Region } from './data/types';
import { api, type FeedStatus } from './lib/api';
import { fmtDate } from './lib/format';
import { FEEDS } from '../shared/feeds';
import { Field, Modal } from './components/ui';
import { Overview, Competitive } from './views/Overview';
import { Clients, Makers, OrgPage } from './views/Orgs';
import { NoticePage, Opportunities, ProgrammePage } from './views/Opportunities';
import { Contacts, Outreach, Pipeline } from './views/Work';
import { PRODUCT, COMPANY } from './config';

const NAV = [
  ['overview', 'Overview'],
  ['cells', 'Cell makers'],
  ['clients', 'Clients'],
  ['opportunities', 'Opportunities'],
  ['pipeline', 'Pipeline'],
  ['contacts', 'Contacts'],
  ['outreach', 'Outreach'],
  ['competitive', 'Competitive'],
] as const;

function section(route: string) {
  if (route.startsWith('org-')) return 'org';
  if (route.startsWith('opp-') || route.startsWith('notice-') || route === 'programmes' || route === 'portals') return 'opportunities';
  if (route.startsWith('outreach')) return 'outreach';
  return route;
}

function Page({ route }: { route: string }) {
  if (route.startsWith('org-')) return <OrgPage id={route.slice(4)} />;
  if (route.startsWith('opp-')) return <ProgrammePage id={route.slice(4)} />;
  if (route.startsWith('notice-')) return <NoticePage hash={route.slice(7)} />;
  if (route.startsWith('outreach-')) return <Outreach initial={route.slice(9)} />;
  switch (route) {
    case 'cells': return <Makers />;
    case 'clients': return <Clients />;
    case 'opportunities': return <Opportunities tab="live" />;
    case 'programmes': return <Opportunities tab="programmes" />;
    case 'portals': return <Opportunities tab="portals" />;
    case 'pipeline': return <Pipeline />;
    case 'contacts': return <Contacts />;
    case 'outreach': return <Outreach />;
    case 'competitive': return <Competitive />;
    default: return <Overview />;
  }
}

function Settings({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [token, setToken] = useState(api.token ?? '');
  const [feeds, setFeeds] = useState<FeedStatus | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => { if (app.mode === 'remote') void api.feeds().then(setFeeds).catch(() => undefined); }, [app.mode]);
  return (
    <Modal title="Settings" onClose={onClose}>
      <p>
        Connection:{' '}
        <b>{app.mode === 'remote' ? 'Shared database (live)' : app.mode === 'locked' ? 'Backend found: access token needed' : 'Not connected: data stays in this browser'}</b>
        {app.mode === 'remote' && (
          <>
            {' '}
            <a href="/logout" onClick={() => api.setToken(null)}>Sign out</a>
          </>
        )}
      </p>
      <form
        className="row gap wrap"
        onSubmit={async (e) => {
          e.preventDefault();
          api.setToken(token.trim() || null);
          await app.reconnect();
        }}
      >
        <Field label="Team access token" hint="Set on the Worker as the APP_TOKEN secret. Stored in this browser only.">
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <button type="submit">Connect</button>
      </form>
      <Field label="Your name" hint="Used in email signatures and the activity log.">
        <input id="s-sender" value={app.sender} onChange={(e) => app.setSender(e.target.value)} />
      </Field>
      {app.mode === 'remote' && (
        <>
          <h3>Procurement feeds</h3>
          <table>
            <thead><tr><th>Feed</th><th>Last run</th><th>Fetched / kept</th><th>Stored</th></tr></thead>
            <tbody>
              {(Object.keys(FEEDS) as (keyof typeof FEEDS)[]).map((f) => {
                const r = feeds?.runs.find((x) => x.feed === f);
                const n = feeds?.counts.find((x) => x.feed === f)?.n ?? 0;
                return (
                  <tr key={f}>
                    <td>{FEEDS[f].name}</td>
                    <td>{f === 'sam' && !feeds?.samConfigured ? 'Needs SAM_API_KEY' : r ? (r.error ? <span className="warn">Error: {r.error}</span> : fmtDate(r.started_at)) : 'Never'}</td>
                    <td>{r ? `${r.fetched} / ${r.kept}` : '—'}</td>
                    <td>{n}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small">Feeds refresh automatically every 6 hours.</p>
          <button
            disabled={running}
            onClick={async () => {
              setRunning(true);
              try {
                await api.runFeeds();
                setFeeds(await api.feeds());
                app.toast('Feeds refreshed');
              } catch (e) {
                app.toast((e as Error).message);
              }
              setRunning(false);
            }}
          >
            {running ? 'Running…' : 'Refresh feeds now'}
          </button>
        </>
      )}
    </Modal>
  );
}

function Shell() {
  const app = useApp();
  const [route] = useRoute();
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState(false);
  const cur = section(route);
  useEffect(() => setMenu(false), [route]);
  return (
    <>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#overview" aria-label={`${PRODUCT} home`}>market<span>:</span>plaice</a>
          <button className="ghost menu" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu(!menu)}>Menu</button>
          <nav id="nav" className={menu ? 'open' : ''}>
            {NAV.map(([k, l]) => <a key={k} href={`#${k}`} className={cur === k ? 'on' : ''} aria-current={cur === k ? 'page' : undefined}>{l}</a>)}
          </nav>
          <div className="tools">
            <label className="sel"><span className="sr">Region</span>
              <select value={app.region} onChange={(e) => app.setRegion(e.target.value as Region | 'Global')} aria-label="Region">
                <option value="Global">Global</option>
                {REGIONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <button className={`status ${app.mode}`} onClick={() => setSettings(true)} title="Connection and settings">
              <i />{app.mode === 'remote' ? 'Live' : app.mode === 'locked' ? 'Sign in' : 'Local'}
            </button>
          </div>
        </div>
      </header>
      {app.mode === 'locked' && !settings && (
        <div className="banner">The shared database needs the team access token. <button className="linklike" onClick={() => setSettings(true)}>Enter token</button></div>
      )}
      <main className="wrap">{app.loading ? <p className="muted">Connecting…</p> : <Page route={route} />}</main>
      <footer className="wrap foot">
        <span>{PRODUCT} · battery market intelligence for {COMPANY}</span>
        <span>Live notices: UK Find a Tender, Contracts Finder, EU TED, US SAM.gov. Company data is a curated seed from public reporting: verify before acting.</span>
      </footer>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {app.toastMsg && <div className="toast" role="status">{app.toastMsg}</div>}
    </>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
