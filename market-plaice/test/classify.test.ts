import { describe, expect, it } from 'vitest';
import { classify, KEEP_THRESHOLD } from '../shared/classify';

const c = (title: string, description = '', cpv: string[] = []) => classify({ title, description, cpv });

describe('classify', () => {
  it('ranks battery cell testing at the top of the cell track', () => {
    const r = c('Experimental Safety Testing of Na-ion Battery Cells', '', ['71632000']);
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.track).toBe('cells');
  });

  it('does not read "demolition" as lithium (litio) or a nursing council as NMC', () => {
    expect(c('Housing scheme', 'Demolition of existing buildings and site clearance').score).toBeLessThan(KEEP_THRESHOLD);
    expect(c('IT managed service', "To inform the NMC's planning for a procurement").score).toBeLessThan(KEEP_THRESHOLD);
  });

  it('ignores "des" in French text and "ship" inside other words', () => {
    const r = c('Fourniture des matériels', 'Partnership and ownership of the scheme');
    expect(r.sector).not.toBe('Defence');
    expect(r.sector).not.toBe('Marine, rail & off-highway');
  });

  it('keeps defence drone batteries in the client track with a high score', () => {
    const r = c('Lithium-ion batteries for small UAS', 'Supply to the armed forces of rechargeable lithium battery packs for drones');
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.sector).toBe('Drones & UAS');
    expect(r.track).toBe('clients');
  });

  it('keeps a plain drone purchase but ranks it below battery notices', () => {
    const drone = c('Unmanned aerial vehicles for emergency services', '', ['35613000']);
    expect(drone.score).toBeGreaterThanOrEqual(KEEP_THRESHOLD);
    expect(drone.score).toBeLessThan(c('Lithium-ion battery packs for UAV').score);
  });

  it('penalises commodity batteries', () => {
    expect(c('Supply of AA and AAA batteries', 'Batteries for smoke alarms').score).toBeLessThan(KEEP_THRESHOLD);
  });

  it('recognises battery words in other EU languages', () => {
    expect(c('Dostawa magazynu energii', 'Budowa magazynów energii elektrycznej').tags).toContain('battery storage');
    expect(c('Lieferung von Batteriezellen').tags).toContain('battery cells');
  });
});
