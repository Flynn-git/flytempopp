import { useEffect, useMemo, useState } from 'react';
import { api, STAGES, type Activity, type BusinessCase, type Contact, type Kind, type PipelineItem, type TrackId } from '../lib/api';
import { caseMetrics, caseSummary } from '../lib/business';
import { fmtDate, fmtMoney } from '../lib/format';
import { competitors } from '../data/competitors';
import { useApp } from '../state';
import { ConfirmButton, CopyButton, Field, Pill } from './ui';
import { DEFAULT_CURRENCY } from '../config';

interface Props {
  kind: Kind;
  refId: string;
  title: string;
  track: TrackId;
  /** Hints to prefill an empty business case. */
  seed?: { problem?: string; why_now?: string; solution?: string };
}

/** Opportunity tracker for one target: stage, next step, activity log and business case. */
export function Tracker({ kind, refId, title, track, seed }: Props) {
  const app = useApp();
  const item = app.pipeline.find((p) => p.kind === kind && p.ref_id === refId);

  if (!item) {
    return (
      <section className="panel tracker">
        <h3>Opportunity tracker</h3>
        <p className="muted">Not tracked yet. Start tracking to set a stage, log activity and build the business case. Everything saves to the shared database.</p>
        <button
          onClick={async () => {
            try {
              await app.track(kind, refId, title, track);
              app.toast(`Tracking ${title}`);
            } catch (e) {
              app.toast((e as Error).message);
            }
          }}
        >
          Track this opportunity
        </button>
      </section>
    );
  }
  return <TrackedPanel item={item} seed={seed} />;
}

function TrackedPanel({ item, seed }: { item: PipelineItem; seed?: Props['seed'] }) {
  const app = useApp();
  const [tab, setTab] = useState<'status' | 'case' | 'activity'>('status');
  const acts = app.activities.filter((a) => a.pipeline_id === item.id);
  const bc = app.cases.find((c) => c.pipeline_id === item.id);

  const patch = async (data: Partial<PipelineItem>) => {
    try {
      await api.update<PipelineItem>('pipeline', item.id, data);
      await app.reload();
    } catch (e) {
      app.toast((e as Error).message);
    }
  };

  return (
    <section className="panel tracker">
      <div className="row between">
        <h3>Opportunity tracker</h3>
        <Pill tone={item.stage === 'Won' ? 'good' : item.stage === 'Parked' ? 'dim' : 'accent'}>{item.stage}</Pill>
      </div>
      <div className="stages" role="group" aria-label="Pipeline stage">
        {STAGES.map((s) => (
          <button key={s} className={s === item.stage ? 'on' : ''} aria-pressed={s === item.stage} onClick={() => patch({ stage: s })}>
            {s}
          </button>
        ))}
      </div>
      <div className="tabs" role="tablist">
        {(
          [
            ['status', 'Status'],
            ['case', `Business case${bc ? ` · ${caseMetrics(bc).completeness}%` : ''}`],
            ['activity', `Activity (${acts.length})`],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'status' && <StatusForm item={item} onSave={patch} />}
      {tab === 'case' && <CaseBuilder item={item} bc={bc} seed={seed} />}
      {tab === 'activity' && <ActivityLog item={item} acts={acts} />}
      <div className="row end">
        <ConfirmButton
          label="Stop tracking"
          confirm="Click again: deletes activity and business case"
          onConfirm={async () => {
            await api.remove('pipeline', item.id);
            await app.reload();
            app.toast('Stopped tracking');
          }}
        />
      </div>
    </section>
  );
}

function StatusForm({ item, onSave }: { item: PipelineItem; onSave: (d: Partial<PipelineItem>) => Promise<void> }) {
  const [f, setF] = useState({ owner: item.owner, next_step: item.next_step, next_date: item.next_date ?? '', notes: item.notes });
  useEffect(() => setF({ owner: item.owner, next_step: item.next_step, next_date: item.next_date ?? '', notes: item.notes }), [item]);
  const dirty = f.owner !== item.owner || f.next_step !== item.next_step || (f.next_date || null) !== item.next_date || f.notes !== item.notes;
  return (
    <form
      className="grid2"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ ...f, next_date: f.next_date || null });
      }}
    >
      <Field label="Owner">
        <input id={`own-${item.id}`} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} placeholder="Who leads this" />
      </Field>
      <Field label="Next step due">
        <input id={`nd-${item.id}`} type="date" value={f.next_date} onChange={(e) => setF({ ...f, next_date: e.target.value })} />
      </Field>
      <Field label="Next step">
        <input id={`ns-${item.id}`} value={f.next_step} onChange={(e) => setF({ ...f, next_step: e.target.value })} placeholder="e.g. Intro call with cell engineering lead" />
      </Field>
      <Field label="Notes">
        <textarea id={`nt-${item.id}`} rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </Field>
      <div className="row end span2">
        <button type="submit" disabled={!dirty}>Save</button>
      </div>
    </form>
  );
}

