import { useEffect, useState } from 'react';
import { AppProvider, useApp, useRoute } from './state';
import { REGIONS, type Region } from './data/types';
import { api, type FeedStatus, type IntegrationStatus } from './lib/api';
import { fmtDate } from './lib/format';
import { FEEDS } from '../shared/feeds';
import { Field, Modal } from './components/ui';
import { Overview, Competitive } from './views/Overview';
import { Clients, Makers, OrgPage } from './views/Orgs';
import { NoticePage, Opportunities, ProgrammePage } from './views/Opportunities';
import { Contacts, Outreach, Pipeline } from './views/Work';
import { Signals } from './views/Signals';
import { DigestPage } from './views/Digest';
import { PRODUCT, COMPANY } from './config';

const NAV = [
  ['overview', 'Overview'],
  ['cells', 'Cell makers'],
  ['clients', 'Clients'],
  ['signals', 'Signals'],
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
  if (route.startsWith('digest')) return 'signals';
  if (route === 'leads') return 'signals';
  return route;
}

function Page({ route }: { route: string }) {
  if (route.startsWith('org-')) return <OrgPage id={route.slice(4)} />;
  if (route.startsWith('opp-')) return <ProgrammePage id={route.slice(4)} />;
  if (route.startsWith('notice-')) return <NoticePage hash={route.slice(7)} />;
  if (route.startsWith('outreach-')) return <Outreach initial={route.slice(9)} />;
  if (route.startsWith('digest-')) return <DigestPage id={decodeURIComponent(route.slice(7))} />;
  if (route === 'digest') return <DigestPage />;
  switch (route) {
    case 'cells': return <Makers />;
    case 'clients': return <Clients />;
    case 'signals': return <Signals tab="feed" />;
    case 'leads': return <Signals tab="leads" />;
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
  const [integ, setInteg] = useState<IntegrationStatus | null>(null);
  useEffect(() => {
    if (app.mode !== 'remote') return;
    void api.feeds().then(setFeeds).catch(() => undefined);
    void api.integrations().then(setInteg).catch(() => undefined);
  }, [app.mode]);
  const feedRows: [string, string][] = [
    ...(Object.keys(FEEDS) as (keyof typeof FEEDS)[]).map((f) => [f, FEEDS[f].name] as [string, string]),
    ['news', 'Industry news (electrive, Energy-Storage.news, Battery-News)'],
    ['funding', 'UK funding awards (UKRI Gateway to Research)'],
    ['hiring', 'Battery hiring (company job boards)'],
  ];
  return (
    <Modal title="Settings" onClose={onClose} wide>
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
      <Field label="Your name" hint="Used in email signatures, the activity log and the “Mine” filters.">
        <input id="s-sender" value={app.sender} onChange={(e) => app.setSender(e.target.value)} />
      </Field>
      {app.mode === 'remote' && (
        <>
          <h3>Feeds</h3>
          <table>
            <thead><tr><th>Feed</th><th>Last run</th><th>Fetched / kept</th><th>Stored</th></tr></thead>
            <tbody>
              {feedRows.map(([f, label]) => {
                const r = feeds?.runs.find((x) => x.feed === f);
                const n = feeds?.counts.find((x) => x.feed === f)?.n ?? 0;
                return (
                  <tr key={f}>
                    <td>{label}</td>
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

          <h3>Integrations</h3>
          <p className="muted small">
            Every change (organisations, contacts, pipeline stages, business cases, matched signals) is written to an event log, so a CRM
            or automation tool can stay in sync without changes to this app.
          </p>
          <ul className="links">
            <li>
              <b>Webhook:</b>{' '}
              {integ?.webhook.configured
                ? <>sending to the configured URL{integ.webhook.signed ? ', signed' : ', unsigned (set WEBHOOK_SECRET)'} · {integ.webhook.pending} pending{integ.webhook.failed ? ` · ${integ.webhook.failed} failed` : ''}{integ.webhook.lastError ? ` · last error: ${integ.webhook.lastError}` : ''}</>
                : 'not set. Add WEBHOOK_URL (and WEBHOOK_SECRET) as Worker secrets to push changes to Zapier, Make, n8n or a CRM.'}
            </li>
            <li><b>Pull API:</b> <code>GET /api/events?after=&lt;id&gt;</code> pages through changes ({integ?.events.latestId ?? 0} so far).</li>
            <li><b>Inbound sync:</b> <code>POST /api/sync/orgs</code> with <code>{'{ system, records: [{ external_id, name, … }] }'}</code> creates or updates organisations by CRM id.</li>
            <li>
              <b>Weekly digest:</b>{' '}
              {integ?.digest?.chat || integ?.digest?.email
                ? [integ.digest.chat && 'chat channel', integ.digest.email && `email to ${integ.digest.recipients}`].filter(Boolean).join(' and ')
                : 'in the app only.'}{' '}
              Add a Slack or Google Chat incoming webhook as <code>DIGEST_CHAT_WEBHOOK</code>, and/or <code>RESEND_API_KEY</code>, <code>DIGEST_EMAIL_TO</code> and <code>DIGEST_EMAIL_FROM</code> for email. <a href="#digest" onClick={onClose}>Open the digest</a>
            </li>
            <li><b>Linked records:</b> {integ?.externalRefs.length ? integ.externalRefs.map((r) => `${r.n} ${r.entity}${r.n === 1 ? '' : 's'} in ${r.system}`).join(', ') : 'none yet'}.</li>
          </ul>
          <p className="muted small">API calls from scripts use <code>Authorization: Bearer &lt;team password&gt;</code>. Details are in the README.</p>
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
        <span>Tenders: UK Find a Tender, Contracts Finder, EU TED, US SAM.gov and Grants.gov. Signals: electrive, Energy-Storage.news, Battery-News, UKRI and company job boards (each links to its source). Curated company data is from public reporting: verify before acting.</span>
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
