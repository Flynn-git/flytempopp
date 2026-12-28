// Procurement feed adapters: fetch + normalise into Notice records.
// Parsers are pure (tested against saved responses); fetchers take a fetch function so the
// Worker and tests can share them.

export type FeedId = 'fts' | 'cf' | 'ted' | 'sam' | 'grants';

export interface Notice {
  /** Stable across re-ingests: `${feed}:${native id}`. */
  id: string;
  feed: FeedId;
  title: string;
  description: string;
  buyer: string;
  country: string;
  region: string;
  url: string;
  publishedAt: string;
  deadline: string | null;
  value: number | null;
  currency: string | null;
  cpv: string[];
  noticeType: string;
}

export const FEEDS: Record<FeedId, { name: string; region: string; home: string }> = {
  fts: { name: 'UK Find a Tender', region: 'UK', home: 'https://www.find-tender.service.gov.uk' },
  cf: { name: 'UK Contracts Finder', region: 'UK', home: 'https://www.contractsfinder.service.gov.uk' },
  ted: { name: 'EU TED', region: 'Europe', home: 'https://ted.europa.eu' },
  sam: { name: 'US SAM.gov', region: 'North America', home: 'https://sam.gov' },
  grants: { name: 'US Grants.gov (funding calls)', region: 'North America', home: 'https://www.grants.gov' },
};

type Fetch = typeof fetch;
const UA = { 'User-Agent': 'market-plaice/0.1 (procurement monitor)', Accept: 'application/json' };