const EMPTY_CASE: Partial<BusinessCase> = {
  status: 'Draft', problem: '', why_now: '', solution: '', benefits: '', deal_value: null, currency: DEFAULT_CURRENCY, cost_to_serve: null,
  customer_savings: null, probability: null, decision_makers: '', risks: '', competitors: '', success_criteria: '', timeline: '',
};

const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(/[, ]/g, '')));

function CaseBuilder({ item, bc, seed }: { item: PipelineItem; bc?: BusinessCase; seed?: Props['seed'] }) {
  const app = useApp();
  const start = (): Partial<BusinessCase> => bc ?? { ...EMPTY_CASE, ...seed };
  const [c, setC] = useState<Partial<BusinessCase>>(start);
  useEffect(() => setC(start()), [bc?.id, bc?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMemo(() => caseMetrics(c), [c]);
  const cur = c.currency || DEFAULT_CURRENCY;
  const set = (k: keyof BusinessCase) => (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value });
  const setN = (k: keyof BusinessCase) => (e: { target: { value: string } }) => setC({ ...c, [k]: num(e.target.value) });

  const save = async () => {
    try {
      if (bc) await api.update<BusinessCase>('business_cases', bc.id, c);
      else await api.create<BusinessCase>('business_cases', { ...c, pipeline_id: item.id });
      // Keep the pipeline value in step with the case.
      if (c.deal_value !== item.value) await api.update<PipelineItem>('pipeline', item.id, { value: c.deal_value ?? null });
      await app.reload();
      app.toast('Business case saved');
    } catch (e) {
      app.toast((e as Error).message);
    }
  };

  const area = (k: keyof BusinessCase, label: string, hint: string, rows = 3) => (
    <Field label={label} hint={hint}>
      <textarea id={`bc-${k}-${item.id}`} rows={rows} value={(c[k] as string) ?? ''} onChange={set(k)} />
    </Field>
  );

  return (
    <div className="case">
      <div className="metrics">
        <div><small>Expected value</small><b>{fmtMoney(m.expected, cur)}</b></div>
        <div><small>Margin</small><b>{m.marginPct != null ? `${m.marginPct.toFixed(0)}%` : '—'}</b></div>
        <div><small>Customer return</small><b>{m.customerRoi != null ? `${m.customerRoi.toFixed(1)}×` : '—'}</b></div>
        <div><small>Payback</small><b>{m.paybackMonths != null ? `${m.paybackMonths.toFixed(1)} mo` : '—'}</b></div>
        <div><small>Complete</small><b>{m.completeness}%</b></div>
      </div>
      <div className="grid2">
        {area('problem', 'The problem', 'Their problem in their words: what is slow, risky or expensive today?')}
        {area('why_now', 'Why now', 'Trigger: new plant, new platform, tender, deadline, supply change.')}
        {area('solution', 'What we provide', 'Scope: cells to characterise, models, platform seats, support.')}
        {area('benefits', 'Benefits', 'Quantify: months saved, test cost avoided, risk reduced.')}
        <Field label="Annual contract value">
          <input id={`bc-dv-${item.id}`} inputMode="decimal" value={c.deal_value ?? ''} onChange={setN('deal_value')} placeholder="e.g. 120000" />
        </Field>
        <div className="grid2 tight">
          <Field label="Currency">
            <select id={`bc-cur-${item.id}`} value={cur} onChange={set('currency')}>
              {['GBP', 'EUR', 'USD', 'JPY', 'KRW', 'CNY', 'INR'].map((x) => <option key={x}>{x}</option>)}
            </select>
          </Field>
          <Field label="Win probability %">
            <input id={`bc-p-${item.id}`} inputMode="numeric" value={c.probability ?? ''} onChange={setN('probability')} placeholder="0–100" />
          </Field>
        </div>
        <Field label="Cost to serve per year" hint="Testing, engineering time, samples.">
          <input id={`bc-cost-${item.id}`} inputMode="decimal" value={c.cost_to_serve ?? ''} onChange={setN('cost_to_serve')} />
        </Field>
        <Field label="Customer saving or gain per year" hint="Avoided test campaigns, faster SOP, fewer redesigns.">
          <input id={`bc-sav-${item.id}`} inputMode="decimal" value={c.customer_savings ?? ''} onChange={setN('customer_savings')} />
        </Field>
        {area('decision_makers', 'Decision-makers', 'Economic buyer, technical champion, procurement, blockers.')}
        <Field label="Competition" hint="Who else they might use, including doing it in-house.">
          <input id={`bc-comp-${item.id}`} list={`comp-${item.id}`} value={c.competitors ?? ''} onChange={set('competitors')} placeholder="e.g. In-house lab, Ionworks, test lab" />
          <datalist id={`comp-${item.id}`}>{competitors.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        </Field>
        {area('risks', 'Risks', 'What could stop this, and the mitigation.')}
        {area('success_criteria', 'Success criteria', 'What the customer must see in a pilot to buy.')}
        {area('timeline', 'Timeline', 'Key dates: pilot, decision, contract, budget cycle.', 2)}
        <Field label="Status">
          <select id={`bc-st-${item.id}`} value={c.status ?? 'Draft'} onChange={set('status')}>
            {['Draft', 'Ready', 'Shared', 'Agreed'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
      </div>
      <div className="row end">
        <CopyButton text={caseSummary(item.title, c)} label="Copy summary" />
        <button onClick={save}>{bc ? 'Save case' : 'Create business case'}</button>
      </div>
    </div>
  );
}

const TYPES: Activity['type'][] = ['email', 'call', 'meeting', 'linkedin', 'note'];

function ActivityLog({ item, acts }: { item: PipelineItem; acts: Activity[] }) {
  const app = useApp();
  const orgContacts: Contact[] = app.contacts.filter((c) => c.org_id === item.ref_id);
  const [f, setF] = useState({ type: 'note' as Activity['type'], subject: '', body: '', contact_id: '' });
  return (
    <div>
      <form
        className="grid2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!f.subject.trim() && !f.body.trim()) return;
          try {
            await api.create<Activity>('activities', { ...f, contact_id: f.contact_id || null, pipeline_id: item.id, author: app.sender });
            setF({ type: f.type, subject: '', body: '', contact_id: f.contact_id });
            await app.reload();
          } catch (err) {
            app.toast((err as Error).message);
          }
        }}
      >
        <div className="grid2 tight">
          <Field label="Type">
            <select id={`at-${item.id}`} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Activity['type'] })}>
              {TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="With">
            <select id={`ac-${item.id}`} value={f.contact_id} onChange={(e) => setF({ ...f, contact_id: e.target.value })}>
              <option value="">—</option>
              {orgContacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Subject">
          <input id={`as-${item.id}`} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        </Field>
        <Field label="Details">
          <textarea id={`ab-${item.id}`} rows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
        <div className="row end span2"><button type="submit">Log activity</button></div>
      </form>
      <ol className="timeline">
        {acts.map((a) => (
          <li key={a.id}>
            <div className="row between">
              <b>{a.type}: {a.subject || '(no subject)'}</b>
              <small className="muted">{fmtDate(a.at)}{a.author ? ` · ${a.author}` : ''}</small>
            </div>
            {a.contact_id && <small className="muted">With {app.contacts.find((c) => c.id === a.contact_id)?.name ?? 'contact'}</small>}
            {a.body && <p>{a.body}</p>}
          </li>
        ))}
        {!acts.length && <li className="muted">No activity yet.</li>}
      </ol>
    </div>
  );
}
