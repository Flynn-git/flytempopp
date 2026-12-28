import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type Activity, type BusinessCase, type Contact, type Kind, type Mode, type OrgRecord, type PipelineItem, type TrackId } from './lib/api';
import type { Account, Manufacturer, Region } from './data/types';
import { recordToAccount, recordToMaker, seedRecords } from '../shared/orgs';
import { setOrgRegistry } from './lib/orgs';

interface Data {
  contacts: Contact[];
  pipeline: PipelineItem[];
  activities: Activity[];
  cases: BusinessCase[];
  orgs: OrgRecord[];
}

const derive = (orgs: OrgRecord[]) => {
  const makers = orgs.filter((o) => o.kind === 'maker').map(recordToMaker);
  const accounts = orgs.filter((o) => o.kind === 'account').map(recordToAccount);
  setOrgRegistry(makers, accounts);
  return { makers, accounts };
};

interface Ctx extends Data {
  /** All cell makers and client accounts, archived ones included (lists filter them out). */
  makers: Manufacturer[];
  accounts: Account[];
  /** Saves an organisation (create when there is no id) and refreshes the lists. */
  saveOrg: (o: Partial<OrgRecord>) => Promise<OrgRecord>;
  reloadOrgs: () => Promise<void>;
  mode: Mode;
  loading: boolean;
  region: Region | 'Global';
  setRegion: (r: Region | 'Global') => void;
  reload: () => Promise<void>;
  reconnect: () => Promise<void>;
  /** Finds or creates the pipeline item for a target. */
  track: (kind: Kind, refId: string, title: string, track: TrackId) => Promise<PipelineItem>;
  toast: (msg: string) => void;
  toastMsg: string | null;
  sender: string;
  setSender: (s: string) => void;
}

const C = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(C);
  if (!c) throw new Error('useApp outside provider');
  return c;
};

const pref = (k: string, d: string) => {
  try { return localStorage.getItem(k) ?? d; } catch { return d; }
};
const setPref = (k: string, v: string) => {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>('local');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Data>(() => ({ contacts: [], pipeline: [], activities: [], cases: [], orgs: seedRecords() }));
  const [region, setRegionState] = useState<Region | 'Global'>(pref('mp.region', 'Global') as Region | 'Global');
  const [sender, setSenderState] = useState(pref('mp.sender', ''));
  const [toastMsg, setToast] = useState<string | null>(null);

  const toast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? null : t)), 2600);
  }, []);

  const reload = useCallback(async () => {
    if (api.mode === 'locked') return;
    try {
      const [contacts, pipeline, activities, cases, orgs] = await Promise.all([
        api.list<Contact>('contacts'), api.list<PipelineItem>('pipeline'), api.list<Activity>('activities'), api.list<BusinessCase>('business_cases'), api.orgs(),
      ]);
      setData({ contacts, pipeline, activities, cases, orgs });
    } catch (e) {
      toast(`Could not load data: ${(e as Error).message}`);
    }
  }, [toast]);

  const reconnect = useCallback(async () => {
    setLoading(true);
    setMode(await api.connect());
    await reload();
    setLoading(false);
  }, [reload]);

  useEffect(() => {
    void reconnect();
  }, [reconnect]);

  const track = useCallback(
    async (kind: Kind, refId: string, title: string, tr: TrackId) => {
      const existing = data.pipeline.find((p) => p.kind === kind && p.ref_id === refId);
      if (existing) return existing;
      const item = await api.create<PipelineItem>('pipeline', { kind, ref_id: refId, title, track: tr, stage: 'Identified' });
      setData((d) => ({ ...d, pipeline: [item, ...d.pipeline.filter((p) => p.id !== item.id)] }));
      return item;
    },
    [data.pipeline],
  );

  const reloadOrgs = useCallback(async () => {
    const orgs = await api.orgs();
    setData((d) => ({ ...d, orgs }));
  }, []);

  const saveOrg = useCallback(
    async (o: Partial<OrgRecord>) => {
      const saved = o.id ? await api.updateOrg(o.id, o) : await api.createOrg(o);
      await reloadOrgs();
      return saved;
    },
    [reloadOrgs],
  );

  const derived = useMemo(() => derive(data.orgs), [data.orgs]);
  useEffect(() => { api.author = sender; }, [sender]);

  const value = useMemo<Ctx>(
    () => ({
      ...data, ...derived, saveOrg, reloadOrgs, mode, loading, region, reload, reconnect, track, toast, toastMsg, sender,
      setRegion: (r) => { setRegionState(r); setPref('mp.region', r); },
      setSender: (s) => { setSenderState(s); setPref('mp.sender', s); },
    }),
    [data, derived, saveOrg, reloadOrgs, mode, loading, region, reload, reconnect, track, toast, toastMsg, sender],
  );
  return <C.Provider value={value}>{children}</C.Provider>;
}

// ---- hash routing (#name only, so links survive any host)

export function useRoute(): [string, (r: string) => void] {
  const read = () => decodeURIComponent(location.hash.replace(/^#/, '')) || 'overview';
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => { setR(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return [r, (to: string) => { location.hash = to; }];
}
