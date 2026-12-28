import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { programmes } from '../data/programmes';
import { clientPersonas, makerPersonas } from '../data/competitors';
import { CLIENT_SECTORS, PRIORITIES, type MakerTier, type OrgMeta, type Priority } from '../data/types';
import { accountScore, makerScore } from '../lib/score';
import { api, type Contact, type ExternalRef, type LiveNotice, type OrgRecord } from '../lib/api';
import { fmtDate, linkedInSearch } from '../lib/format';
import { findOrg, isLive, orgName } from '../lib/orgs';
import { makerToRecord, accountToRecord } from '../../shared/orgs';
import { useApp } from '../state';
import { Tracker } from '../components/Tracker';
import { OrgForm, blankOrg } from '../components/OrgForm';
import { noticeHash } from './Opportunities';
import { SignalList } from './Signals';
import { ConfirmButton, Empty, Ext, Field, Modal, Pill, Score, Select } from '../components/ui';

export { findOrg, orgName };
export type { Org } from '../lib/orgs';

const TIERS: MakerTier[] = ['Tier-1 incumbent', 'Challenger', 'Next-gen chemistry', 'Defence & high-power'];

function StageTag({ refId }: { refId: string }) {
  const { pipeline } = useApp();
  const p = pipeline.find((x) => x.ref_id === refId && x.kind !== 'notice');
  return p ? <Pill tone="accent">{p.stage}</Pill> : null;
}

/** Priority, owner and recent signal activity: the sales layer on top of the curated profile. */
function SalesTags({ meta }: { meta?: OrgMeta }) {
  if (!meta) return null;
  return (
    <>
      {meta.priority && <Pill tone={meta.priority === 'A' ? 'accent' : ''}>Priority {meta.priority}</Pill>}
      {meta.status !== 'Target' && <Pill tone="dim">{meta.status}</Pill>}
      {meta.owner && <Pill tone="dim">{meta.owner}</Pill>}
      {(meta.momentum ?? 0) > 0 && <Pill tone="hot">Why now {meta.momentum}</Pill>}
    </>
  );
}

type Sort = 'fit' | 'momentum' | 'priority' | 'name';
const SORTS: Sort[] = ['fit', 'momentum', 'priority', 'name'];
const SORT_LABEL: Record<Sort, string> = { fit: 'Best fit', momentum: 'Why now', priority: 'Priority', name: 'Name' };
const prioRank = (p?: Priority | null) => (p ? PRIORITIES.indexOf(p) : 9);

function useListControls() {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('fit');
  const [prio, setPrio] = useState<Priority | ''>('');
  const [mine, setMine] = useState(false);
  const [adding, setAdding] = useState(false);
  return { q, setQ, sort, setSort, prio, setPrio, mine, setMine, adding, setAdding };
}

function sortRows<T extends { s: { score: number }; o: { name: string; meta?: OrgMeta } }>(rows: T[], sort: Sort): T[] {
  return [...rows].sort((a, b) =>
    sort === 'momentum' ? (b.o.meta?.momentum ?? 0) - (a.o.meta?.momentum ?? 0) || b.s.score - a.s.score
    : sort === 'priority' ? prioRank(a.o.meta?.priority) - prioRank(b.o.meta?.priority) || b.s.score - a.s.score
    : sort === 'name' ? a.o.name.localeCompare(b.o.name)
    : b.s.score - a.s.score,
  );
}

function ListFilters({ c, extra, count, noun }: { c: ReturnType<typeof useListControls>; extra: ReactNode; count: number; noun: string }) {
  const app = useApp();
  return (
    <div className="filters">
      <input type="search" placeholder="Search" value={c.q} onChange={(e) => c.setQ(e.target.value)} aria-label={`Search ${noun}`} />
      {extra}
      <Select label="Priority" value={c.prio} onChange={c.setPrio} options={PRIORITIES} all="Any priority" />
      <label className="sel"><span className="sr">Sort</span>
        <select value={c.sort} onChange={(e) => c.setSort(e.target.value as Sort)} aria-label="Sort">
          {SORTS.map((k) => <option key={k} value={k}>Sort: {SORT_LABEL[k]}</option>)}
        </select>
      </label>
      {app.sender && <label className="check"><input type="checkbox" checked={c.mine} onChange={(e) => c.setMine(e.target.checked)} /> Mine</label>}
      <span className="muted">{count} {noun}</span>
      <span className="grow" />
      <button onClick={() => c.setAdding(true)}>Add organisation</button>
    </div>
  );
}

const ownerMatch = (meta: OrgMeta | undefined, mine: boolean, me: string) => !mine || (meta?.owner ?? '').toLowerCase() === me.toLowerCase();

