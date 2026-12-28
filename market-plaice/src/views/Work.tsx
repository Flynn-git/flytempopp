import { useEffect, useMemo, useState } from 'react';
import { allAccounts, allMakers, isLive } from '../lib/orgs';
import { programmes } from '../data/programmes';
import { api, STAGES, type Activity, type Contact, type LiveNotice, type PipelineItem } from '../lib/api';
import { caseMetrics } from '../lib/business';
import { copyText, downloadText, fmtDate, fmtMoney } from '../lib/format';
import { followUps, templates, type Target } from '../lib/outreach';
import { useApp } from '../state';
import { ConfirmButton, CopyButton, Empty, Ext, Field, Modal } from '../components/ui';
import { ContactForm, orgName } from './Orgs';
import { noticeHash, noticeId } from './Opportunities';

export const itemHref = (p: PipelineItem) => (p.kind === 'notice' ? (programmes.some((x) => x.id === p.ref_id) ? `#opp-${p.ref_id}` : `#notice-${noticeHash(p.ref_id)}`) : `#org-${p.ref_id}`);

// ------------------------------------------------------------------ pipeline

export function Pipeline() {
  const app = useApp();
  const [track, setTrack] = useState('');
  const items = app.pipeline.filter((p) => !track || p.track === track);
  const caseFor = (id: string) => app.cases.find((c) => c.pipeline_id === id);
  const totals = useMemo(() => {
    let value = 0, expected = 0;
    for (const p of items) {
      if (p.stage === 'Parked') continue;
      const c = caseFor(p.id);
      value += c?.deal_value ?? p.value ?? 0;
      expected += (c && caseMetrics(c).expected) || 0;
    }
    return { value, expected };
  }, [items, app.cases]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (p: PipelineItem, dir: 1 | -1) => {
    const i = STAGES.indexOf(p.stage) + dir;
    if (i < 0 || i >= STAGES.length) return;
    await api.update<PipelineItem>('pipeline', p.id, { stage: STAGES[i] });
    await app.reload();
  };

  return (
    <div className="view">
      <header className="vhead">
        <h1>Pipeline</h1>
        <p>Every tracked organisation, tender and programme, by stage. Open a card to update its tracker and business case.</p>
      </header>
      <div className="filters">
        <label className="sel"><span className="sr">Track</span>
          <select value={track} onChange={(e) => setTrack(e.target.value)} aria-label="Track">
            <option value="">Both tracks</option><option value="cells">Cell manufacturers</option><option value="clients">Clients</option>
          </select>
        </label>
        <span className="muted">{items.length} tracked · pipeline {fmtMoney(totals.value)} · weighted {fmtMoney(totals.expected)}</span>
      </div>
      {!items.length && <Empty>Nothing tracked yet. Open a <a href="#cells">cell maker</a>, <a href="#clients">client</a> or <a href="#opportunities">opportunity</a> and choose “Track this opportunity”.</Empty>}
      <div className="board">
        {STAGES.map((s) => {
          const col = items.filter((p) => p.stage === s);
          return (
            <section key={s} className="lane" aria-label={s}>
              <h3>{s} <small>{col.length}</small></h3>
              {col.map((p) => {
                const c = caseFor(p.id);
                const overdue = p.next_date && p.next_date < new Date().toISOString().slice(0, 10);
                return (
                  <article key={p.id} className="tile">
                    <a href={itemHref(p)}><b>{p.title}</b></a>
                    <small className="muted">{p.kind === 'maker' ? 'Cell maker' : p.kind === 'account' ? 'Client' : 'Opportunity'}{p.owner ? ` · ${p.owner}` : ''}</small>
                    {p.next_step && <small className={overdue ? 'warn' : ''}>Next: {p.next_step}{p.next_date ? ` (${fmtDate(p.next_date)})` : ''}</small>}
                    {c && <small>Case {c.status} · {fmtMoney(c.deal_value, c.currency)} · {c.probability ?? '—'}%</small>}
                    <div className="row between">
                      <button className="ghost" aria-label="Move back a stage" onClick={() => move(p, -1)} disabled={s === STAGES[0]}>←</button>
                      <button className="ghost" aria-label="Move forward a stage" onClick={() => move(p, 1)} disabled={s === STAGES[STAGES.length - 1]}>→</button>
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ contacts

export function Contacts() {
  const app = useApp();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Partial<Contact> | null>(null);
  const [importing, setImporting] = useState(false);
  const rows = app.contacts.filter((c) => !q || `${c.name} ${c.role} ${c.org} ${c.email}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="view">
      <header className="vhead">
        <h1>Contacts</h1>
        <p>People the team is targeting across both tracks. Link each to an organisation so they show on its page and in the activity log.</p>
      </header>
      <div className="filters">
        <input type="search" placeholder="Search name, role, organisation" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search contacts" />
        <button onClick={() => setEdit({})}>Add contact</button>
        <button className="secondary" onClick={() => setImporting(true)}>Import CSV</button>
        <button className="secondary" onClick={async () => downloadText('contacts.csv', await api.contactsCsv())}>Export CSV</button>
        <button className="secondary" onClick={async () => app.toast((await copyText(await api.contactsCsv())) ? 'CSV copied' : 'Copy failed')}>Copy CSV</button>
      </div>
      {!rows.length ? (
        <Empty>No contacts yet. Add people from an organisation page (it suggests which roles to target), or import a CSV.</Empty>
      ) : (
        <div className="scroll">
          <table className="stack list">
            <thead><tr><th>Name</th><th>Role</th><th>Organisation</th><th>Email / phone</th><th>Owner</th><th></th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b>{c.linkedin && <><br /><Ext href={c.linkedin}>LinkedIn</Ext></>}</td>
                  <td>{c.role}</td>
                  <td>{c.org_id ? <a href={`#org-${c.org_id}`}>{c.org || orgName(c.org_id)}</a> : c.org}</td>
                  <td>{c.email}{c.phone && <><br />{c.phone}</>}</td>
                  <td>{c.owner}</td>
                  <td className="actions">
                    <button className="ghost" onClick={() => setEdit(c)}>Edit</button>
                    <ConfirmButton label="Delete" confirm="Confirm" onConfirm={async () => { await api.remove('contacts', c.id); await app.reload(); }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && (
        <Modal title={edit.id ? 'Edit contact' : 'Add contact'} onClose={() => setEdit(null)}>
          <OrgPicker value={edit.org_id ?? ''} onChange={(id) => setEdit({ ...edit, org_id: id || null, org: id ? orgName(id) : edit.org })} />
          <ContactForm key={edit.org_id ?? 'none'} initial={edit} onDone={() => setEdit(null)} />
        </Modal>
      )}
      {importing && <ImportCsv onClose={() => setImporting(false)} />}
    </div>
  );
}

function OrgPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <Field label="Link to organisation">
      <select id="c-orgid" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not linked</option>
        <optgroup label="Cell manufacturers">{allMakers().filter(isLive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>
        <optgroup label="Clients">{allAccounts().filter(isLive).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
      </select>
    </Field>
  );
}

/** Minimal CSV parser: quoted fields, commas, newlines. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) out.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) out.push(row);
  return out;
}

function ImportCsv({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [text, setText] = useState('');
  const rows = parseCsv(text);
  const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (r: string[], ...names: string[]) => { const i = head.findIndex((h) => names.includes(h)); return i >= 0 ? (r[i] ?? '').trim() : ''; };
  const people = rows.slice(1).map((r) => {
    const org = col(r, 'org', 'organisation', 'organization', 'company');
    const match = [...allMakers(), ...allAccounts()].find((o) => o.name.toLowerCase().startsWith(org.toLowerCase()) && org.length > 2);
    return { name: col(r, 'name', 'full name') || `${col(r, 'first name')} ${col(r, 'last name')}`.trim(), role: col(r, 'role', 'title', 'job title'), org, org_id: match?.id ?? null, email: col(r, 'email'), phone: col(r, 'phone'), linkedin: col(r, 'linkedin', 'linkedin url'), notes: col(r, 'notes'), owner: col(r, 'owner') };
  }).filter((p) => p.name);
  return (
    <Modal title="Import contacts from CSV" onClose={onClose} wide>
      <p className="muted">Paste CSV with a header row. Recognised columns: name (or first name, last name), role/title, organisation/company, email, phone, linkedin, notes, owner. Organisations matching the reference list are linked automatically.</p>
      <Field label="CSV">
        <textarea id="csv-in" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <input type="file" accept=".csv,text/csv" aria-label="Choose a CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
      <p>{people.length} contacts ready{people.length ? `, ${people.filter((p) => p.org_id).length} linked to organisations` : ''}.</p>
      <div className="row end">
        <button
          disabled={!people.length}
          onClick={async () => {
            for (const p of people) await api.create<Contact>('contacts', p);
            await app.reload();
            app.toast(`Imported ${people.length} contacts`);
            onClose();
          }}
        >
          Import
        </button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ outreach

function targetFor(ref: string, notice?: LiveNotice | null): { target: Target; kind: 'maker' | 'account' | 'notice'; track: 'cells' | 'clients'; title: string } | null {
  const m = allMakers().find((x) => x.id === ref);
  if (m) return { kind: 'maker', track: 'cells', title: m.name, target: { kind: 'maker', name: m.name, context: m.angle, signal: m.signals[0] } };
  const a = allAccounts().find((x) => x.id === ref);
  if (a) return { kind: 'account', track: 'clients', title: a.name, target: { kind: 'account', name: a.name, context: a.need, signal: a.signals[0], sector: a.sector } };
  const p = programmes.find((x) => x.id === ref);
  if (p) return { kind: 'notice', track: p.track, title: p.title, target: { kind: 'programme', name: p.title, context: p.fit } };
  if (notice) return { kind: 'notice', track: notice.track, title: notice.title, target: { kind: 'notice', name: notice.title, context: notice.description.slice(0, 300), deadline: notice.deadline } };
  return null;
}

export function Outreach({ initial }: { initial?: string }) {
  const app = useApp();
  const [ref, setRef] = useState(initial ? noticeId(initial) : '');
  const [notice, setNotice] = useState<LiveNotice | null>(null);
  useEffect(() => { if (initial) setRef(noticeId(initial)); }, [initial]);
  useEffect(() => {
    setNotice(null);
    if (ref.includes(':')) void api.notice(ref).then(setNotice);
  }, [ref]);
  const t = targetFor(ref, notice);
  const options = templates.filter((x) => t && x.for.includes(t.target.kind));
  const [tplId, setTpl] = useState('');
  const tpl = options.find((x) => x.id === tplId) ?? options[0];
  const orgContacts = app.contacts.filter((c) => c.org_id === ref);
  const [contactId, setContact] = useState('');
  const contact = orgContacts.find((c) => c.id === contactId);
  const first = contact?.name.split(' ')[0] ?? '';
  const [subject, setSubject] = useState('');
  const [bodyText, setBody] = useState('');
  useEffect(() => {
    if (!t || !tpl) return;
    setSubject(tpl.subject(t.target));
    setBody(tpl.body(t.target, first, app.sender));
  }, [ref, tpl?.id, first, app.sender, notice?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const log = async () => {
    if (!t) return;
    const item = await app.track(t.kind, ref, t.title, t.track);
    await api.create<Activity>('activities', { pipeline_id: item.id, contact_id: contact?.id ?? null, type: 'email', subject, body: bodyText, author: app.sender });
    if (['Identified', 'Researching'].includes(item.stage)) await api.update<PipelineItem>('pipeline', item.id, { stage: 'Contacted', next_step: 'Follow up', next_date: new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10) });
    await app.reload();
    app.toast('Logged as sent; follow-up due in 4 days');
  };

  return (
    <div className="view">
      <header className="vhead">
        <h1>Outreach</h1>
        <p>Draft emails from each target's own signals and angle, then log what you send so the pipeline stays current.</p>
      </header>
      <div className="split">
        <div className="col">
          <section className="panel">
            <Field label="Target">
              <select id="o-target" value={ref.includes(':') ? '' : ref} onChange={(e) => { setRef(e.target.value); setContact(''); setTpl(''); }}>
                <option value="">{ref.includes(':') && notice ? notice.title.slice(0, 80) : 'Choose an organisation or programme'}</option>
                <optgroup label="Cell manufacturers">{allMakers().filter(isLive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>
                <optgroup label="Clients">{allAccounts().filter(isLive).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
                <optgroup label="Programmes">{programmes.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</optgroup>
              </select>
            </Field>
            {t && (
              <>
                <Field label="Template">
                  <select id="o-tpl" value={tpl?.id ?? ''} onChange={(e) => setTpl(e.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
                </Field>
                <Field label="To" hint={orgContacts.length ? undefined : 'No saved contacts for this target: add them on its page.'}>
                  <select id="o-contact" value={contactId} onChange={(e) => setContact(e.target.value)}>
                    <option value="">No named contact</option>
                    {orgContacts.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.role}</option>)}
                  </select>
                </Field>
                <Field label="Your name (signature)">
                  <input id="o-sender" value={app.sender} onChange={(e) => app.setSender(e.target.value)} />
                </Field>
                {t.target.signal && <p className="muted small">Using signal: {t.target.signal}</p>}
              </>
            )}
          </section>
          {t && (
            <section className="panel">
              <h3>Follow-up sequence</h3>
              {followUps(t.target, first, app.sender).map((f) => (
                <details key={f.day}>
                  <summary>Day {f.day}: {f.subject}</summary>
                  <pre>{f.body}</pre>
                  <CopyButton text={f.body} />
                </details>
              ))}
            </section>
          )}
        </div>
        <div className="col">
          {!t ? (
            <Empty>Choose a target to draft an email.</Empty>
          ) : (
            <section className="panel">
              <Field label="Subject"><input id="o-subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
              <Field label="Email"><textarea id="o-body" rows={16} value={bodyText} onChange={(e) => setBody(e.target.value)} /></Field>
              {contact?.email && <p className="small">To: {contact.email}</p>}
              <div className="row end wrap gap">
                <CopyButton text={`Subject: ${subject}\n\n${bodyText}`} label="Copy email" />
                {contact?.email && <a className="button secondary" href={`mailto:${contact.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`}>Open in mail app</a>}
                <button onClick={log}>Log as sent</button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
