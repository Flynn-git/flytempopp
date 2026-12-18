import { describe, expect, it } from 'vitest';
import { caseMetrics, caseSummary } from '../src/lib/business';
import { accountScore, makerScore } from '../src/lib/score';
import { manufacturers } from '../src/data/manufacturers';
import { accounts } from '../src/data/accounts';
import { programmes } from '../src/data/programmes';
import { parseCsv } from '../src/views/Work';

describe('business case', () => {
  it('computes expected value, margin, customer return and payback', () => {
    const m = caseMetrics({ deal_value: 100000, probability: 40, cost_to_serve: 30000, customer_savings: 300000 });
    expect(m).toMatchObject({ expected: 40000, margin: 70000, marginPct: 70, customerRoi: 3, paybackMonths: 4 });
  });
  it('handles missing numbers', () => {
    expect(caseMetrics({}).expected).toBeNull();
    expect(caseSummary('X', { problem: 'Slow cell selection' })).toContain('## The problem');
  });
});

describe('reference data', () => {
  it('has unique ids and valid cross-references', () => {
    const ids = [...manufacturers, ...accounts].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of programmes) for (const r of p.related ?? []) expect(ids).toContain(r);
  });
  it('scores stay within 0–100 and favour pre-production UK makers', () => {
    for (const m of manufacturers) expect(makerScore(m).score).toBeLessThanOrEqual(100);
    for (const a of accounts) expect(accountScore(a).score).toBeLessThanOrEqual(100);
    const agratas = makerScore(manufacturers.find((m) => m.id === 'agratas')!).score;
    const panasonic = makerScore(manufacturers.find((m) => m.id === 'panasonic')!).score;
    expect(agratas).toBeGreaterThan(panasonic);
  });
});

describe('CSV import', () => {
  it('parses quotes, commas and newlines', () => {
    expect(parseCsv('name,org\n"Doe, Jane","A ""B"""\r\nSam,C\n')).toEqual([['name', 'org'], ['Doe, Jane', 'A "B"'], ['Sam', 'C']]);
  });
});
