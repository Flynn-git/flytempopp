import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type Digest, type DigestDelivery, type DigestSummary, type IntegrationStatus } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { KIND_WORD } from '../../shared/digest';
import { noticeHash } from './Opportunities';
import { useApp } from '../state';
import { ConfirmButton, Empty, Ext, Pill, Score } from '../components/ui';

type Loaded = Digest & { created_at?: string; delivery?: DigestDelivery };

const deliveryLabel = (v: string) => (v === 'sent' ? 'sent' : v.startsWith('error') ? 'failed' : v === 'skipped: not sent' ? 'not sent' : 'not set up');

/** The weekly digest: what changed, built every Monday at 07:05 UTC and kept for looking back. */
export function DigestPage({ id }: { id?: string }) {
  const app = useApp();
  const [list, setList] = useState<DigestSummary[] | null>(null);
  const [d, setD] = useState<Loaded | null>(null);
  const [err, setErr] = useState('');
  const [channels, setChannels] = useState<IntegrationStatus['digest'] | null>(null);
  const [busy, setBusy] = useState(false);
  const current = id ?? 'preview';

  const loadList = useCallback(() => api.digests().then(setList).catch(() => setList([])), []);
  useEffect(() => {
    if (app.mode !== 'remote') return;
    void loadList();
    void api.integrations().then((i) => setChannels(i?.digest ?? null)).catch(() => undefined);
  }, [app.mode, loadList]);
  useEffect(() => {
    if (app.mode !== 'remote') return;
    setD(null);
    setErr('');
    api.digest(current).then(setD).catch((e) => setErr((e as Error).message));
  }, [current, app.mode]);

  if (app.mode !== 'remote') return <div className="view"><Empty>The digest is built from the shared database: connect the backend in Settings.</Empty></div>;

  const copyEmail = async () => {
    try {
      const html = await api.digestEmail(current);
      const text = new DOMParser().parseFromString(html, 'text/html').body.innerText;
      if ('ClipboardItem' in window) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      } else await navigator.clipboard.writeText(text);
      app.toast('Copied: paste into a new email');
    } catch (e) {
      app.toast((e as Error).message);
    }
  };

  const run = async (send: boolean) => {
    setBusy(true);
    try {
      const r = await api.runDigest(send);
      await loadList();
      app.toast(send ? `Built. Chat: ${deliveryLabel(r.delivery.chat)}, email: ${deliveryLabel(r.delivery.email)}` : 'Saved');
      location.hash = `digest-${r.id}`;
    } catch (e) {
      app.toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <header className="vhead">
        <h1>Signals</h1>
        <p>
          The weekly digest, every Monday at 07:05 UTC: who is heating up, the week’s best signals, new leads, tenders and deadlines, and the team’s next steps.
          {' '}It goes to{' '}
          {channels?.chat || channels?.email
            ? [channels.chat && 'the team chat channel', channels.email && `${channels.recipients} email recipient${channels.recipients === 1 ? '' : 's'}`].filter(Boolean).join(' and ')
            : 'this page only (set up chat or email delivery under Settings → Integrations)'}
          .
        </p>
      </header>
      <div className="tabs">
        <a href="#signals">Feed</a>
        <a href="#leads">New leads from funding</a>
        <a className="on" href="#digest">Weekly digest</a>
      </div>
      <div className="digest-layout">
        <aside className="panel digest-history">
          <h3>Digests</h3>
          <ul className="links">
            <li><a href="#digest" aria-current={current === 'preview' ? 'page' : undefined}><b>This week so far</b></a><br /><small className="muted">Live preview, not saved</small></li>
            {list?.map((x) => (
              <li key={x.id}>
                <a href={`#digest-${x.id}`} aria-current={current === x.id ? 'page' : undefined}>{fmtDate(x.period_start)} to {fmtDate(x.period_end)}</a>
                <br /><small className="muted">{x.headline}</small>
              </li>
            ))}
            {list && !list.length && <li className="muted small">The first digest is built next Monday.</li>}
          </ul>
        </aside>
        <div className="digest-main">
          <div className="row wrap gap digest-actions">
            <button className="secondary" onClick={copyEmail}>Copy as email</button>
            {current !== 'preview' && <a className="button secondary" href={`api/digests/${encodeURIComponent(current)}/email`} target="_blank" rel="noopener">Open email version ↗</a>}
            <span className="grow" />
            <button className="ghost" disabled={busy} onClick={() => run(false)}>Save snapshot</button>
            {(channels?.chat || channels?.email) && <ConfirmButton label="Send now" confirm="Confirm: send to the team" onConfirm={() => run(true)} />}
          </div>
          {err ? <Empty>{err}</Empty> : !d ? <p className="muted">Building…</p> : <DigestBody d={d} />}
        </div>
      </div>
    </div>
  );
}

