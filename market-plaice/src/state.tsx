import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type Activity, type BusinessCase, type Contact, type Kind, type Mode, type PipelineItem, type TrackId } from './lib/api';
import type { Region } from './data/types';

interface Data {
  contacts: Contact[];
  pipeline: PipelineItem[];
  activities: Activity[];
  cases: BusinessCase[];
}

interface Ctx extends Data {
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
  const [data, setData] = useState<Data>({ contacts: [], pipeline: [], activities: [], cases: [] });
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
      const [contacts, pipeline, activities, cases] = await Promise.all([
        api.list<Contact>('contacts'), api.list<PipelineItem>('pipeline'), api.list<Activity>('activities'), api.list<BusinessCase>('business_cases'),
      ]);
      setData({ contacts, pipeline, activities, cases });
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

  const value = useMemo<Ctx>(
    () => ({
      ...data, mode, loading, region, reload, reconnect, track, toast, toastMsg, sender,
      setRegion: (r) => { setRegionState(r); setPref('mp.region', r); },
      setSender: (s) => { setSenderState(s); setPref('mp.sender', s); },
    }),
    [data, mode, loading, region, reload, reconnect, track, toast, toastMsg, sender],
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
