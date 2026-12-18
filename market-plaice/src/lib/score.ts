import type { Account, Manufacturer, Sector } from '../data/types';

// Early-integration score for a cell maker: how open the window is to get in before designs and
// customer validation lock. Transparent on purpose: every point has a reason the UI shows.
export function makerScore(m: Manufacturer, year = new Date().getFullYear()): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const upcoming = m.plants.filter((p) => (p.status === 'Planned' || p.status === 'Construction') && (p.sop ?? year + 1) >= year);
  const ramping = m.plants.filter((p) => p.status === 'Ramping');
  if (upcoming.length) {
    score += Math.min(40, 20 + upcoming.length * 10);
    reasons.push(`${upcoming.length} site${upcoming.length > 1 ? 's' : ''} pre-production`);
  }
  if (ramping.length) {
    score += Math.min(20, ramping.length * 8);
    reasons.push(`${ramping.length} site${ramping.length > 1 ? 's' : ''} ramping`);
  }
  const tierPts: Record<Manufacturer['tier'], number> = { 'Next-gen chemistry': 25, Challenger: 20, 'Defence & high-power': 20, 'Tier-1 incumbent': 10 };
  score += tierPts[m.tier];
  reasons.push(m.tier === 'Tier-1 incumbent' ? 'Incumbent: harder to influence' : `${m.tier}: needs customers and data`);
  if (m.plants.some((p) => p.region === 'UK')) {
    score += 15;
    reasons.push('UK site: close to About:Energy');
  } else if (m.plants.some((p) => p.region === 'Europe')) {
    score += 8;
    reasons.push('European site');
  }
  return { score: Math.min(100, score), reasons };
}

const SECTOR_PTS: Partial<Record<Sector, number>> = {
  'Drones & UAS': 25, 'Aerospace & eVTOL': 25, Defence: 22, Automotive: 20, Robotics: 18, 'Energy storage': 12, Motorsport: 15, 'Marine, rail & off-highway': 10,
};

export function accountScore(a: Account): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const heat = a.heat * 22;
  reasons.push(a.heat === 3 ? 'Buying now: new platform or cell selection' : a.heat === 2 ? 'Active battery need' : 'Watch');
  const s = SECTOR_PTS[a.sector] ?? 10;
  reasons.push(`${a.sector}: ${s >= 22 ? 'performance-critical batteries' : 'battery-dependent'}`);
  const uk = a.region === 'UK' ? 9 : 0;
  if (uk) reasons.push('UK-based');
  return { score: Math.min(100, heat + s + uk), reasons };
}