const clip = (s: unknown, n = 4000) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const isoDate = (s: unknown): string | null => {
  if (typeof s !== 'string' || !s) return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

// ---------------------------------------------------------------- OCDS (UK)

interface OcdsRelease {
  ocid: string;
  id: string;
  date?: string;
  tag?: string[];
  buyer?: { name?: string };
  parties?: { roles?: string[]; address?: { countryName?: string; country?: string } }[];
  tender?: {
    title?: string;
    description?: string;
    status?: string;
    value?: { amount?: number; currency?: string };
    tenderPeriod?: { endDate?: string };
    classification?: { id?: string };
    items?: { classification?: { id?: string }; additionalClassifications?: { id?: string }[] }[];
    lots?: { value?: { amount?: number; currency?: string } }[];
  };
}

export function parseOcds(feed: 'fts' | 'cf', body: { releases?: OcdsRelease[] }): Notice[] {
  const out: Notice[] = [];
  for (const r of body.releases ?? []) {
    const t = r.tender ?? {};
    if (!t.title) continue;
    const tags = r.tag ?? [];
    // Keep opportunities (tender, planning, tenderUpdate); skip pure award/contract releases.
    if (tags.length && tags.every((x) => /award|contract|implementation|cancel/i.test(x))) continue;
    const cpv = new Set<string>();
    if (t.classification?.id) cpv.add(t.classification.id);
    for (const it of t.items ?? []) {
      if (it.classification?.id) cpv.add(it.classification.id);
      for (const a of it.additionalClassifications ?? []) if (a.id) cpv.add(a.id);
    }
    const value = t.value?.amount ?? t.lots?.find((l) => l.value?.amount)?.value?.amount ?? null;
    const currency = t.value?.currency ?? t.lots?.find((l) => l.value?.currency)?.value?.currency ?? null;
    const buyerParty = r.parties?.find((p) => p.roles?.includes('buyer'));
    const url =
      feed === 'fts'
        ? `https://www.find-tender.service.gov.uk/Notice/${encodeURIComponent(r.id)}`
        : `https://www.contractsfinder.service.gov.uk/Notice/${encodeURIComponent(r.id.split('-').slice(0, 5).join('-'))}`;
    out.push({
      id: `${feed}:${r.ocid}`,
      feed,
      title: clip(t.title, 300),
      description: clip(t.description),
      buyer: clip(r.buyer?.name, 200),
      country: buyerParty?.address?.countryName ?? 'United Kingdom',
      region: 'UK',
      url,
      publishedAt: isoDate(r.date) ?? '',
      deadline: isoDate(t.tenderPeriod?.endDate),
      value: typeof value === 'number' ? value : null,
      currency,
      cpv: [...cpv],
      noticeType: tags.join(',') || t.status || '',
    });
  }
  return out;
}

async function fetchOcdsPages(f: Fetch, first: string, maxPages: number) {
  const releases: OcdsRelease[] = [];
  let next: string | undefined = first;
  for (let page = 0; next && page < maxPages; page++) {
    let res = await f(next, { headers: UA });
    // Contracts Finder rate-limits bursts: honour Retry-After a few times before giving up.
    for (let attempt = 0; res.status === 429 && attempt < 3; attempt++) {
      const wait = Math.min(Number(res.headers.get('Retry-After')) || 2 ** attempt * 2, 20);
      await new Promise((r) => setTimeout(r, wait * 1000));
      res = await f(next, { headers: UA });
    }
    if (!res.ok) {
      // Keep what earlier pages returned; the next run resumes from the last successful run.
      if (releases.length && res.status === 429) break;
      throw new Error(`${res.status} ${res.statusText} from ${new URL(next).host}`);
    }
    const body = (await res.json()) as { releases?: OcdsRelease[]; links?: { next?: string } };
    releases.push(...(body.releases ?? []));
    next = body.links?.next;
  }
  return { releases };
}

export async function fetchFts(f: Fetch, since: Date, maxPages = 30): Promise<Notice[]> {
  const from = since.toISOString().slice(0, 19);
  const url = `https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom=${from}&limit=100`;
  return parseOcds('fts', await fetchOcdsPages(f, url, maxPages));
}

export async function fetchCf(f: Fetch, since: Date, maxPages = 30): Promise<Notice[]> {
  const from = since.toISOString().slice(0, 10);
  const to = new Date().toISOString().slice(0, 10);
  const url = `https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom=${from}&publishedTo=${to}&stages=planning,tender&limit=100`;
  return parseOcds('cf', await fetchOcdsPages(f, url, maxPages));
}

// ---------------------------------------------------------------- TED (EU)

const TED_CPV = [
  '31400000', '31410000', '31420000', '31430000', '31431000', '31432000', '31433000', '31434000', '31440000',
  '35613000', '34711200', '38651000', '71632000',
];

const TED_FIELDS = [
  'publication-number', 'notice-title', 'buyer-name', 'buyer-country', 'publication-date',
  'deadline-receipt-tender-date-lot', 'classification-cpv', 'notice-type', 'description-lot',
  'estimated-value-lot', 'estimated-value-cur-lot',
];

type Multi = Record<string, string | string[]> | undefined;
const pickLang = (m: Multi): string => {
  if (!m) return '';
  const v = m.eng ?? m.ENG ?? Object.values(m)[0];
  return Array.isArray(v) ? v.join(' ') : (v ?? '');
};

interface TedNotice {
  'publication-number': string;
  'notice-title'?: Multi;
  'buyer-name'?: Multi;
  'buyer-country'?: string[];
  'publication-date'?: string;
  'deadline-receipt-tender-date-lot'?: string[];
  'classification-cpv'?: string[];
  'notice-type'?: string;
  'description-lot'?: Multi;
  'estimated-value-lot'?: string[];
  'estimated-value-cur-lot'?: string[];
}

export function tedQuery(since: Date): string {
  const d = since.toISOString().slice(0, 10).replace(/-/g, '');
  const words = '"lithium" OR "battery cells" OR "energy storage" OR "battery testing" OR "drone" OR "UAV"';
  // Competition and prior-information notices only: awards are not opportunities.
  return `(classification-cpv IN (${TED_CPV.join(' ')}) OR notice-title~(${words})) AND PD>=${d} AND notice-type IN (cn-standard cn-social pin-only pin-cfc-standard pin-rtl cn-desg qu-sy)`;
}

export function parseTed(body: { notices?: TedNotice[] }): Notice[] {
  return (body.notices ?? []).map((n) => {
    const num = n['publication-number'];
    const values = (n['estimated-value-lot'] ?? []).map(Number).filter((x) => Number.isFinite(x));
    const deadlines = (n['deadline-receipt-tender-date-lot'] ?? []).map(isoDate).filter(Boolean) as string[];
    const country = n['buyer-country']?.[0] ?? '';
    return {
      id: `ted:${num}`,
      feed: 'ted' as const,
      title: clip(pickLang(n['notice-title']), 300),
      description: clip(pickLang(n['description-lot'])),
      buyer: clip(pickLang(n['buyer-name']), 200),
      country,
      region: country === 'GBR' ? 'UK' : 'Europe',
      url: `https://ted.europa.eu/en/notice/-/detail/${num}`,
      publishedAt: isoDate(n['publication-date']) ?? '',
      deadline: deadlines.sort()[0] ?? null,
      value: values.length ? values.reduce((a, b) => a + b, 0) : null,
      currency: n['estimated-value-cur-lot']?.[0] ?? null,
      cpv: [...new Set(n['classification-cpv'] ?? [])],
      noticeType: n['notice-type'] ?? '',
    };
  });
}

export async function fetchTed(f: Fetch, since: Date, maxPages = 5): Promise<Notice[]> {
  const out: Notice[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await f('https://api.ted.europa.eu/v3/notices/search', {
      method: 'POST',
      headers: { ...UA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: tedQuery(since), fields: TED_FIELDS, limit: 100, page }),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} from api.ted.europa.eu: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { notices?: TedNotice[]; totalNoticeCount?: number };
    out.push(...parseTed(body));
    if (!body.notices?.length || out.length >= (body.totalNoticeCount ?? 0)) break;
  }
  return out;
}

// ---------------------------------------------------------------- SAM.gov (US)

interface SamOpp {
  noticeId: string;
  title?: string;
  fullParentPathName?: string;
  postedDate?: string;
  responseDeadLine?: string | null;
  naicsCode?: string;
  classificationCode?: string;
  type?: string;
  uiLink?: string;
  description?: string;
  placeOfPerformance?: { country?: { code?: string } };
}

export function parseSam(body: { opportunitiesData?: SamOpp[] }): Notice[] {
  return (body.opportunitiesData ?? []).map((o) => ({
    id: `sam:${o.noticeId}`,
    feed: 'sam' as const,
    title: clip(o.title, 300),
    // SAM returns a URL to the description, not the text; the title carries the signal.
    description: o.description && !/^https?:/.test(o.description) ? clip(o.description) : '',
    buyer: clip(o.fullParentPathName?.split('.').slice(0, 2).join(' / '), 200),
    country: o.placeOfPerformance?.country?.code ?? 'USA',
    region: 'North America',
    url: o.uiLink ?? `https://sam.gov/opp/${o.noticeId}/view`,
    publishedAt: isoDate(o.postedDate) ?? '',
    deadline: isoDate(o.responseDeadLine ?? undefined),
    value: null,
    currency: 'USD',
    cpv: [o.naicsCode, o.classificationCode].filter(Boolean) as string[],
    noticeType: o.type ?? '',
  }));
}

const SAM_TERMS = ['battery', 'lithium', 'energy storage', 'unmanned aircraft', 'small UAS'];

export async function fetchSam(f: Fetch, since: Date, apiKey: string): Promise<Notice[]> {
  const us = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
  const out = new Map<string, Notice>();
  for (const term of SAM_TERMS) {
    const q = new URLSearchParams({ api_key: apiKey, postedFrom: us(since), postedTo: us(new Date()), title: term, limit: '200', ptype: 'o,p,k,r,s' });
    const res = await f(`https://api.sam.gov/opportunities/v2/search?${q}`, { headers: UA });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} from api.sam.gov`);
    for (const n of parseSam((await res.json()) as { opportunitiesData?: SamOpp[] })) out.set(n.id, n);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- Grants.gov (US federal funding calls)

interface GrantsHit {
  id: string;
  number?: string;
  title?: string;
  agency?: string;
  agencyCode?: string;
  openDate?: string;
  closeDate?: string;
  oppStatus?: string;
  docType?: string;
}

const usDate = (s: unknown): string | null => {
  const m = typeof s === 'string' ? s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) : null;
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
};

/** Grants.gov search hits. The search matches the keyword anywhere in a listing, which pulls in broad research
 * announcements, so the description carries only agency and number: relevance is judged on the title. */
export function parseGrants(body: { data?: { oppHits?: GrantsHit[] } }): Notice[] {
  return (body.data?.oppHits ?? [])
    .filter((h) => h.id && h.title)
    .map((h) => ({
      id: `grants:${h.id}`,
      feed: 'grants' as const,
      title: clip(h.title, 400),
      description: clip(`${h.agency ?? ''} funding opportunity ${h.number ?? ''} (${h.oppStatus ?? 'posted'}).`, 1000),
      buyer: clip(h.agency ?? h.agencyCode ?? '', 200),
      country: 'United States',
      region: 'North America',
      url: `https://www.grants.gov/search-results-detail/${encodeURIComponent(h.id)}`,
      publishedAt: usDate(h.openDate) ?? new Date().toISOString().slice(0, 10),
      deadline: usDate(h.closeDate),
      value: null,
      currency: null,
      cpv: [],
      noticeType: h.oppStatus === 'forecasted' ? 'Funding call (forecast)' : 'Funding call',
    }));
}

export async function fetchGrants(f: Fetch): Promise<Notice[]> {
  const out = new Map<string, Notice>();
  for (const keyword of ['battery', 'lithium', 'energy storage']) {
    const res = await f('https://api.grants.gov/v1/api/search2', {
      method: 'POST',
      headers: { ...UA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyword, oppStatuses: 'forecasted|posted', rows: 100 }),
    });
    if (!res.ok) throw new Error(`Grants.gov HTTP ${res.status}`);
    for (const n of parseGrants((await res.json()) as { data?: { oppHits?: GrantsHit[] } })) if (!out.has(n.id)) out.set(n.id, n);
  }
  return [...out.values()];
}
