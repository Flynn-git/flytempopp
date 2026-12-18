import { useEffect, useMemo, useState } from 'react';
import { manufacturers } from '../data/manufacturers';
import { accounts } from '../data/accounts';
import { programmes } from '../data/programmes';
import { clientPersonas, makerPersonas } from '../data/competitors';
import { CLIENT_SECTORS, type Account, type Manufacturer, type MakerTier } from '../data/types';
import { accountScore, makerScore } from '../lib/score';
import { api, type Contact, type LiveNotice } from '../lib/api';
import { fmtDate, linkedInSearch } from '../lib/format';
import { useApp } from '../state';
import { Tracker } from '../components/Tracker';
import { noticeHash } from './Opportunities';
import { ConfirmButton, Empty, Ext, Field, Modal, Pill, Score, Select } from '../components/ui';

export type Org = { kind: 'maker'; m: Manufacturer } | { kind: 'account'; a: Account };

export const findOrg = (id: string): Org | null => {
  const m = manufacturers.find((x) => x.id === id);
  if (m) return { kind: 'maker', m };
  const a = accounts.find((x) => x.id === id);
  return a ? { kind: 'account', a } : null;
};
export const orgName = (id: string | null) => (id ? manufacturers.find((x) => x.id === id)?.name ?? accounts.find((x) => x.id === id)?.name ?? id : '');

const TIERS: MakerTier[] = ['Tier-1 incumbent', 'Challenger', 'Next-gen chemistry', 'Defence & high-power'];

function StageTag({ refId }: { refId: string }) {
  const { pipeline } = useApp();
  const p = pipeline.find((x) => x.ref_id === refId && x.kind !== 'notice');
  return p ? <Pill tone="accent">{p.stage}</Pill> : null;
}

