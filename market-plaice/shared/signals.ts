// Buying-signal adapters: industry news (RSS), UK funding awards (UKRI Gateway to Research) and
// public job boards (Greenhouse, Lever, Ashby). Parsers are pure and tested against saved responses;
// fetchers take a fetch function so the Worker and tests share them.
import { classify } from './classify';
import { COMPANY } from './config';
import type { Ats, JobBoard } from './data/types';

export type SignalKind = 'news' | 'funding' | 'hiring' | 'tender' | 'note';
export type SignalFeed = 'news' | 'funding' | 'hiring';

export interface Signal {
  /** Stable across re-ingests: `${source}:${native id}`. */
  id: string;
  source: string;
  kind: SignalKind;
  title: string;
  summary: string;
  url: string;
  publishedAt: string | null;
  /** Company named by the source (funding recipient, employer), used to link or suggest organisations. */
  orgHint: string;
  value: number | null;
  currency: string | null;
  tags: string[];
  /** Organisations the source itself says this is about (job boards are per organisation). */
  orgIds?: string[];
  /** Relevance before organisation matching, 0–100. */
  baseScore: number;
}

/** Industry news feeds. Headlines and links only, for internal monitoring; each item links to the publisher. */
export const NEWS_SOURCES = [
  { id: 'electrive', name: 'electrive', url: 'https://www.electrive.com/feed/' },
  { id: 'esn', name: 'Energy-Storage.news', url: 'https://www.energy-storage.news/feed/' },
  { id: 'batterynews', name: 'Battery-News', url: 'https://battery-news.de/en/feed/' },
] as const;

export const SIGNAL_SOURCES: Record<string, { name: string; home: string }> = {
  electrive: { name: 'electrive', home: 'https://www.electrive.com' },
  esn: { name: 'Energy-Storage.news', home: 'https://www.energy-storage.news' },
  batterynews: { name: 'Battery-News', home: 'https://battery-news.de/en/' },
  ukri: { name: 'UKRI Gateway to Research', home: 'https://gtr.ukri.org' },
  jobs: { name: 'Company job boards', home: '' },
  team: { name: 'Added by the team', home: '' },
};

type Fetch = typeof fetch;
const normName = (s: string) => s.toLowerCase().replace(/\b(limited|ltd)\b/g, '').replace(/[^a-z0-9]/g, '');
const UA = 'market-plaice/0.2 (battery market monitor)';

