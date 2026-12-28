import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { finalScore, fundingScore, jobSignals, momentum, parseGtr, parseRss, titleCase } from '../shared/signals';
import { parseGrants } from '../shared/feeds';
import { classify, KEEP_THRESHOLD } from '../shared/classify';
import { accountToRecord, makerToRecord, orgMatcher, recordToAccount, recordToMaker, seedRecords } from '../shared/orgs';
import { accounts } from '../shared/data/accounts';
import { manufacturers } from '../shared/data/manufacturers';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const match = orgMatcher(seedRecords());

describe('organisation records', () => {
  it('round-trips the curated seed lists without losing fields', () => {
    const m = manufacturers.find((x) => x.id === 'agratas')!;
    const back = recordToMaker(makerToRecord(m));
    expect({ ...back, meta: undefined }).toEqual({ ...m, meta: undefined });
    const a = accounts.find((x) => x.id === 'anduril')!;
    const acc = recordToAccount(accountToRecord(a));
    expect({ ...acc, meta: undefined }).toEqual({ ...a, meta: undefined });
    expect(acc.meta?.jobs).toEqual({ ats: 'greenhouse', board: 'andurilindustries' });
  });

  it('gives every seed organisation a unique id', () => {
    const ids = seedRecords().map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('organisation matcher', () => {
  it('finds companies by name and alias, as whole words', () => {
    expect(match('Nio to use 46-millimetre CATL cells from 2028 onwards')).toEqual(['catl']);
    expect(match('NeoVolta signs 9GWh supply agreement with US SK On subsidiary')).toContain('skon');
    expect(match('Agratas begins trial production in Somerset')).toContain('agratas');
    expect(match('LGES shifts Arizona line to ESS')).toContain('lges');
  });

  it('ignores ordinary words and places that share a name', () => {
    expect(match('An ion exchange membrane for water treatment')).toEqual([]);
    expect(match('Stark contrast between EV and hybrid sales')).toEqual([]);
    expect(match('Sunderland council approves new bus depot')).toEqual([]);
    expect(match('The figure shows rising demand')).toEqual([]);
    // Ambiguous names still match when followed by a company cue.
    expect(match('Stark Defence unveils new loitering munition')).toContain('stark');
  });
});

describe('news (RSS)', () => {
  const items = [...parseRss('electrive', fx('electrive.xml')), ...parseRss('esn', fx('esn.xml'))];

  it('parses titles, links, dates and categories', () => {
    expect(items.length).toBeGreaterThan(30);
    const nio = items.find((s) => s.title.includes('CATL cells'))!;
    expect(nio.url).toMatch(/^https:\/\/www\.electrive\.com\//);
    expect(nio.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(nio.summary).not.toMatch(/<|CDATA/);
  });

  it('keeps news about tracked organisations and strong battery market news, drops the rest', () => {
    const kept = items.map((s) => ({ s, f: finalScore(s, match(`${s.title} ${s.summary}`).length) })).filter((x) => x.f != null);
    const titles = kept.map((x) => x.s.title);
    expect(titles.some((t) => t.includes('CATL cells'))).toBe(true);
    expect(titles.some((t) => t.includes('Verkor'))).toBe(true);
    expect(titles.some((t) => /hydrogen intercity bus/.test(t))).toBe(false);
    expect(kept.length).toBeLessThan(items.length);
  });
});

describe('funding (UKRI)', () => {
  const awards = parseGtr(JSON.parse(fx('ukri.json')));

  it('parses awards with recipient, value and link, and skips About:Energy’s own', () => {
    const inition = awards.find((a) => a.orgHint === 'Inition Energy Ltd')!;
    expect(inition).toMatchObject({ kind: 'funding', currency: 'GBP', value: 778682 });
    expect(inition.url).toMatch(/^https:\/\/gtr\.ukri\.org\/find-research-and-innovation\/project\//);
    expect(awards.some((a) => /about.?energy/i.test(a.orgHint))).toBe(false);
  });

  it('scores battery data and modelling work above materials recycling, and drops non-battery awards', () => {
    expect(fundingScore('AI-Powered Battery Data Diagnostics', 'Deeppsi Ltd')).toBeGreaterThan(fundingScore('Scale-up of recycled battery materials', 'Altilium Metals Ltd'));
    expect(fundingScore('Precision Farming data for better N decisions', 'Ix Limited')).toBe(0);
    expect(fundingScore('Predictive modelling of battery ageing', 'University of Warwick')).toBeLessThan(fundingScore('Predictive modelling of battery ageing', 'Warwick Battery Ltd'));
    const kept = awards.filter((a) => finalScore(a, 0) != null);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(awards.length);
  });

  it('title-cases shouty company names', () => {
    expect(titleCase('INITION ENERGY LTD')).toBe('Inition Energy Ltd');
    expect(titleCase('Ricardo UK Limited')).toBe('Ricardo UK Limited');
  });
});

describe('hiring (job boards)', () => {
  it('keeps battery roles from each job board format and ranks modelling and test roles highest', () => {
    const gh = jobSignals('factorial', 'Factorial Energy', 'greenhouse', JSON.parse(fx('greenhouse.json')));
    expect(gh.map((s) => s.title)).toContain('Factorial Energy is hiring: Cell Test Engineer');
    expect(gh.find((s) => s.title.includes('Cell Test Engineer'))!.baseScore).toBeGreaterThan(gh.find((s) => s.title.includes('Product Development'))!.baseScore);
    expect(gh.every((s) => s.orgIds?.[0] === 'factorial')).toBe(true);
    const lv = jobSignals('verkor', 'Verkor', 'lever', JSON.parse(fx('lever.json')));
    expect(lv.some((s) => /Battery Pack Architect/.test(s.title))).toBe(true);
    expect(lv.some((s) => /Logistique/.test(s.title))).toBe(false);
    const ab = jobSignals('skydio', 'Skydio', 'ashby', JSON.parse(fx('ashby.json')));
    expect(ab.map((s) => s.title)).toContain('Skydio is hiring: Battery Test Technician');
    expect(ab.every((s) => /^https:\/\/jobs\.ashbyhq\.com\//.test(s.url))).toBe(true);
  });
});

describe('grants.gov funding calls', () => {
  it('judges relevance on the title, so broad research announcements are dropped', () => {
    const calls = parseGrants(JSON.parse(fx('grants.json')));
    expect(calls.length).toBeGreaterThan(10);
    expect(calls[0].url).toMatch(/^https:\/\/www\.grants\.gov\/search-results-detail\//);
    const kept = calls.filter((n) => classify(n).score >= KEEP_THRESHOLD);
    expect(kept.length).toBeLessThan(3);
  });
});

describe('momentum', () => {
  it('rewards recent funding and hiring over old news', () => {
    const now = Date.parse('2026-12-28');
    const fresh = momentum([{ kind: 'funding', score: 70, published_at: '2026-12-20' }, { kind: 'hiring', score: 80, published_at: '2026-12-10' }], now);
    const stale = momentum([{ kind: 'news', score: 50, published_at: '2026-09-01' }], now);
    expect(fresh).toBeGreaterThan(30);
    expect(stale).toBeLessThan(5);
    expect(momentum([], now)).toBe(0);
  });
});
