import { useState } from 'react';
import { ATS_LIST, CLIENT_SECTORS, ORG_STATUSES, PRIORITIES, REGIONS, type Ats, type JobBoard, type MakerTier, type Plant, type PlantStatus, type Region, type Sector } from '../data/types';
import type { OrgRecord } from '../lib/api';
import { useApp } from '../state';
import { Field } from './ui';

const TIERS: MakerTier[] = ['Tier-1 incumbent', 'Challenger', 'Next-gen chemistry', 'Defence & high-power'];
const PLANT_STATUSES: PlantStatus[] = ['Operating', 'Ramping', 'Construction', 'Planned', 'Paused'];
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

type Draft = Omit<OrgRecord, 'id' | 'source'> & { id?: string };

export function blankOrg(kind: OrgRecord['kind'], name = ''): Draft {
  return {
    kind, name, aliases: [], region: 'UK', hq: '', website: '', sector: kind === 'maker' ? 'Cell manufacturing' : 'Automotive',
    priority: null, owner: '', status: 'Target', summary: '', angle: '', notes: '',
    data: kind === 'maker' ? { tier: 'Challenger', chemistries: [], formats: [], plants: [], highlights: [], jobs: null } : { heat: 2, highlights: [], jobs: null },
  };
}

/** Create or edit an organisation. Curated fields and sales fields live in one form. */
export function OrgForm({ initial, onDone }: { initial: Draft; onDone: (saved?: OrgRecord) => void }) {
  const app = useApp();
  const [f, setF] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const d = f.data as Record<string, unknown>;
  const isMaker = f.kind === 'maker';
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF({ ...f, [k]: v });
  const setData = (k: string, v: unknown) => setF({ ...f, data: { ...f.data, [k]: v } });
  const plants = (d.plants as Plant[] | undefined) ?? [];
  const jobs = (d.jobs as JobBoard | null) ?? null;
  const [aliases, setAliases] = useState(f.aliases.join(', '));
  const [chem, setChem] = useState(((d.chemistries as string[]) ?? []).join(', '));
  const [formats, setFormats] = useState(((d.formats as string[]) ?? []).join(', '));
  const [highlights, setHighlights] = useState(((d.highlights as string[]) ?? []).join('\n'));

  const setPlant = (i: number, p: Partial<Plant>) => setData('plants', plants.map((x, j) => (j === i ? { ...x, ...p } : x)));

  return (
    <form
      className="orgform"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.name.trim()) return app.toast('Name is required');
        setBusy(true);
        try {
          const data = {
            ...f.data,
            highlights: lines(highlights),
            ...(isMaker ? { chemistries: list(chem), formats: list(formats), plants: plants.filter((p) => p.site.trim()) } : {}),
          };
          const saved = await app.saveOrg({ ...f, aliases: list(aliases), data });
          app.toast(f.id ? 'Organisation saved' : `${saved.name} added`);
          onDone(saved);
        } catch (err) {
          app.toast((err as Error).message);
        }
        setBusy(false);
      }}
    >
      <fieldset className="grid2">
        <legend>Organisation</legend>
        <Field label="Name"><input id="o-name" value={f.name} onChange={(e) => set('name', e.target.value)} required /></Field>
        {!f.id && (
          <Field label="Type">
            <select id="o-kind" value={f.kind} onChange={(e) => setF({ ...blankOrg(e.target.value as OrgRecord['kind'], f.name), ...{ owner: f.owner, region: f.region } })}>
              <option value="account">Prospective client</option>
              <option value="maker">Cell manufacturer</option>
            </select>
          </Field>
        )}
        <Field label="Other names" hint="Comma-separated. Used to match news, funding and hiring to this organisation.">
          <input id="o-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="e.g. LGES, LG Energy" />
        </Field>
        <Field label="Headquarters"><input id="o-hq" value={f.hq} onChange={(e) => set('hq', e.target.value)} placeholder="City, country" /></Field>
        <Field label="Region">
          <select id="o-region" value={f.region} onChange={(e) => set('region', e.target.value as Region)}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select>
        </Field>
        <Field label="Website"><input id="o-web" type="url" value={f.website} onChange={(e) => set('website', e.target.value)} placeholder="https://" /></Field>
        {isMaker ? (
          <Field label="Maker tier">
            <select id="o-tier" value={(d.tier as string) ?? 'Challenger'} onChange={(e) => setData('tier', e.target.value)}>{TIERS.map((t) => <option key={t}>{t}</option>)}</select>
          </Field>
        ) : (
          <>
            <Field label="Sector">
              <select id="o-sector" value={f.sector} onChange={(e) => set('sector', e.target.value as Sector)}>{CLIENT_SECTORS.map((s) => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Buying heat" hint="How close they are to choosing cells.">
              <select id="o-heat" value={String(d.heat ?? 2)} onChange={(e) => setData('heat', Number(e.target.value))}>
                <option value="3">Buying now: new platform or cell selection</option>
                <option value="2">Active battery need</option>
                <option value="1">Watch</option>
              </select>
            </Field>
          </>
        )}
      </fieldset>

      <fieldset className="grid2">
        <legend>Sales</legend>
        <Field label="Priority">
          <select id="o-priority" value={f.priority ?? ''} onChange={(e) => set('priority', (e.target.value || null) as Draft['priority'])}>
            <option value="">Not set</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}{p === 'A' ? ': focus now' : p === 'B' ? ': this year' : ': later'}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select id="o-status" value={f.status} onChange={(e) => set('status', e.target.value as Draft['status'])}>{ORG_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        </Field>
        <Field label="Account owner"><input id="o-owner" value={f.owner} onChange={(e) => set('owner', e.target.value)} placeholder={app.sender || 'Who owns this account'} /></Field>
        <Field label="Job board" hint="Public Greenhouse, Lever or Ashby board: its battery roles become hiring signals.">
          <span className="row gap">
            <select aria-label="Job board system" value={jobs?.ats ?? ''} onChange={(e) => setData('jobs', e.target.value ? { ats: e.target.value as Ats, board: jobs?.board ?? '' } : null)}>
              <option value="">None</option>
              {ATS_LIST.map((a) => <option key={a} value={a}>{a[0].toUpperCase() + a.slice(1)}</option>)}
            </select>
            <input aria-label="Job board name" value={jobs?.board ?? ''} disabled={!jobs} onChange={(e) => setData('jobs', { ats: jobs!.ats, board: e.target.value.trim() })} placeholder="board name from the URL" />
          </span>
        </Field>
      </fieldset>

      <fieldset>
        <legend>{isMaker ? 'Integration window' : 'Battery need'}</legend>
        <Field label={isMaker ? 'What is new: the early integration window' : 'Battery need'}>
          <textarea id="o-summary" rows={3} value={f.summary} onChange={(e) => set('summary', e.target.value)} />
        </Field>
        {isMaker && (
          <>
            <Field label="Angle for About:Energy"><textarea id="o-angle" rows={3} value={f.angle} onChange={(e) => set('angle', e.target.value)} /></Field>
            <div className="grid2">
              <Field label="Chemistries" hint="Comma-separated"><input id="o-chem" value={chem} onChange={(e) => setChem(e.target.value)} /></Field>
              <Field label="Formats" hint="Comma-separated"><input id="o-formats" value={formats} onChange={(e) => setFormats(e.target.value)} /></Field>
            </div>
          </>
        )}
        <Field label="Highlights" hint="One per line: what the team should know (shown on the page and used in outreach).">
          <textarea id="o-highlights" rows={3} value={highlights} onChange={(e) => setHighlights(e.target.value)} />
        </Field>
        <Field label="Internal notes"><textarea id="o-notes" rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      </fieldset>

      {isMaker && (
        <fieldset>
          <legend>Sites</legend>
          {plants.map((p, i) => (
            <div key={i} className="plantrow">
              <input aria-label="Site" value={p.site} onChange={(e) => setPlant(i, { site: e.target.value })} placeholder="Site" />
              <input aria-label="Country" value={p.country} onChange={(e) => setPlant(i, { country: e.target.value })} placeholder="Country" />
              <select aria-label="Region" value={p.region} onChange={(e) => setPlant(i, { region: e.target.value as Region })}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select>
              <select aria-label="Status" value={p.status} onChange={(e) => setPlant(i, { status: e.target.value as PlantStatus })}>{PLANT_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
              <input aria-label="Start of production (year)" inputMode="numeric" value={p.sop ?? ''} onChange={(e) => setPlant(i, { sop: Number(e.target.value) || undefined })} placeholder="SOP year" />
              <input aria-label="Capacity (GWh)" inputMode="decimal" value={p.gwh ?? ''} onChange={(e) => setPlant(i, { gwh: Number(e.target.value) || undefined })} placeholder="GWh" />
              <input aria-label="Note" value={p.note ?? ''} onChange={(e) => setPlant(i, { note: e.target.value || undefined })} placeholder="Note" />
              <button type="button" className="ghost danger" onClick={() => setData('plants', plants.filter((_, j) => j !== i))} aria-label={`Remove ${p.site || 'site'}`}>Remove</button>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setData('plants', [...plants, { site: '', country: '', region: f.region, status: 'Planned' } as Plant])}>Add site</button>
        </fieldset>
      )}

      <div className="row end">
        <button type="button" className="secondary" onClick={() => onDone()}>Cancel</button>
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : f.id ? 'Save organisation' : 'Add organisation'}</button>
      </div>
    </form>
  );
}