export function Makers() {
  const { region, makers, sender } = useApp();
  const [tier, setTier] = useState<MakerTier | ''>('');
  const c = useListControls();
  const q = c.q;
  const rows = useMemo(
    () =>
      sortRows(
        makers
          .filter(isLive)
          .filter((m) => region === 'Global' || m.region === region || m.plants.some((p) => p.region === region))
          .filter((m) => !tier || m.tier === tier)
          .filter((m) => !c.prio || m.meta?.priority === c.prio)
          .filter((m) => ownerMatch(m.meta, c.mine, sender))
          .filter((m) => !q || `${m.name} ${m.chemistries.join(' ')} ${m.formats.join(' ')} ${m.hq} ${m.meta?.aliases.join(' ') ?? ''}`.toLowerCase().includes(q.toLowerCase()))
          .map((m) => ({ m, o: m, s: makerScore(m) })),
        c.sort,
      ),
    [makers, region, tier, q, c.prio, c.mine, c.sort, sender],
  );
  return (
    <div className="view">
      <header className="vhead">
        <h1>Cell manufacturers</h1>
        <p>Who is building new cells, where and when: ranked by how open the window is to integrate before designs and customer validation lock.</p>
      </header>
      <ListFilters c={c} count={rows.length} noun="makers" extra={<Select label="Tier" value={tier} onChange={setTier} options={TIERS} all="All tiers" />} />
      {c.adding && <AddOrg kind="maker" onClose={() => c.setAdding(false)} />}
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
                {m.hq && <Pill tone="dim">{m.hq}</Pill>}
                <StageTag refId={m.id} />
                <SalesTags meta={m.meta} />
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
  const { region, accounts, sender } = useApp();
  const [sector, setSector] = useState<(typeof CLIENT_SECTORS)[number] | ''>('');
  const c = useListControls();
  const q = c.q;
  const rows = useMemo(
    () =>
      sortRows(
        accounts
          .filter(isLive)
          .filter((a) => region === 'Global' || a.region === region)
          .filter((a) => !sector || a.sector === sector)
          .filter((a) => !c.prio || a.meta?.priority === c.prio)
          .filter((a) => ownerMatch(a.meta, c.mine, sender))
          .filter((a) => !q || `${a.name} ${a.need} ${a.hq} ${a.meta?.aliases.join(' ') ?? ''}`.toLowerCase().includes(q.toLowerCase()))
          .map((a) => ({ a, o: a, s: accountScore(a) })),
        c.sort,
      ),
    [accounts, region, sector, q, c.prio, c.mine, c.sort, sender],
  );
  return (
    <div className="view">
      <header className="vhead">
        <h1>Prospective clients</h1>
        <p>Organisations whose products depend on choosing and modelling cells: automotive, drones, aerospace, defence, storage and robotics.</p>
      </header>
      <ListFilters c={c} count={rows.length} noun="organisations" extra={<Select label="Sector" value={sector} onChange={setSector} options={CLIENT_SECTORS} all="All sectors" />} />
      {c.adding && <AddOrg kind="account" onClose={() => c.setAdding(false)} />}
      <div className="cards">
        {rows.map(({ a, s }) => (
          <a key={a.id} className="card" href={`#org-${a.id}`}>
            <div className="row between">
              <h3>{a.name}</h3>
              <Score value={s.score} title={s.reasons.join(' · ')} />
            </div>
            <div className="row wrap gap">
              <Pill>{a.sector}</Pill>
              {a.hq && <Pill tone="dim">{a.hq}</Pill>}
              <StageTag refId={a.id} />
              <SalesTags meta={a.meta} />
            </div>
            <p>{a.need}</p>
            {a.signals[0] && <small className="muted">Signal: {a.signals[0]}</small>}
          </a>
        ))}
      </div>
    </div>
  );
}

function AddOrg({ kind, onClose }: { kind: OrgRecord['kind']; onClose: () => void }) {
  const app = useApp();
  return (
    <Modal title={kind === 'maker' ? 'Add cell manufacturer' : 'Add prospective client'} onClose={onClose} wide>
      <OrgForm initial={{ ...blankOrg(kind), owner: app.sender }} onDone={(saved) => { onClose(); if (saved) location.hash = `org-${saved.id}`; }} />
    </Modal>
  );
}

// ------------------------------------------------------------------ organisation page

export function OrgPage({ id }: { id: string }) {
  const app = useApp();
  // Re-read on every change to the lists (edits, new signals).
  const org = useMemo(() => findOrg(id), [id, app.makers, app.accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false);
  if (!org) return <div className="view"><Empty>Organisation not found. <a href="#overview">Back to overview</a></Empty></div>;
  const meta = (org.kind === 'maker' ? org.m.meta : org.a.meta);
  const record: OrgRecord = { ...(org.kind === 'maker' ? makerToRecord(org.m) : accountToRecord(org.a)), source: meta?.source ?? 'seed' };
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
            {(isMaker ? org.m.hq : org.a.hq) && <Pill tone="dim">{isMaker ? org.m.hq : org.a.hq}</Pill>}
            <SalesTags meta={meta} />
            {url && <Ext href={url}>Website</Ext>}
            <button className="ghost" onClick={() => setEditing(true)}>Edit</button>
          </div>
          {meta?.status === 'Archived' && <p className="warn small">Archived: hidden from lists. Edit to restore.</p>}
        </div>
        <div className="bigscore">
          <Score value={score.score} />
          <small>{score.reasons.join(' · ')}</small>
          {(meta?.momentum ?? 0) > 0 && <small><b>Why now {meta!.momentum}</b>: {meta!.signals_90d} signal{meta!.signals_90d === 1 ? '' : 's'} in 90 days, latest {fmtDate(meta!.last_signal_at)}</small>}
        </div>
      </header>
      {editing && (
        <Modal title={`Edit ${name}`} onClose={() => setEditing(false)} wide>
          <OrgForm initial={record} onDone={() => setEditing(false)} />
          <div className="row between danger-zone">
            <small className="muted">{record.source === 'seed' ? 'Curated organisations are archived, not deleted.' : 'Deleting removes the organisation; its contacts and pipeline stay.'}</small>
            <ConfirmButton
              label={record.source === 'seed' ? 'Archive' : 'Delete'}
              confirm={record.source === 'seed' ? 'Confirm archive' : 'Confirm delete'}
              onConfirm={async () => {
                const r = await api.deleteOrg(id);
                await app.reloadOrgs();
                setEditing(false);
                app.toast(r.archived ? 'Archived' : 'Deleted');
                if (!r.archived) location.hash = isMaker ? 'cells' : 'clients';
              }}
            />
          </div>
        </Modal>
      )}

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
                <h4>Highlights</h4>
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

          <SignalList title="Signals: why now" query={{ org: id, limit: 30 }} orgId={id} compact />
          <LinkedOpportunities id={id} name={name} />
          <OrgContacts id={id} name={name} personas={isMaker ? makerPersonas : clientPersonas} />
        </div>
        <div className="col">
          <Tracker kind={isMaker ? 'maker' : 'account'} refId={id} title={name} track={isMaker ? 'cells' : 'clients'} seed={seed} />
          {meta?.notes && (
            <section className="panel">
              <h3>Internal notes</h3>
              <p className="pre">{meta.notes}</p>
            </section>
          )}
          <SystemLinks entity="org" entityId={id} />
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

/** Where this record lives in other systems (CRM etc.). Filled by hand now, by sync later. */
export function SystemLinks({ entity, entityId }: { entity: ExternalRef['entity']; entityId: string }) {
  const app = useApp();
  const [refs, setRefs] = useState<ExternalRef[]>([]);
  const [f, setF] = useState({ system: '', external_id: '', url: '' });
  const [open, setOpen] = useState(false);
  const load = useCallback(() => api.externalRefs(entity, entityId).then(setRefs).catch(() => setRefs([])), [entity, entityId]);
  useEffect(() => { void load(); }, [load, app.mode]);
  return (
    <section className="panel">
      <div className="row between">
        <h3>In other systems</h3>
        <button className="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close' : 'Add link'}</button>
      </div>
      {refs.length ? (
        <ul className="links">
          {refs.map((r) => (
            <li key={r.id} className="row between">
              <span><b>{r.system}</b> {r.url ? <Ext href={r.url}>{r.external_id || 'Open'}</Ext> : r.external_id}{r.synced_at && <small className="muted"> · synced {fmtDate(r.synced_at)}</small>}</span>
              <ConfirmButton label="Remove" confirm="Confirm" onConfirm={async () => { await api.remove('external_refs', r.id); await load(); }} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Not linked to a CRM yet. Add the record’s id or link, or connect a CRM through the API (see Settings → Integrations).</p>
      )}
      {open && (
        <form
          className="grid2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.system.trim()) return app.toast('Name the system, e.g. HubSpot');
            try {
              await api.create<ExternalRef>('external_refs', { entity, entity_id: entityId, ...f, system: f.system.trim().toLowerCase() });
              setF({ system: '', external_id: '', url: '' });
              setOpen(false);
              await load();
            } catch (err) {
              app.toast((err as Error).message);
            }
          }}
        >
          <Field label="System"><input id="x-system" value={f.system} onChange={(e) => setF({ ...f, system: e.target.value })} placeholder="hubspot, salesforce, pipedrive…" /></Field>
          <Field label="Record id"><input id="x-id" value={f.external_id} onChange={(e) => setF({ ...f, external_id: e.target.value })} /></Field>
          <Field label="Link"><input id="x-url" type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>
          <div className="row end"><button type="submit">Save link</button></div>
        </form>
      )}
    </section>
  );
}
