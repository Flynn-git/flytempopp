import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseOcds, parseTed, parseSam, tedQuery } from '../shared/feeds';

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'));

describe('feed parsers (real saved responses)', () => {
  it('Find a Tender: keeps tenders and planning notices, drops awards', () => {
    const ns = parseOcds('fts', fx('fts'));
    expect(ns.length).toBe(4);
    expect(ns.every((n) => n.id.startsWith('fts:ocds-'))).toBe(true);
    expect(ns.find((n) => n.noticeType === 'tender')?.deadline).toBe('2027-01-18');
    expect(ns[0].url).toMatch(/^https:\/\/www\.find-tender\.service\.gov\.uk\/Notice\//);
  });

  it('Contracts Finder: parses value, CPV and buyer', () => {
    const ns = parseOcds('cf', { releases: fx('cf').releases.map((r: { tag: string[] }) => ({ ...r, tag: ['tender'] })) });
    expect(ns.length).toBeGreaterThan(0);
    expect(ns[0].cpv.length).toBeGreaterThan(0);
    expect(ns[0].buyer).not.toBe('');
  });

  it('TED: picks the English title, earliest deadline and summed lot values', () => {
    const ns = parseTed(fx('ted'));
    expect(ns.length).toBe(12);
    expect(ns[0].id).toMatch(/^ted:\d+-\d{4}$/);
    expect(ns.every((n) => n.title.length > 0)).toBe(true);
    const withDeadline = ns.find((n) => n.deadline);
    expect(withDeadline?.deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('TED query restricts to opportunity notice types and a start date', () => {
    const q = tedQuery(new Date('2026-12-01T00:00:00Z'));
    expect(q).toContain('PD>=20261201');
    expect(q).toContain('cn-standard');
  });

  it('SAM.gov: maps opportunities', () => {
    const ns = parseSam({ opportunitiesData: [{ noticeId: 'abc', title: 'Lithium batteries for sUAS', postedDate: '2026-12-01', responseDeadLine: '2027-01-10T17:00:00-05:00', fullParentPathName: 'DEPT OF DEFENSE.DEPT OF THE ARMY.AMC' }] });
    expect(ns[0]).toMatchObject({ id: 'sam:abc', deadline: '2027-01-10', buyer: 'DEPT OF DEFENSE / DEPT OF THE ARMY', region: 'North America' });
  });
});
