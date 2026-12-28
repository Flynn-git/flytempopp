// Organisation records: the database shape, conversion to and from the curated seed lists,
// and the name matcher that links news, funding and hiring signals to organisations.
import { accounts } from './data/accounts';
import { manufacturers } from './data/manufacturers';
import type { Account, JobBoard, Manufacturer, OrgMeta, OrgStatus, Priority, Region, Sector } from './data/types';

export type OrgKind = 'maker' | 'account';

/** One row of the `orgs` table, with JSON columns decoded. */
export interface OrgRecord {
  id: string;
  kind: OrgKind;
  name: string;
  aliases: string[];
  region: Region;
  hq: string;
  website: string;
  sector: Sector;
  priority: Priority | null;
  owner: string;
  status: OrgStatus;
  /** Maker: the early integration window. Account: the battery need. */
  summary: string;
  /** Maker: the angle for About:Energy. */
  angle: string;
  notes: string;
  /** Kind-specific detail: maker tier, chemistries, formats, plants; account heat; curated highlights; job board. */
  data: Record<string, unknown>;
  source: 'seed' | 'team';
  created_at?: string;
  updated_at?: string;
  signals_90d?: number;
  last_signal_at?: string | null;
  momentum?: number;
}

/** Bump when the curated seed lists gain organisations: new ids are added, edited rows are never overwritten. */
export const SEED_VERSION = 2;

// Public job boards checked by hand (Dec 2026): each board name was confirmed to belong to the company.
export const SEED_JOB_BOARDS: Record<string, JobBoard> = {
  solidpower: { ats: 'greenhouse', board: 'solidpower' },
  factorial: { ats: 'greenhouse', board: 'factorialenergy' },
  verkor: { ats: 'lever', board: 'verkor' },
  anduril: { ats: 'greenhouse', board: 'andurilindustries' },
  skydio: { ats: 'ashby', board: 'skydio' },
  helsing: { ats: 'greenhouse', board: 'helsing' },
  figure: { ats: 'greenhouse', board: 'figureai' },
  agility: { ats: 'greenhouse', board: 'agilityrobotics' },
};

/** The name without its parenthetical, and each part of a slash name: "BYD / FinDreams" also matches "BYD" and "FinDreams". */
export function defaultAliases(name: string): string[] {
  const out = new Set<string>();
  const bare = name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  if (bare && bare !== name) out.add(bare);
  for (const part of bare.split(/\s*\/\s*/)) if (part && part !== name && part.length > 2) out.add(part.trim());
  return [...out];
}

// Names the seed organisations go by in news and funding data, written by hand: automatic aliases from
// parentheses would match places and parents ("Nissan (Sunderland)", "PowerCo (Volkswagen)").
export const SEED_ALIASES: Record<string, string[]> = {
  lges: ['LGES'], skon: ['SK Innovation'], panasonic: ['Panasonic'], catl: ['Contemporary Amperex'], gotion: ['Gotion'],
  acc: ['Automotive Cells Company'], sunwoda: ['Sunwoda'], amprius: ['Amprius'], molicel: ['E-One Moli'], ion: ['ION Storage'],
  ukmod: ['Ministry of Defence', 'DE&S', 'Dstl'], diu: ['Defense Innovation Unit', 'AFWERX'], vwgroup: ['Volkswagen'],
  bmw: ['BMW'], hyundai: ['Hyundai', 'Kia'], anduril: ['Anduril'], joby: ['Joby'], wartsila: ['Wärtsilä', 'Wartsila'],
  zenobe: ['Zenobe'], mercedes: ['Mercedes'],
};

const META_DEFAULT = (id: string, name: string): OrgMeta => ({
  aliases: [...new Set([...defaultAliases(name), ...(SEED_ALIASES[id] ?? [])])], priority: null, owner: '', status: 'Target', notes: '', jobs: SEED_JOB_BOARDS[id] ?? null, source: 'seed',
});

export function makerToRecord(m: Manufacturer): OrgRecord {
  const meta = m.meta ?? META_DEFAULT(m.id, m.name);
  return {
    id: m.id, kind: 'maker', name: m.name, aliases: meta.aliases, region: m.region, hq: m.hq, website: m.url, sector: 'Cell manufacturing',
    priority: meta.priority, owner: meta.owner, status: meta.status, summary: m.window, angle: m.angle, notes: meta.notes,
    data: { tier: m.tier, chemistries: m.chemistries, formats: m.formats, plants: m.plants, highlights: m.signals, jobs: meta.jobs },
    source: meta.source,
  };
}

