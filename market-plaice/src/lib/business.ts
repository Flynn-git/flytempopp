import type { BusinessCase } from './api';
import { fmtMoney } from './format';

export interface CaseMetrics {
  expected: number | null;
  margin: number | null;
  marginPct: number | null;
  customerRoi: number | null;
  paybackMonths: number | null;
  completeness: number;
}

const FIELDS: (keyof BusinessCase)[] = ['problem', 'why_now', 'solution', 'benefits', 'deal_value', 'probability', 'decision_makers', 'risks', 'success_criteria', 'timeline'];

export function caseMetrics(c: Partial<BusinessCase>): CaseMetrics {
  const v = c.deal_value ?? null;
  const p = c.probability ?? null;
  const cost = c.cost_to_serve ?? null;
  const save = c.customer_savings ?? null;
  const filled = FIELDS.filter((f) => {
    const x = c[f];
    return typeof x === 'number' ? Number.isFinite(x) : typeof x === 'string' && x.trim().length > 0;
  }).length;
  return {
    expected: v != null && p != null ? (v * p) / 100 : null,
    margin: v != null && cost != null ? v - cost : null,
    marginPct: v && cost != null ? ((v - cost) / v) * 100 : null,
    customerRoi: v && save != null ? save / v : null,
    paybackMonths: v != null && save ? (v / save) * 12 : null,
    completeness: Math.round((filled / FIELDS.length) * 100),
  };
}

export function caseSummary(title: string, c: Partial<BusinessCase>): string {
  const m = caseMetrics(c);
  const cur = c.currency || 'GBP';
  const sec = (h: string, t?: string | null) => (t && t.trim() ? `\n## ${h}\n${t.trim()}\n` : '');
  return [
    `# Business case: ${title}`,
    `Status: ${c.status ?? 'Draft'} · Annual value ${fmtMoney(c.deal_value, cur)} · Win probability ${c.probability ?? '—'}% · Expected value ${fmtMoney(m.expected, cur)}`,
    sec('The problem', c.problem),
    sec('Why now', c.why_now),
    sec('What we provide', c.solution),
    sec('Benefits', c.benefits),
    `\n## Economics\n- Annual contract value: ${fmtMoney(c.deal_value, cur)}\n- Cost to serve: ${fmtMoney(c.cost_to_serve, cur)}${m.marginPct != null ? ` (margin ${m.marginPct.toFixed(0)}%)` : ''}\n- Customer saving or gain per year: ${fmtMoney(c.customer_savings, cur)}${m.customerRoi != null ? ` (${m.customerRoi.toFixed(1)}× return; payback ${m.paybackMonths?.toFixed(1)} months)` : ''}\n`,
    sec('Decision-makers', c.decision_makers),
    sec('Competition', c.competitors),
    sec('Risks', c.risks),
    sec('Success criteria', c.success_criteria),
    sec('Timeline', c.timeline),
  ].join('\n').replace(/\n{3,}/g, '\n\n');
}