function Section({ title, children, n }: { title: string; children: ReactNode; n: number }) {
  if (!n) return null;
  return (
    <section className="panel">
      <h3>{title}</h3>
      <ul className="links digest-list">{children}</ul>
    </section>
  );
}

export function DigestBody({ d }: { d: Loaded }) {
  const t = d.team;
  const team = [t.orgs && `${t.orgs} organisation${t.orgs === 1 ? '' : 's'} added`, t.contacts && `${t.contacts} contact${t.contacts === 1 ? '' : 's'} added`, t.activities && `${t.activities} activit${t.activities === 1 ? 'y' : 'ies'} logged`, t.notes && `${t.notes} intel note${t.notes === 1 ? '' : 's'}`].filter(Boolean);
  return (
    <>
      <section className="panel digest-head">
        <small className="muted">{fmtDate(d.period_start)} to {fmtDate(d.period_end)}{d.created_at ? ` · built ${fmtDate(d.created_at)}` : ' · live preview'}</small>
        <h2>{d.headline}</h2>
        {d.delivery && (
          <div className="row wrap gap">
            {Object.entries(d.delivery).map(([k, v]) => <Pill key={k} tone={v === 'sent' ? 'good' : 'dim'}>{k}: {deliveryLabel(v)}</Pill>)}
          </div>
        )}
        {team.length > 0 && <p className="small muted">Team this week: {team.join(' · ')}.</p>}
        {d.feedIssues.length > 0 && <p className="small warn">Feed problems: {d.feedIssues.map((f) => `${f.feed} (${f.error})`).join('; ')}</p>}
      </section>

      <div className="grid2">
        <Section title="Why now: heating up" n={d.rising.length}>
          {d.rising.map((o) => (
            <li key={o.id} className="row between">
              <span>
                <a href={`#org-${o.id}`}>{o.name}</a>
                <br /><small className="muted">{o.signals} new signal{o.signals === 1 ? '' : 's'}{o.momentum > o.prev ? ` · up from ${o.prev}` : ''} · {o.owner || 'no owner yet'}</small>
              </span>
              <Score value={o.momentum} />
            </li>
          ))}
        </Section>
        <Section title="Next steps due" n={d.steps.length}>
          {d.steps.map((s) => (
            <li key={s.id}>
              <a href={s.kind === 'notice' ? '#pipeline' : `#org-${s.ref}`}>{s.next_step || 'Next step'}</a> · {s.title}
              <br /><small className={s.overdue ? 'warn' : 'muted'}>{s.overdue ? 'Overdue: ' : ''}{fmtDate(s.next_date)} · {s.owner || 'unassigned'} · {s.stage}</small>
            </li>
          ))}
        </Section>
      </div>

      <Section title="Top signals" n={d.signals.length}>
        {d.signals.map((s) => (
          <li key={s.id}>
            <Pill tone={s.kind === 'funding' || s.kind === 'hiring' ? 'accent' : ''}>{KIND_WORD[s.kind]}</Pill>{' '}
            {s.url ? <Ext href={s.url}>{s.title}</Ext> : s.title}
            <br /><small className="muted">{s.orgs.map((o, i) => <span key={o.id}>{i ? ', ' : ''}<a href={`#org-${o.id}`}>{o.name}</a></span>)}{s.published_at ? ` · ${fmtDate(s.published_at)}` : ''}</small>
          </li>
        ))}
      </Section>

      <div className="grid2">
        <Section title="New tenders" n={d.tenders.length}>
          {d.tenders.map((n) => (
            <li key={n.id}>
              <a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a> <Score value={n.score} />
              <br /><small className="muted">{n.buyer} · {n.sector}{n.deadline ? ` · closes ${fmtDate(n.deadline)}` : ''}</small>
            </li>
          ))}
        </Section>
        <Section title="Closing in the next 14 days" n={d.deadlines.length}>
          {d.deadlines.map((n) => (
            <li key={n.id}>
              <a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a>{n.status === 'shortlisted' && <> <Pill tone="accent">Shortlisted</Pill></>}
              <br /><small className="warn">{fmtDate(n.deadline)}</small> <small className="muted">· {n.buyer}</small>
            </li>
          ))}
        </Section>
      </div>

      <div className="grid2">
        <Section title="New leads from UK funding" n={d.leads.length}>
          {d.leads.map((l) => (
            <li key={l.name}>
              <b>{l.name}</b>: {l.title}
              <br /><small className="muted">{l.awards} award{l.awards === 1 ? '' : 's'}{l.total ? ` · ${fmtMoney(l.total, 'GBP')}` : ''} · <a href="#leads">review</a></small>
            </li>
          ))}
        </Section>
        <Section title="Pipeline moves" n={d.moves.length}>
          {d.moves.map((m, i) => (
            <li key={`${m.id}-${i}`}>{m.title}: {m.from} → <b>{m.to}</b><br /><small className="muted">{fmtDate(m.at)}</small></li>
          ))}
        </Section>
      </div>
    </>
  );
}