export function accountToRecord(a: Account): OrgRecord {
  const meta = a.meta ?? META_DEFAULT(a.id, a.name);
  return {
    id: a.id, kind: 'account', name: a.name, aliases: meta.aliases, region: a.region, hq: a.hq, website: a.url, sector: a.sector,
    priority: meta.priority, owner: meta.owner, status: meta.status, summary: a.need, angle: '', notes: meta.notes,
    data: { heat: a.heat, highlights: a.signals, jobs: meta.jobs },
    source: meta.source,
  };
}

export const seedRecords = (): OrgRecord[] => [...manufacturers.map(makerToRecord), ...accounts.map(accountToRecord)];

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

function metaOf(r: OrgRecord): OrgMeta {
  return {
    aliases: r.aliases ?? [], priority: r.priority ?? null, owner: r.owner ?? '', status: r.status ?? 'Target', notes: r.notes ?? '',
    jobs: (r.data?.jobs as JobBoard | null) ?? null, source: r.source ?? 'team', updated_at: r.updated_at,
    signals_90d: r.signals_90d, last_signal_at: r.last_signal_at, momentum: r.momentum,
  };
}

export function recordToMaker(r: OrgRecord): Manufacturer {
  const d = r.data ?? {};
  return {
    id: r.id, name: r.name, hq: r.hq, region: r.region, tier: (d.tier as Manufacturer['tier']) ?? 'Challenger',
    chemistries: arr(d.chemistries), formats: arr(d.formats), plants: arr(d.plants), window: r.summary, angle: r.angle,
    signals: arr(d.highlights), url: r.website, meta: metaOf(r),
  };
}

export function recordToAccount(r: OrgRecord): Account {
  const d = r.data ?? {};
  const heat = Number(d.heat);
  return {
    id: r.id, name: r.name, sector: r.sector, hq: r.hq, region: r.region, need: r.summary,
    signals: arr(d.highlights), heat: heat === 3 || heat === 2 ? heat : 1, url: r.website, meta: metaOf(r),
  };
}

// ---------------------------------------------------------------- matching

export interface Matchable {
  id: string;
  name: string;
  aliases: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Words that are also ordinary English or too short to trust on their own.
const AMBIGUOUS = new Set(['ion', 'eve', 'beta', 'stark', 'figure', 'agility', 'vertical', 'slate', 'acc', 'ola', 'archer', 'ampere', 'factorial', 'reliance']);

/** A matcher that finds which organisations a piece of text mentions, by name or alias (whole words). */
export function orgMatcher(orgs: Matchable[]) {
  const rules = orgs.flatMap((o) =>
    [o.name, ...o.aliases]
      .map((n) => n.replace(/\s*\(.*?\)\s*/g, ' ').trim())
      .filter((n) => n.length >= 3)
      .map((n) => {
        const ambiguous = AMBIGUOUS.has(n.toLowerCase());
        // Case-sensitive: company names are capitalised in news and funding data. Ambiguous single words
        // ("Stark", "Figure") also need a company cue after them.
        const re = ambiguous
          ? new RegExp(`\\b${escape(n)}(?=\\s+(?:Industries|Technologies|Aerospace|Aviation|Defence|Defense|Energy|Storage|Systems|Auto|Robotics|AI|Electric|Air|Cells?|Group|Ltd|Inc|SA|AG|GmbH)\\b)`)
          : new RegExp(`(?<![\\p{L}\\p{N}-])${escape(n)}(?![\\p{L}\\p{N}-])`, 'u');
        return { id: o.id, re };
      }),
  );
  return (text: string): string[] => {
    const hits = new Set<string>();
    for (const r of rules) if (r.re.test(text)) hits.add(r.id);
    return [...hits];
  };
}

/** Normalises a company name for comparing funding recipients with known organisations. */
export const normaliseCompany = (s: string) =>
  s.toLowerCase().replace(/\b(limited|ltd|plc|llp|inc|gmbh|sa|ag|uk|holdings?|group|the)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