const isoDate = (s: unknown): string | null => {
  if (typeof s === 'number' && Number.isFinite(s)) return new Date(s).toISOString().slice(0, 10);
  if (typeof s !== 'string' || !s) return null;
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decodeText(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '';

// ---------------------------------------------------------------- news (RSS 2.0)

/** Parses an RSS feed. Only the first `max` items are read, to bound CPU on large feeds. */
export function parseRss(source: string, xml: string, max = 60): Signal[] {
  const out: Signal[] = [];
  const re = /<item[\s>]([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && out.length < max) {
    const item = m[1];
    const title = decodeText(tag(item, 'title'));
    const url = decodeText(tag(item, 'link'));
    if (!title || !url) continue;
    const guid = decodeText(tag(item, 'guid')) || url;
    const summary = decodeText(tag(item, 'description')).replace(/\s*(The post|Der Beitrag) .* (appeared first on|erschien zuerst auf) .*$/, '').slice(0, 600);
    const categories = [...item.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((c) => decodeText(c[1])).filter(Boolean);
    const c = classify({ title, description: `${summary} ${categories.join(' ')}` });
    out.push({
      id: `${source}:${guid.replace(/^https?:\/\//, '').slice(0, 200)}`,
      source, kind: 'news', title: title.slice(0, 300), summary, url, publishedAt: isoDate(decodeText(tag(item, 'pubDate'))),
      orgHint: '', value: null, currency: null, tags: categories.slice(0, 8), baseScore: c.score,
    });
  }
  return out;
}

export async function fetchNews(f: Fetch): Promise<{ signals: Signal[]; errors: string[] }> {
  const signals: Signal[] = [];
  const errors: string[] = [];
  for (const s of NEWS_SOURCES) {
    try {
      const res = await f(s.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      signals.push(...parseRss(s.id, await res.text()));
    } catch (e) {
      errors.push(`${s.name}: ${(e as Error).message}`);
    }
  }
  return { signals, errors };
}

// ---------------------------------------------------------------- funding (UKRI Gateway to Research)

interface GtrAward {
  id: string;
  projectTitle?: string;
  leadOrgName?: string;
  leadOrgRegion?: string;
  fundingOrgName?: string;
  grantCategory?: string;
  totalGrantValue?: number;
  startDate?: string;
  uiPath?: string;
  projectStatus?: string;
}

export function parseGtr(body: { awardList?: { awardListItem?: GtrAward }[] }): Signal[] {
  const out: Signal[] = [];
  for (const row of body.awardList ?? []) {
    const a = row.awardListItem;
    if (!a?.id || !a.projectTitle) continue;
    // About:Energy's own awards are not leads.
    if (a.leadOrgName && normName(a.leadOrgName) === normName(COMPANY)) continue;
    const who = titleCase(a.leadOrgName ?? '');
    const value = typeof a.totalGrantValue === 'number' ? Math.round(a.totalGrantValue) : null;
    out.push({
      id: `ukri:${a.id}`,
      source: 'ukri', kind: 'funding', title: a.projectTitle.slice(0, 300),
      summary: `${a.fundingOrgName ?? 'UKRI'} ${(a.grantCategory ?? 'award').toLowerCase()} led by ${who || 'an unnamed organisation'}${a.leadOrgRegion ? ` (${a.leadOrgRegion})` : ''}.`,
      url: a.uiPath ? `https://gtr.ukri.org${a.uiPath}` : 'https://gtr.ukri.org',
      publishedAt: isoDate(a.startDate), orgHint: who, value, currency: value == null ? null : 'GBP',
      tags: [a.fundingOrgName, a.grantCategory].filter((x): x is string => Boolean(x)),
      baseScore: fundingScore(a.projectTitle, who),
    });
  }
  return out;
}

const BATTERY_WORD = /\bbatter(y|ies)\b|lithium|li-ion|sodium-ion|solid-state batter|\banodes?\b|\bcathodes?\b|electrolyte|\bBMS\b|energy storage|gigafactory|\bBESS\b/i;
const DATA_FIT = /model|simulat|predict|\bdata\b|diagnos|degradation|ageing|aging|state of health|health monitor|\btest|validat|characteri[sz]|digital twin|machine learning|\bAI\b|battery management|\bBMS\b|selection|swelling|lifetime/i;
const CELL_WORK = /\bcells?\b|pilot line|manufactur|production|gigafactory|scale-up|scale up|pack|module|high-power|high-energy/i;
const OFF_FIT = /recycl|recover|extraction|biochar|seaweed|rare earth|precious metal|farm|agri|domestic|residential|last-mile|end-of-life|thermochemical|latent heat|heat batter|thermal (energy )?storage|hydrogen/i;
const ACADEMIC = /universit|institut|college|council|laboratory|\bcentre for\b/i;

/** Relevance of a funding award to About:Energy: battery work first, then whether the work needs cell data. */
export function fundingScore(title: string, recipient: string): number {
  if (!BATTERY_WORD.test(title)) return 0;
  let s = 40;
  if (DATA_FIT.test(title)) s += 25;
  if (CELL_WORK.test(title)) s += 15;
  if (OFF_FIT.test(title)) s -= 20;
  if (ACADEMIC.test(recipient)) s -= 15;
  return Math.max(0, Math.min(100, s));
}

/** "INITION ENERGY LTD" → "Inition Energy Ltd"; mixed-case names are left alone. */
export function titleCase(s: string): string {
  if (s !== s.toUpperCase()) return s.trim();
  return s.toLowerCase().replace(/(^|[\s(/&-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\b(Uk|Ltd|Plc|Llp|Ai|Ev|Bms)\b/g, (w) => (w === 'Ltd' || w === 'Plc' || w === 'Llp' ? w : w.toUpperCase())).trim();
}

export async function fetchFunding(f: Fetch, year = new Date().getUTCFullYear(), pages = 3): Promise<Signal[]> {
  const out: Signal[] = [];
  for (const y of [year, year - 1]) {
    for (let p = 1; p <= pages; p++) {
      const res = await f(`https://gtr.ukri.org/api/v3/awards?query=battery&size=100&page=${p}&year=${y}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!res.ok) throw new Error(`UKRI GtR HTTP ${res.status}`);
      const body = (await res.json()) as { awardList?: { awardListItem?: GtrAward }[]; paging?: { totalPages?: number } };
      out.push(...parseGtr(body));
      if (!body.paging?.totalPages || p >= body.paging.totalPages) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- hiring (public job boards)

// Roles that show battery work under way. Modelling, test and validation roles are the people who buy
// cell data, so they score highest.
const BATTERY_ROLE = /\bbatter(y|ies)\b|\bbatterie|\b(cell|cells)\b.*\b(test|design|engineer|development|product|chemistry|manufactur|finishing|mechanical|quality|process)|\b(test|design|engineer|development|product|chemistry|manufactur|finishing|mechanical|quality|process)\w*\b.*\bcells?\b|electrochem|\bBMS\b|energy storage|\blithium\b|\banode\b|\bcathode\b|electrolyte|gigafactory/i;
// Shop-floor, maintenance and intern roles show a ramp but are not who buys data.
const LOW_ROLE = /op[ée]rat|maintenance|logisti|stage\b|intern|apprenti|alternan|warehouse|production operator/i;
const BUYER_ROLE = /model|simulat|test|validat|characteri[sz]|qualif|data scien|analytics|BMS|state of (health|charge)|degradation|ageing|aging/i;

interface RawJob {
  id: string;
  title: string;
  location: string;
  date: string | null;
  url: string;
}

export function parseJobs(ats: Ats, body: unknown): RawJob[] {
  if (ats === 'greenhouse') {
    const jobs = (body as { jobs?: { id: number; title: string; location?: { name?: string }; updated_at?: string; first_published?: string; absolute_url: string }[] }).jobs ?? [];
    return jobs.map((j) => ({ id: String(j.id), title: j.title, location: j.location?.name ?? '', date: isoDate(j.first_published ?? j.updated_at), url: j.absolute_url }));
  }
  if (ats === 'lever') {
    const jobs = (Array.isArray(body) ? body : []) as { id: string; text: string; categories?: { location?: string }; createdAt?: number; hostedUrl: string }[];
    return jobs.map((j) => ({ id: j.id, title: j.text, location: j.categories?.location ?? '', date: isoDate(j.createdAt), url: j.hostedUrl }));
  }
  const jobs = (body as { jobs?: { id: string; title: string; location?: string; publishedAt?: string; jobUrl: string }[] }).jobs ?? [];
  return jobs.map((j) => ({ id: j.id, title: j.title, location: j.location ?? '', date: isoDate(j.publishedAt), url: j.jobUrl }));
}

export function jobSignals(orgId: string, orgName: string, ats: Ats, body: unknown): Signal[] {
  return parseJobs(ats, body)
    .filter((j) => BATTERY_ROLE.test(j.title))
    .map((j) => {
      const buyer = BUYER_ROLE.test(j.title) && !LOW_ROLE.test(j.title);
      const low = LOW_ROLE.test(j.title);
      return {
        id: `jobs:${ats}:${orgId}:${j.id}`,
        source: 'jobs', kind: 'hiring' as const, title: `${orgName} is hiring: ${j.title}`.slice(0, 300),
        summary: [j.location, buyer ? 'Modelling, test or validation role: the team that uses cell data.' : low ? 'Production ramp-up role.' : 'Battery engineering role.'].filter(Boolean).join(' · '),
        url: j.url, publishedAt: j.date, orgHint: orgName, value: null, currency: null,
        tags: [ats, buyer ? 'buyer role' : low ? 'ramp-up role' : 'battery role'], orgIds: [orgId], baseScore: buyer ? 80 : low ? 40 : 55,
      };
    });
}

export function jobBoardUrl(b: JobBoard): string {
  const board = encodeURIComponent(b.board);
  if (b.ats === 'greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`;
  if (b.ats === 'lever') return `https://api.lever.co/v0/postings/${board}?mode=json`;
  return `https://api.ashbyhq.com/posting-api/job-board/${board}`;
}

export async function fetchJobs(f: Fetch, orgs: { id: string; name: string; jobs: JobBoard }[]): Promise<{ signals: Signal[]; errors: string[] }> {
  const signals: Signal[] = [];
  const errors: string[] = [];
  for (const o of orgs) {
    try {
      const res = await f(jobBoardUrl(o.jobs), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      signals.push(...jobSignals(o.id, o.name, o.jobs.ats, await res.json()));
    } catch (e) {
      errors.push(`${o.name} (${o.jobs.ats}/${o.jobs.board}): ${(e as Error).message}`);
    }
  }
  return { signals, errors };
}

// ---------------------------------------------------------------- momentum

const WEIGHT: Record<SignalKind, number> = { funding: 30, hiring: 18, tender: 25, news: 10, note: 15 };

/** "Why now" score for an organisation: recent signals, weighted by kind and relevance, halving every ~30 days. */
export function momentum(signals: { kind: SignalKind; score: number; published_at: string | null }[], now = Date.now()): number {
  let total = 0;
  for (const s of signals) {
    const t = s.published_at ? Date.parse(s.published_at) : now;
    const days = Math.max(0, (now - t) / 864e5);
    total += WEIGHT[s.kind] * (0.5 + s.score / 200) * Math.pow(0.5, days / 30);
  }
  return Math.min(100, Math.round(total));
}

// ---------------------------------------------------------------- relevance after matching

const EV_OR_BATTERY = /electric|\bEVs?\b|batter|\bcells?\b|lithium|charging|BESS|energy storage|gigafactory|drone|UAV|UAS|eVTOL|hybrid|powertrain|e-mobility/i;

/** Final score for a signal once it is matched to organisations, or null to drop it. */
export function finalScore(s: Signal, matched: number): number | null {
  if (s.kind === 'hiring') return s.baseScore;
  if (s.kind === 'funding') return s.baseScore >= 40 ? Math.min(100, s.baseScore + (matched ? 10 : 0)) : null;
  // News: anything battery- or EV-related about a tracked organisation, plus strong battery market news.
  const text = `${s.title} ${s.summary}`;
  // Hydrogen and fuel-cell stories mention "cells" and "electric" but are not battery work.
  if (/hydrogen|fuel[- ]cell/i.test(text) && !/batter/i.test(text)) return null;
  if (matched) return EV_OR_BATTERY.test(text) ? Math.min(100, Math.max(s.baseScore, 30) + 15) : null;
  return s.baseScore >= 45 ? s.baseScore : null;
}