export function Makers() {
  const { region } = useApp();
  const [tier, setTier] = useState<MakerTier | ''>('');
  const [q, setQ] = useState('');
  const rows = useMemo(
    () =>
      manufacturers
        .filter((m) => region === 'Global' || m.region === region || m.plants.some((p) => p.region === region))
        .filter((m) => !tier || m.tier === tier)
        .filter((m) => !q || `${m.name} ${m.chemistries.join(' ')} ${m.formats.join(' ')} ${m.hq}`.toLowerCase().includes(q.toLowerCase()))
        .map((m) => ({ m, s: makerScore(m) }))
        .sort((a, b) => b.s.score - a.s.score),
    [region, tier, q],
  );
  return (
    <div className="view">
      <header className="vhead">
        <h1>Cell manufacturers</h1>
        <p>Who is building new cells, where and when: ranked by how open the window is to integrate before designs and customer validation lock.</p>
      </header>
      <div className="filters">
        <input type="search" placeholder="Search maker, chemistry, format" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search makers" />
        <Select label="Tier" value={tier} onChange={setTier} options={TIERS} all="All tiers" />
        <span className="muted">{rows.length} makers</span>
      </div>
      <div className="cards">
        {rows.map(({ m, s }) => {
          const next = m.plants.filter((p) => p.status === 'Construction' || p.status === 'Planned').sort((a, b) => (a.sop ?? 9999) - (b.sop ?? 9999))[0];
          return (
            <a key={m.id} className="card" href={`#org-${m.id}`}>
              <div className="row between">
                <h3>{m.name}</h3>
                <Score value={s.score} title={s.reasons.join(' · ')} />
              </div>
              <div className="row wrap gap">
                <Pill>{m.tier}</Pill>
                <Pill tone="dim">{m.hq}</Pill>
                <StageTag refId={m.id} />
              </div>
              <p>{m.window}</p>
              <small className="muted">{m.chemistries.join(' · ')}</small>
              {next && <small>Next site: <b>{next.site}</b>{next.sop ? `, SOP ${next.sop}` : ''}</small>}
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function Clients() {
  const { region } = useApp();
  const [sector, setSector] = useState<(typeof CLIENT_SECTORS)[number] | ''>('');
  const [q, setQ] = useState('');
  const rows = useMemo(
    () =>
      accounts
        .filter((a) => region === 'Global' || a.region === region)
        .filter((a) => !sector || a.sector === sector)
        .filter((a) => !q || `${a.name} ${a.need} ${a.hq}`.toLowerCase().includes(q.toLowerCase()))
        .map((a) => ({ a, s: accountScore(a) }))
        .sort((x, y) => y.s.score - x.s.score),
    [region, sector, q],
  );
  return (
    <div className="view">
      <header className="vhead">
        <h1>Prospective clients</h1>
        <p>Organisations whose products depend on choosing and modelling cells: automotive, drones, aerospace, defence, storage and robotics.</p>
      </header>
      <div className="filters">
        <input type="search" placeholder="Search company or need" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" />
        <Select label="Sector" value={sector} onChange={setSector} options={CLIENT_SECTORS} all="All sectors" />
        <span className="muted">{rows.length} organisations</span>
      </div>
      <div className="cards">
        {rows.map(({ a, s }) => (
          <a key={a.id} className="card" href={`#org-${a.id}`}>
            <div className="row between">
              <h3>{a.name}</h3>
              <Score value={s.score} title={s.reasons.join(' · ')} />
            </div>
            <div className="row wrap gap">
              <Pill>{a.sector}</Pill>
              <Pill tone="dim">{a.hq}</Pill>
              <StageTag refId={a.id} />
            </div>
            <p>{a.need}</p>
            {a.signals[0] && <small className="muted">Signal: {a.signals[0]}</small>}
          </a>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ organisation page

export function OrgPage({ id }: { id: string }) {
  const org = findOrg(id);
  if (!org) return <div className="view"><Empty>Organisation not found. <a href="#overview">Back to overview</a></Empty></div>;
  const isMaker = org.kind === 'maker';
  const name = isMaker ? org.m.name : org.a.name;
  const score = isMaker ? makerScore(org.m) : accountScore(org.a);
  const signals = isMaker ? org.m.signals : org.a.signals;
  const url = isMaker ? org.m.url : org.a.url;
  const seed = isMaker
    ? { problem: `${name} is bringing new cells to market (${org.m.window}). OEM customers will need independent data and models before they design them in.`, why_now: org.m.signals.join('; '), solution: org.m.angle }
    : { problem: org.a.need, why_now: org.a.signals.join('; ') };

  return (
    <div className="view org">
      <a className="back" href={isMaker ? '#cells' : '#clients'}>← {isMaker ? 'Cell manufacturers' : 'Prospective clients'}</a>
      <header className="orghead">
        <div>
          <h1>{name}</h1>
          <div className="row wrap gap">
            <Pill>{isMaker ? org.m.tier : org.a.sector}</Pill>
            <Pill tone="dim">{isMaker ? org.m.hq : org.a.hq}</Pill>
            <Ext href={url}>Website</Ext>
          </div>
        </div>
        <div className="bigscore">
          <Score value={score.score} />
          <small>{score.reasons.join(' · ')}</small>
        </div>
      </header>

      <div className="split">
        <div className="col">
          <section className="panel">
            <h3>{isMaker ? 'Early integration window' : 'Battery need'}</h3>
            <p>{isMaker ? org.m.window : org.a.need}</p>
            {isMaker && (
              <>
                <h4>Angle for About:Energy</h4>
                <p>{org.m.angle}</p>
                <p className="muted small">Chemistries: {org.m.chemistries.join(', ')} · Formats: {org.m.formats.join(', ')}</p>
              </>
            )}
            {signals.length > 0 && (
              <>
                <h4>Signals</h4>
                <ul>{signals.map((s) => <li key={s}>{s}</li>)}</ul>
              </>
            )}
          </section>

          {isMaker && (
            <section className="panel">
              <h3>Sites</h3>
              <div className="scroll">
                <table className="stack">
                  <thead><tr><th>Site</th><th>Status</th><th>SOP</th><th>GWh</th><th>Note</th></tr></thead>
                  <tbody>
                    {org.m.plants.map((p) => (
                      <tr key={p.site}>
                        <td>{p.site}<br /><small className="muted">{p.country}</small></td>
                        <td><Pill tone={p.status === 'Construction' || p.status === 'Planned' ? 'accent' : p.status === 'Paused' ? 'dim' : ''}>{p.status}</Pill></td>
                        <td>{p.sop ?? '—'}</td>
                        <td>{p.gwh ?? '—'}</td>
                        <td>{p.note ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">Seed data from public reporting. Verify dates before quoting them.</p>
            </section>
          )}

          <LinkedOpportunities id={id} name={name} />
          <OrgContacts id={id} name={name} personas={isMaker ? makerPersonas : clientPersonas} />
        </div>
        <div className="col">
          <Tracker kind={isMaker ? 'maker' : 'account'} refId={id} title={name} track={isMaker ? 'cells' : 'clients'} seed={seed} />
          <section className="panel">
            <h3>Outreach</h3>
            <p className="muted">Draft an email using this organisation's signals and angle.</p>
            <a className="button" href={`#outreach-${id}`}>Draft outreach</a>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Curated programmes that name this org, plus live notices whose buyer or text matches its name. */
function LinkedOpportunities({ id, name }: { id: string; name: string }) {
  const { mode } = useApp();
  const curated = programmes.filter((p) => p.related?.includes(id));
  const [live, setLive] = useState<LiveNotice[]>([]);
  const term = name.replace(/\s*\(.*\)\s*/g, '').split(/[/,]/)[0].trim();
  useEffect(() => {
    let off = false;
    if (mode === 'remote' && term.length > 2) api.notices({ q: term, min: 0 }).then((r) => !off && setLive(r.notices.slice(0, 10))).catch(() => undefined);
    return () => { off = true; };
  }, [mode, term]);
  return (
    <section className="panel">
      <h3>Linked opportunities</h3>
      {!curated.length && !live.length && <p className="muted">No linked programmes or live notices yet. {mode !== 'remote' && 'Live notice matching needs the backend.'}</p>}
      <ul className="links">
        {curated.map((p) => (
          <li key={p.id}>
            <a href={`#opp-${p.id}`}>{p.title}</a> <Pill tone="dim">{p.status}</Pill>
            <br /><small className="muted">{p.window}</small>
          </li>
        ))}
        {live.map((n) => (
          <li key={n.id}>
            <a href={`#notice-${noticeHash(n.id)}`}>{n.title}</a> <Pill tone="dim">{n.feed.toUpperCase()}</Pill>
            <br /><small className="muted">{n.buyer} · closes {fmtDate(n.deadline)}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

const BLANK: Omit<Contact, 'id'> = { name: '', role: '', org: '', org_id: null, email: '', phone: '', linkedin: '', notes: '', owner: '' };

export function ContactForm({ initial, onDone }: { initial: Partial<Contact>; onDone: () => void }) {
  const app = useApp();
  const [f, setF] = useState<Omit<Contact, 'id'>>({ ...BLANK, ...initial });
  const set = (k: keyof Contact) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form
      className="grid2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.name.trim()) return app.toast('Name is required');
        try {
          if (initial.id) await api.update<Contact>('contacts', initial.id, f);
          else await api.create<Contact>('contacts', f);
          await app.reload();
          app.toast('Contact saved');
          onDone();
        } catch (err) {
          app.toast((err as Error).message);
        }
      }}
    >
      <Field label="Name"><input id="c-name" value={f.name} onChange={set('name')} required /></Field>
      <Field label="Role"><input id="c-role" value={f.role} onChange={set('role')} /></Field>
      <Field label="Organisation"><input id="c-org" value={f.org} onChange={set('org')} /></Field>
      <Field label="Owner"><input id="c-owner" value={f.owner} onChange={set('owner')} placeholder="Who owns the relationship" /></Field>
      <Field label="Email"><input id="c-email" type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Phone"><input id="c-phone" value={f.phone} onChange={set('phone')} /></Field>
      <Field label="LinkedIn URL"><input id="c-li" value={f.linkedin} onChange={set('linkedin')} /></Field>
      <Field label="Notes"><textarea id="c-notes" rows={2} value={f.notes} onChange={set('notes')} /></Field>
      <div className="row end span2">
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button type="submit">Save contact</button>
      </div>
    </form>
  );
}

function OrgContacts({ id, name, personas }: { id: string; name: string; personas: typeof makerPersonas }) {
  const app = useApp();
  const list = app.contacts.filter((c) => c.org_id === id);
  const [edit, setEdit] = useState<Partial<Contact> | null>(null);
  return (
    <section className="panel">
      <div className="row between">
        <h3>Contacts</h3>
        <button className="secondary" onClick={() => setEdit({ org: name, org_id: id })}>Add contact</button>
      </div>
      {list.length ? (
        <ul className="people">
          {list.map((c) => (
            <li key={c.id}>
              <div>
                <b>{c.name}</b> <span className="muted">{c.role}</span>
                <br />
                <small>{[c.email, c.phone].filter(Boolean).join(' · ')}{c.linkedin && <> · <Ext href={c.linkedin}>LinkedIn</Ext></>}</small>
              </div>
              <div className="row gap">
                <button className="ghost" onClick={() => setEdit(c)}>Edit</button>
                <ConfirmButton label="Delete" confirm="Confirm" onConfirm={async () => { await api.remove('contacts', c.id); await app.reload(); }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No contacts saved for {name} yet.</p>
      )}
      <h4>Who to target</h4>
      <ul className="personas">
        {personas.map((p) => (
          <li key={p.role}>
            <b>{p.role}</b> <span className="muted">{p.why}</span>{' '}
            <Ext href={linkedInSearch(p.keywords, name.replace(/\s*\(.*\)/, ''))}>Find on LinkedIn</Ext>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal title={edit.id ? 'Edit contact' : `Add contact at ${name}`} onClose={() => setEdit(null)}>
          <ContactForm initial={edit} onDone={() => setEdit(null)} />
        </Modal>
      )}
    </section>
  );
}
