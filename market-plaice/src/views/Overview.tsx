import { useEffect, useMemo, useState } from 'react';
import { isLive } from '../lib/orgs';
import { SignalList } from './Signals';
import { competitors } from '../data/competitors';
import { api, STAGES, type FeedStatus, type LiveNotice } from '../lib/api';
import { caseMetrics } from '../lib/business';
import { daysUntil, fmtDate, fmtMoney } from '../lib/format';
import { accountScore, makerScore } from '../lib/score';
import { useApp } from '../state';
import { Pill, Score } from '../components/ui';
import { noticeHash } from './Opportunities';
import { itemHref } from './Work';

export function Overview() {
  const app = useApp();
  const [live, setLive] = useState<LiveNotice[]>([]);
  const [closing, setClosing] = useState<LiveNotice[]>([]);
  const [feeds, setFeeds] = useState<FeedStatus | null>(null);
  const region = app.region === 'Global' ? '' : app.region;
  const year = new Date().getFullYear();
  const manufacturers = useMemo(() => app.makers.filter(isLive), [app.makers]);
  const accounts = useMemo(() => app.accounts.filter(isLive), [app.accounts]);

  useEffect(() => {
    let off = false;
    if (app.mode !== 'remote') return;
    api.notices({ region, min: 50, open: true, limit: 6 }).then((r) => !off && setLive(r.notices.slice(0, 6))).catch(() => undefined);
    api.notices({ region, min: 40, open: true, sort: 'deadline' }).then((r) => !off && setClosing(r.notices.filter((n) => n.deadline).slice(0, 6))).catch(() => undefined);
    api.feeds().then((f) => !off && setFeeds(f)).catch(() => undefined);
    return () => { off = true; };
  }, [app.mode, region]);

  // Integration windows: pre-production sites by start-of-production year.
  const windows = useMemo(() => {
    const rows: { maker: string; id: string; site: string; sop: number; status: string }[] = [];
    for (const m of manufacturers)
      for (const p of m.plants)
        if ((p.status === 'Construction' || p.status === 'Planned') && p.sop && p.sop >= year - 1 && (!region || p.region === region))
          rows.push({ maker: m.name, id: m.id, site: p.site, sop: p.sop, status: p.status });
    return rows.sort((a, b) => a.sop - b.sop);
  }, [manufacturers, region, year]);
  // Why now: organisations with the most recent signal activity.
  const hot = [...manufacturers, ...accounts]
    .filter((o) => (o.meta?.momentum ?? 0) > 0 && (!region || o.region === region))
    .sort((a, b) => (b.meta!.momentum ?? 0) - (a.meta!.momentum ?? 0))
    .slice(0, 8);
  const span = [year - 1, year, year + 1, year + 2];

  const topMakers = manufacturers.filter((m) => !region || m.plants.some((p) => p.region === region)).map((m) => ({ m, s: makerScore(m).score })).sort((a, b) => b.s - a.s).slice(0, 5);
  const topClients = accounts.filter((a) => !region || a.region === region).map((a) => ({ a, s: accountScore(a).score })).sort((x, y) => y.s - x.s).slice(0, 5);

  const active = app.pipeline.filter((p) => p.stage !== 'Parked' && p.stage !== 'Won');
  const weighted = app.cases.reduce((t, c) => t + (caseMetrics(c).expected ?? 0), 0);
  const due = app.pipeline.filter((p) => p.next_date && daysUntil(p.next_date) <= 7 && p.stage !== 'Parked').sort((a, b) => (a.next_date! < b.next_date! ? -1 : 1));

  return (
    <div className="view">
      <section className="hero">
        <div>
          <h1>{windows.length} new cell sites open to early integration{region ? ` in ${region}` : ''}, and {accounts.filter((a) => a.heat === 3 && (!region || a.region === region)).length} clients choosing cells now</h1>
          <p>market:plaice tracks who is building cells, who needs them, and the tenders and programmes in between: worldwide, for About:Energy.</p>
        </div>
        <div className="kpis">
          <a href="#opportunities"><b>{app.mode === 'remote' ? (feeds?.counts.reduce((t, c) => t + c.n, 0) ?? '…') : '—'}</b><small>Live notices kept</small></a>
          <a href="#pipeline"><b>{active.length}</b><small>Active in pipeline</small></a>
          <a href="#pipeline"><b>{fmtMoney(weighted)}</b><small>Weighted pipeline</small></a>
          <a href="#pipeline"><b className={due.length ? 'warn' : ''}>{due.length}</b><small>Next steps due in 7 days</small></a>
        </div>
      </section>

      <div className="grid2">
        <section className="panel">
          <h3>Why now: most signal activity</h3>
          {hot.length ? (
            <ol className="rank">
              {hot.map((o) => (
                <li key={o.id}>
                  <span><a href={`#org-${o.id}`}>{o.name}</a><br /><small className="muted">{o.meta!.signals_90d} signal{o.meta!.signals_90d === 1 ? '' : 's'} in 90 days · latest {fmtDate(o.meta!.last_signal_at)}</small></span>
                  <Score value={o.meta!.momentum ?? 0} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">{app.mode === 'remote' ? 'No recent signals yet: news, funding and hiring are checked every 6 hours.' : 'Signals need the backend.'}</p>
          )}
          <a href="#signals">All signals →</a> · <a href="#leads">New leads →</a> · <a href="#digest">Weekly digest →</a>
        </section>
        <SignalList title="Latest signals on tracked organisations" query={{ matched: '1', days: 30, sort: 'score', limit: 6 }} compact />
      </div>

      <section className="panel">
        <h2>Integration windows: pre-production sites by start of production</h2>
        <div className="gantt">
          <div className="gh"><span />{span.map((y) => <span key={y}>{y}</span>)}<span>Later</span></div>
          {windows.slice(0, 16).map((w) => {
            const idx = Math.min(span.length, Math.max(0, span.indexOf(w.sop) === -1 ? (w.sop > span[span.length - 1] ? span.length : 0) : span.indexOf(w.sop)));
            return (
              <a key={w.maker + w.site} className="gr" href={`#org-${w.id}`}>
                <span><b>{w.maker}</b> <small className="muted">{w.site}</small></span>
                {[...span, 'later'].map((_, i) => (
                  <span key={i} className={i < idx ? 'bar pre' : i === idx ? 'bar sop' : ''}>{i === idx ? w.sop : ''}</span>
                ))}
              </a>
            );
          })}
          {!windows.length && <p className="muted">No pre-production sites in this region.</p>}
        </div>
        <p className="muted small">Shaded: build period before start of production (SOP), when cell specs and customer validation are still open. Seed data; verify dates.</p>
      </section>

      <div className="grid3">
        <section className="panel">
          <h3>Top cell makers to approach</h3>
          <ol className="rank">{topMakers.map(({ m, s }) => <li key={m.id}><a href={`#org-${m.id}`}>{m.name}</a><Score value={s} /></li>)}</ol>
          <a href="#cells">All cell makers →</a>
        </section>
        <section className="panel">
          <h3>Top prospective clients</h3>
          <ol className="rank">{topClients.map(({ a, s }) => <li key={a.id}><a href={`#org-${a.id}`}>{a.name}</a><Score value={s} /></li>)}</ol>
          <a href="#clients">All clients →</a>
        </section>
        <section className="panel">
          <h3>Next steps due</h3>
          <ul className="links">
            {due.slice(0, 6).map((p) => <li key={p.id}><a href={itemHref(p)}>{p.title}</a><br /><small className={daysUntil(p.next_date!) < 0 ? 'warn' : 'muted'}>{p.next_step || 'Next step'} · {fmtDate(p.next_date)}</small></li>)}
            {!due.length && <li className="muted">Nothing due this week.</li>}
          </ul>
        </section>
      </div>

      <div className="grid2">
        <section className="panel">
          <h3>Best-matching live tenders</h3>
          {app.mode !== 'remote' ? <p className="muted">Connect the backend (Settings) to see live tenders.</p> : (
            <ul className="links">
              {live.map((n) => <li key={n.id}><a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a> <Score value={n.score} /><br /><small className="muted">{n.buyer} · {n.sector}</small></li>)}
              {!live.length && <li className="muted">No strong matches open right now.</li>}
            </ul>
          )}
        </section>
        <section className="panel">
          <h3>Closing soonest</h3>
          {app.mode !== 'remote' ? <p className="muted">Connect the backend to see deadlines.</p> : (
            <ul className="links">
              {closing.map((n) => <li key={n.id}><a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a><br /><small className={daysUntil(n.deadline!) <= 14 ? 'warn' : 'muted'}>{fmtDate(n.deadline)} · {n.buyer}</small></li>)}
              {!closing.length && <li className="muted">No open deadlines.</li>}
            </ul>
          )}
        </section>
      </div>

      <section className="panel">
        <h3>Pipeline by stage</h3>
        <div className="bars">
          {STAGES.map((s) => {
            const n = app.pipeline.filter((p) => p.stage === s).length;
            const max = Math.max(1, ...STAGES.map((x) => app.pipeline.filter((p) => p.stage === x).length));
            return <div key={s} className="barrow"><span>{s}</span><i style={{ width: `${(n / max) * 100}%` }} /><b>{n}</b></div>;
          })}
        </div>
      </section>
    </div>
  );
}

export function Competitive() {
  const cats = [...new Set(competitors.map((c) => c.category))];
  const battlecard = competitors.filter((c) => c.overlap >= 2).map((c) => `${c.name}\n- They win: ${c.theyWin}\n- We win: ${c.weWin}`).join('\n\n');
  return (
    <div className="view">
      <header className="vhead">
        <h1>Competitive landscape</h1>
        <p>Who else serves battery engineering teams, where they win, and where a validated cell data platform wins. Starting positions for the team to sharpen.</p>
      </header>
      <section className="panel">
        <h3>Overlap with About:Energy</h3>
        <div className="bars">
          {[...competitors].sort((a, b) => b.overlap - a.overlap).map((c) => (
            <div key={c.id} className="barrow"><span>{c.name}</span><i style={{ width: `${(c.overlap / 3) * 100}%` }} /><b>{['', 'Adjacent', 'Partial', 'Head-to-head'][c.overlap]}</b></div>
          ))}
        </div>
      </section>
      {cats.map((cat) => (
        <section key={cat} className="panel">
          <h3>{cat}</h3>
          <div className="cards">
            {competitors.filter((c) => c.category === cat).map((c) => (
              <article key={c.id} className="card static">
                <div className="row between"><h3><a href={c.url} target="_blank" rel="noopener noreferrer">{c.name} ↗</a></h3><Pill tone={c.overlap === 3 ? 'accent' : 'dim'}>{['', 'Adjacent', 'Partial', 'Head-to-head'][c.overlap]}</Pill></div>
                <small className="muted">{c.hq}</small>
                <p>{c.offer}</p>
                <p><b>They win:</b> {c.theyWin}</p>
                <p><b>We win:</b> {c.weWin}</p>
              </article>
            ))}
          </div>
        </section>
      ))}
      <section className="panel">
        <h3>Battlecard (partial and head-to-head)</h3>
        <pre>{battlecard}</pre>
      </section>
    </div>
  );
}
