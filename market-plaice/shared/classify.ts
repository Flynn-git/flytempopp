// Battery-relevance classifier for procurement notices.
// Shared by the Worker (ingest) and the tests. Pure: no I/O.

export type Track = 'cells' | 'clients';

export interface ClassifyInput {
  title: string;
  description?: string;
  cpv?: string[];
  buyer?: string;
}

export interface Classification {
  /** 0–100. Notices under KEEP_THRESHOLD are not stored. */
  score: number;
  track: Track;
  sector: string;
  tags: string[];
  reasons: string[];
}

export const KEEP_THRESHOLD = 35;

interface Rule {
  tag: string;
  re: RegExp;
  weight: number;
}

// Battery terms in the main EU languages that appear on TED, plus English.
const BATTERY: Rule[] = [
  { tag: 'lithium', re: /\blithium\b|\bli-?ion\b|\blifepo4?\b|\blfp\b|\bnmc (cells?|batter\w*)\b|\blityum\b|\blitio\b|\blithium-ionen\b|\blitowo-jonow\w*/i, weight: 35 },
  { tag: 'battery cells', re: /\bbattery cells?\b|\bcell manufactur\w*|\bcell production\b|\bbatteriezell\w*|\bceldas? de bater\w*|\bcellules? de batter\w*/i, weight: 40 },
  { tag: 'battery storage', re: /battery energy storage|\bbess\b|batteriespeicher|stockage (par|d.énergie)|magazyn(u|ów)? energii|almacenamiento de energ/i, weight: 30 },
  { tag: 'battery', re: /\bbatter(y|ies)\b|\bbatterie[ns]?\b|\bbater[ií]as?\b|\bbatterij|\bakumulator|\baccumulat(or|eur)s?\b|\bbatteri(er)?\b/i, weight: 25 },
  { tag: 'sodium-ion / solid-state', re: /\bsodium-?ion\b|\bsolid-?state batter\w*|\bna-?ion\b/i, weight: 35 },
];

// What About:Energy sells: cell data, testing and models. These notices are the most valuable.
const DATA_FIT: Rule[] = [
  { tag: 'testing', re: /\b(safety |performance |abuse |cycle (life )?)?test(s|ing)?\b[^.\n]{0,40}\b(batter(y|ies)|cells?)\b|\bbatter(y|ies)[^.\n]{0,30}\btest(s|ing)?\b|\bcharacteri[sz]ation\b|\bprüfung von batter\w*|\bensayos? de bater\w*/i, weight: 30 },
  { tag: 'modelling', re: /\bbattery model\w*|\belectrochemical\b|\bdigital twin\b|\bbattery management system\b|\bstate of health\b|\bbattery degradation\b|\bbattery simulation\b/i, weight: 20 },
  { tag: 'research', re: /\bresearch and development\b|\br&d\b|\bfeasibility\b|\bprototype\b|\bdemonstrator\b|\bpilot line\b/i, weight: 10 },
];

const SECTORS: { sector: string; re: RegExp }[] = [
  { sector: 'Drones & UAS', re: /\b(uav|uas|ucav|drones?|dron[ey]?|unmanned aerial|uncrewed|non-piloted|loitering munition|rpas)\b/i },
  { sector: 'Defence', re: /\bdefen[cs]e (equipment|procurement|forces|systems)\b|\bministry of defen[cs]e\b|\bmilitary\b|\barmed forces\b|\bdstl\b|\bdefence equipment (and|&) support\b|\barmy\b|\bnavy\b|\broyal air force\b|\bbundeswehr\b|\bnato\b|\bsoldiers?\b|\bverteidigung\w*|\bdéfense\b|\bwojsk\w*/i },
  { sector: 'Aerospace & eVTOL', re: /\baircraft\b|\baerospace\b|\bevtol\b|\baviation\b|\bsatellites?\b|\bspacecraft\b/i },
  { sector: 'Automotive', re: /electric vehicles?|\bev\b|electric (bus|buses|car|cars|van|vans|truck|trucks)|e-?bus|elektrobus|autobus(y|ów)? elektryczn|zero[- ]emission (bus|vehicle)/i },
  { sector: 'Marine, rail & off-highway', re: /\bvessels?\b|\bferr(y|ies)\b|\bships?\b|\bmarine\b|\brailway\b|\blocomotives?\b|\btrains?\b|\btrams?\b|\bmining\b|\bconstruction machinery\b/i },
  { sector: 'Robotics', re: /\brobot(s|ic|ics)?\b/i },
  { sector: 'Energy storage', re: /\benergy storage\b|\bbess\b|\bbatteriespeicher\b|\bmagazyn\w* energii\b|\bphotovoltaic\b|\bsolar\b/i },
];

