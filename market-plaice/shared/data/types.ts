export type Region =
  | 'UK'
  | 'Europe'
  | 'North America'
  | 'Asia-Pacific'
  | 'Middle East & Africa'
  | 'Latin America';

export const REGIONS: Region[] = [
  'UK',
  'Europe',
  'North America',
  'Asia-Pacific',
  'Middle East & Africa',
  'Latin America',
];

export type Track = 'cells' | 'clients';

export type Sector =
  | 'Automotive'
  | 'Drones & UAS'
  | 'Aerospace & eVTOL'
  | 'Defence'
  | 'Energy storage'
  | 'Marine, rail & off-highway'
  | 'Robotics'
  | 'Motorsport'
  | 'Cell manufacturing';

export const CLIENT_SECTORS: Sector[] = [
  'Automotive',
  'Drones & UAS',
  'Aerospace & eVTOL',
  'Defence',
  'Energy storage',
  'Marine, rail & off-highway',
  'Robotics',
  'Motorsport',
];

export interface Source {
  label: string;
  url: string;
}

export type PlantStatus = 'Operating' | 'Ramping' | 'Construction' | 'Planned' | 'Paused';

export interface Plant {
  site: string;
  country: string;
  region: Region;
  status: PlantStatus;
  /** Start of production, as a year. */
  sop?: number;
  gwh?: number;
  note?: string;
}

export type MakerTier = 'Tier-1 incumbent' | 'Challenger' | 'Next-gen chemistry' | 'Defence & high-power';

export interface Manufacturer {
  id: string;
  name: string;
  hq: string;
  region: Region;
  tier: MakerTier;
  chemistries: string[];
  formats: string[];
  plants: Plant[];
  /** What is new at this maker that creates an early integration window. */
  window: string;
  /** Why About:Energy should engage, and how. */
  angle: string;
  signals: string[];
  url: string;
  /** Sales fields kept in the database (absent in pure seed data). */
  meta?: OrgMeta;
}

export type OppType =
  | 'Funding competition'
  | 'Tender / RFP'
  | 'Programme'
  | 'Industry project';

export type OppStatus = 'Open' | 'Recurring' | 'Forecast' | 'Monitor';

export interface Opportunity {
  id: string;
  track: Track;
  title: string;
  owner: string;
  type: OppType;
  sector: Sector;
  region: Region;
  status: OppStatus;
  /** When it runs, opens or closes, in words: exact dates go in `deadline` once confirmed. */
  window: string;
  /** ISO date, only when confirmed from the source. */
  deadline?: string;
  value?: string;
  summary: string;
  fit: string;
  next: string;
  source: Source;
  /** Links to manufacturer or account ids. */
  related?: string[];
  /** Added by the user in this browser. */
  custom?: boolean;
}

export interface Account {
  id: string;
  name: string;
  sector: Sector;
  hq: string;
  region: Region;
  need: string;
  signals: string[];
  /** 1 = watch, 2 = active need, 3 = buying now (new platform, cell selection under way). */
  heat: 1 | 2 | 3;
  url: string;
  meta?: OrgMeta;
}

export interface Competitor {
  id: string;
  name: string;
  category:
    | 'Cell data & models'
    | 'Field battery analytics'
    | 'Simulation software'
    | 'Test labs'
    | 'Open source'
    | 'AI cell design';
  hq: string;
  /** 1 = adjacent, 2 = partial overlap, 3 = head-to-head. */
  overlap: 1 | 2 | 3;
  offer: string;
  theyWin: string;
  weWin: string;
  url: string;
}

export interface Persona {
  role: string;
  why: string;
  keywords: string;
}

// ---- sales fields shared by every organisation record

export type Priority = 'A' | 'B' | 'C';
export const PRIORITIES: Priority[] = ['A', 'B', 'C'];

export type OrgStatus = 'Target' | 'Engaged' | 'Customer' | 'Partner' | 'Watch' | 'Archived';
export const ORG_STATUSES: OrgStatus[] = ['Target', 'Engaged', 'Customer', 'Partner', 'Watch', 'Archived'];

export type Ats = 'greenhouse' | 'lever' | 'ashby';
export const ATS_LIST: Ats[] = ['greenhouse', 'lever', 'ashby'];

export interface JobBoard {
  ats: Ats;
  /** The board name in the job board URL, e.g. "factorialenergy" in boards.greenhouse.io/factorialenergy. */
  board: string;
}

export interface OrgMeta {
  /** Other names the organisation appears under in news and funding data (used for matching). */
  aliases: string[];
  priority: Priority | null;
  owner: string;
  status: OrgStatus;
  notes: string;
  jobs: JobBoard | null;
  source: 'seed' | 'team';
  updated_at?: string;
  /** Signal activity, computed by the backend. */
  signals_90d?: number;
  last_signal_at?: string | null;
  momentum?: number;
}