// Commodity purchases that mention batteries but are not a fit.
const NOISE: Rule[] = [
  { tag: 'commodity', re: /\b(aa|aaa|9v|button cell|coin cell)\b|hearing aid|smoke (alarm|detector)|torch|stationery/i, weight: -40 },
  { tag: 'lead-acid / UPS', re: /lead[- ]acid|\bups\b|uninterruptible|starter batter|vehicle batteries? (supply|replacement)/i, weight: -30 },
  { tag: 'award notice', re: /contract (has been )?awarded|award notice/i, weight: -10 },
];

const CPV: { prefix: string; tag: string; weight: number; sector?: string }[] = [
  { prefix: '3143', tag: 'CPV electric accumulators', weight: 30 },
  { prefix: '3144', tag: 'CPV batteries', weight: 25 },
  { prefix: '3140', tag: 'CPV batteries & cells', weight: 25 },
  { prefix: '35613', tag: 'CPV UAV', weight: 20, sector: 'Drones & UAS' },
  { prefix: '347112', tag: 'CPV non-piloted aircraft', weight: 20, sector: 'Drones & UAS' },
  { prefix: '341449', tag: 'CPV electric vehicles', weight: 10, sector: 'Automotive' },
  { prefix: '71632', tag: 'CPV technical testing', weight: 10 },
  { prefix: '73', tag: 'CPV research services', weight: 5 },
];

const CELL_TRACK = /\bgigafactor\w*|\bcell manufactur\w*|\bcell production\b|\bpilot line\b|\bbattery (research|industriali[sz]ation)\b|\belectrodes?\b|\bcathodes?\b|\banodes?\b|\belectrolytes?\b|\btest(s|ing)?\b[^.\n]{0,40}\b(batter(y|ies) )?cells\b|\bbattery testing\b|\bcharacteri[sz]ation\b|\bformation equipment\b|\bsodium-?ion\b|\bsolid-?state batter\w*/i;

export function classify(input: ClassifyInput): Classification {
  const text = `${input.title}\n${input.description ?? ''}\n${input.buyer ?? ''}`;
  const tags: string[] = [];
  const reasons: string[] = [];
  let score = 0;
  let batterySignal = 0;

  for (const r of BATTERY) {
    if (r.re.test(text)) {
      batterySignal = Math.max(batterySignal, r.weight);
      tags.push(r.tag);
    }
  }
  score += batterySignal;
  if (batterySignal) reasons.push(`Mentions ${tags.join(', ')}`);
  // Several distinct battery terms (e.g. lithium + battery packs) mean batteries are the subject, not a passing mention.
  if (tags.length >= 2) score += 10;

  let cpvSector: string | undefined;
  let cpvBattery = 0;
  for (const code of input.cpv ?? []) {
    const hit = CPV.find((c) => code.startsWith(c.prefix));
    if (!hit || tags.includes(hit.tag)) continue;
    tags.push(hit.tag);
    if (hit.sector) cpvSector ??= hit.sector;
    if (hit.prefix.startsWith('314')) cpvBattery = Math.max(cpvBattery, hit.weight);
    else score += hit.weight;
  }
  // Battery CPV and battery words describe the same thing: count the stronger one, plus a little for agreement.
  if (cpvBattery) {
    score += batterySignal ? 10 : cpvBattery;
    reasons.push('Battery CPV code');
  }

  for (const r of DATA_FIT) {
    if (r.re.test(text)) {
      tags.push(r.tag);
      // Testing and modelling only matter when the notice is about batteries.
      score += batterySignal || cpvBattery ? r.weight : Math.round(r.weight / 4);
      reasons.push(`Data-platform fit: ${r.tag}`);
    }
  }

  const matched = SECTORS.filter((s) => s.re.test(text)).map((s) => s.sector);
  const sector = matched[0] ?? cpvSector ?? (batterySignal ? 'Energy storage' : 'Other');
  const intensive = new Set(['Drones & UAS', 'Defence', 'Aerospace & eVTOL']);
  const hot = [...new Set([sector, ...matched])].filter((x) => intensive.has(x));
  if (hot.length) {
    // Battery-intensive platforms: an About:Energy priority even without battery words.
    score += 15 + (hot.length > 1 ? 10 : 0);
    reasons.push(`Battery-intensive sector: ${hot.join(' + ')}`);
  }
  if (sector === 'Automotive') score += 5;

  for (const r of NOISE) {
    if (r.re.test(text)) {
      score += r.weight;
      tags.push(r.tag);
      reasons.push(`Penalty: ${r.tag}`);
    }
  }

  const drone = sector === 'Drones & UAS';
  if (!batterySignal && !cpvBattery && !drone) score = Math.min(score, KEEP_THRESHOLD - 15);

  const track: Track = CELL_TRACK.test(text) ? 'cells' : 'clients';
  return { score: Math.max(0, Math.min(100, score)), track, sector, tags, reasons };
}
