// The weekly digest: one structure, rendered three ways (the app's React view, an HTML email, chat text).
import type { SignalKind } from './signals';

export interface DigestOrg { id: string; name: string; kind: 'maker' | 'account'; momentum: number; prev: number; signals: number; owner: string; priority: string | null }
export interface DigestSignal { id: string; kind: SignalKind; title: string; url: string; score: number; published_at: string | null; orgs: { id: string; name: string }[]; summary: string }
export interface DigestLead { name: string; title: string; awards: number; total: number }
export interface DigestTender { id: string; title: string; url: string; buyer: string; score: number; deadline: string | null; sector: string; status: string }
export interface DigestStep { id: string; title: string; owner: string; stage: string; next_step: string; next_date: string; overdue: boolean; ref: string; kind: string }
export interface DigestMove { id: string; title: string; from: string; to: string; at: string }

export interface Digest {
  id: string;
  period_start: string; // YYYY-MM-DD
  period_end: string;
  headline: string;
  rising: DigestOrg[];
  signals: DigestSignal[];
  leads: DigestLead[];
  tenders: DigestTender[];
  deadlines: DigestTender[];
  steps: DigestStep[];
  moves: DigestMove[];
  team: { orgs: number; contacts: number; activities: number; notes: number };
  feedIssues: { feed: string; error: string; at: string }[];
}

export const KIND_WORD: Record<SignalKind, string> = { news: 'News', funding: 'Funding', hiring: 'Hiring', tender: 'Tender', note: 'Team note' };

/** ISO-8601 week id, e.g. 2026-W53. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - start.getTime()) / 864e5 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function headline(d: Omit<Digest, 'headline'>): string {
  const parts: string[] = [];
  const heating = d.rising.filter((o) => o.momentum > o.prev).length;
  if (heating) parts.push(`${plural(heating, 'organisation')} heating up`);
  if (d.signals.length) parts.push(plural(d.signals.length, 'new signal'));
  if (d.leads.length) parts.push(plural(d.leads.length, 'new lead'));
  if (d.tenders.length) parts.push(plural(d.tenders.length, 'new tender'));
  if (d.deadlines.length) parts.push(`${plural(d.deadlines.length, 'deadline')} in 14 days`);
  const overdue = d.steps.filter((s) => s.overdue).length;
  if (overdue) parts.push(`${plural(overdue, 'next step')} overdue`);
  return parts.length ? parts.join(' · ') : 'A quiet week: nothing new above the relevance threshold';
}

export const fmtDay = (iso: string | null | undefined) => {
  if (!iso) return '';
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? '' : 'Z'));
  return Number.isNaN(t) ? iso : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

const money = (v: number) => (v >= 1e6 ? `£${(v / 1e6).toFixed(1)}m` : v >= 1e3 ? `£${Math.round(v / 1e3)}k` : `£${Math.round(v)}`);

// ---------------------------------------------------------------- chat (Slack, Google Chat: <url|text> links)

const chatEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const chatLink = (url: string, text: string) => (url ? `<${url}|${chatEsc(text).replace(/\|/g, '/')}>` : chatEsc(text));

export function digestText(d: Digest, base: string): string {
  const L: string[] = [];
  const app = (hash: string) => `${base}/#${hash}`;
  L.push(`*market:plaice weekly digest* · ${fmtDay(d.period_start)} to ${fmtDay(d.period_end)}`);
  L.push(d.headline);
  if (d.rising.length) {
    L.push('', '*Why now: heating up*');
    for (const o of d.rising.slice(0, 6)) L.push(`• ${chatLink(app(`org-${o.id}`), o.name)}: ${o.momentum}${o.momentum > o.prev ? ` (up from ${o.prev})` : ''}${o.owner ? ` · ${chatEsc(o.owner)}` : ' · no owner'}`);
  }
  if (d.signals.length) {
    L.push('', '*Top signals*');
    for (const s of d.signals.slice(0, 8)) L.push(`• ${KIND_WORD[s.kind]}: ${chatLink(s.url, s.title)}${s.orgs.length ? ` (${s.orgs.map((o) => chatEsc(o.name)).join(', ')})` : ''}`);
  }
  if (d.leads.length) {
    L.push('', `*New leads from funding* (${chatLink(app('leads'), 'review')})`);
    for (const l of d.leads.slice(0, 5)) L.push(`• ${chatEsc(l.name)}: ${chatEsc(l.title)}${l.total ? ` · ${money(l.total)}` : ''}`);
  }
  if (d.tenders.length) {
    L.push('', '*New tenders*');
    for (const t of d.tenders.slice(0, 6)) L.push(`• ${chatLink(t.url, t.title)} · ${chatEsc(t.buyer)}${t.deadline ? ` · closes ${fmtDay(t.deadline)}` : ''}`);
  }
  if (d.deadlines.length) {
    L.push('', '*Closing in the next 14 days*');
    for (const t of d.deadlines.slice(0, 6)) L.push(`• ${fmtDay(t.deadline)}: ${chatLink(t.url, t.title)}${t.status === 'shortlisted' ? ' (shortlisted)' : ''}`);
  }
  if (d.steps.length) {
    L.push('', '*Next steps due*');
    for (const s of d.steps.slice(0, 8)) L.push(`• ${s.overdue ? 'OVERDUE ' : ''}${fmtDay(s.next_date)} · ${chatEsc(s.owner || 'unassigned')}: ${chatEsc(s.next_step || 'next step')} (${chatEsc(s.title)})`);
  }
  if (d.moves.length) {
    L.push('', '*Pipeline moves*');
    for (const m of d.moves.slice(0, 8)) L.push(`• ${chatEsc(m.title)}: ${chatEsc(m.from)} → ${chatEsc(m.to)}`);
  }
  if (d.feedIssues.length) L.push('', `_Feed problems: ${d.feedIssues.map((f) => chatEsc(f.feed)).join(', ')}_`);
  L.push('', chatLink(app(`digest-${d.id}`), 'Open the full digest'));
  return L.join('\n');
}

// ---------------------------------------------------------------- HTML email (inline styles, everything escaped)

const h = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const a = (url: string, text: string) => (/^https?:\/\//.test(url) ? `<a href="${h(url)}" style="color:#111">${h(text)}</a>` : h(text));

function section(title: string, rows: string[], more?: string): string {
  if (!rows.length) return '';
  return `<h2 style="font-size:16px;margin:24px 0 8px;border-bottom:3px solid #ffe600;padding-bottom:4px">${h(title)}</h2>
<ul style="margin:0;padding-left:18px;line-height:1.5">${rows.map((r) => `<li style="margin:0 0 6px">${r}</li>`).join('')}</ul>${more ?? ''}`;
}

const small = (s: string) => `<br><span style="color:#5d5d58;font-size:13px">${s}</span>`;

export function digestHtml(d: Digest, base: string): string {
  const app = (hash: string) => `${base}/#${hash}`;
  const body = [
    section('Why now: heating up', d.rising.slice(0, 8).map((o) =>
      `${a(app(`org-${o.id}`), o.name)} <b>${o.momentum}</b>${o.momentum > o.prev ? ` <span style="color:#1f6b3a">▲ from ${o.prev}</span>` : ''}${small(`${plural(o.signals, 'signal')} this week · ${o.owner ? h(o.owner) : 'no owner yet'}${o.priority ? ` · priority ${h(o.priority)}` : ''}`)}`)),
    section('Top signals', d.signals.slice(0, 12).map((s) =>
      `<b>${KIND_WORD[s.kind]}</b> ${a(s.url, s.title)}${small(`${s.orgs.map((o) => a(app(`org-${o.id}`), o.name)).join(', ')}${s.published_at ? ` · ${fmtDay(s.published_at)}` : ''}`)}`)),
    section('New leads from UK funding', d.leads.slice(0, 8).map((l) => `<b>${h(l.name)}</b>: ${h(l.title)}${small(`${plural(l.awards, 'award')}${l.total ? ` · ${money(l.total)}` : ''}`)}`), `<p style="margin:6px 0 0">${a(app('leads'), 'Review leads →')}</p>`),
    section('New tenders', d.tenders.slice(0, 10).map((t) => `${a(t.url, t.title)} <b>${t.score}</b>${small(`${h(t.buyer)} · ${h(t.sector)}${t.deadline ? ` · closes ${fmtDay(t.deadline)}` : ''}`)}`)),
    section('Closing in the next 14 days', d.deadlines.slice(0, 10).map((t) => `<b>${fmtDay(t.deadline)}</b> ${a(t.url, t.title)}${t.status === 'shortlisted' ? ' (shortlisted)' : ''}${small(h(t.buyer))}`)),
    section('Next steps due', d.steps.slice(0, 12).map((s) => `${s.overdue ? '<b style="color:#a23b00">Overdue</b> ' : ''}${fmtDay(s.next_date)} · <b>${h(s.owner || 'unassigned')}</b>: ${h(s.next_step || 'next step')}${small(`${a(app(s.kind === 'notice' ? 'pipeline' : `org-${s.ref}`), s.title)} · ${h(s.stage)}`)}`)),
    section('Pipeline moves', d.moves.slice(0, 10).map((m) => `${h(m.title)}: ${h(m.from)} → <b>${h(m.to)}</b>`)),
  ].join('');
  const team = d.team;
  const teamLine = [team.orgs && plural(team.orgs, 'organisation') + ' added', team.contacts && plural(team.contacts, 'contact') + ' added', team.activities && plural(team.activities, 'activity', 'activities') + ' logged', team.notes && plural(team.notes, 'intel note') + ' logged'].filter(Boolean).join(' · ');
  return `<!DOCTYPE html><html><body style="margin:0;background:#f1f1ee">
<div style="max-width:640px;margin:0 auto;background:#fff;padding:24px;font:15px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#111">
<p style="margin:0;font-weight:700;font-size:18px">market<span style="color:#d4bf00">:</span>plaice</p>
<h1 style="font-size:22px;margin:8px 0 4px">Weekly digest, ${h(fmtDay(d.period_start))} to ${h(fmtDay(d.period_end))}</h1>
<p style="margin:0 0 8px;color:#5d5d58">${h(d.headline)}</p>
${body}
${teamLine ? `<p style="margin:24px 0 0;color:#5d5d58;font-size:13px">Team this week: ${h(teamLine)}.</p>` : ''}
${d.feedIssues.length ? `<p style="margin:8px 0 0;color:#a23b00;font-size:13px">Feed problems: ${h(d.feedIssues.map((f) => `${f.feed} (${f.error})`).join('; '))}</p>` : ''}
<p style="margin:24px 0 0">${a(app(`digest-${d.id}`), 'Open in market:plaice →')}</p>
<p style="margin:16px 0 0;color:#5d5d58;font-size:12px">Internal to About:Energy. Sources link to their publishers; verify before acting.</p>
</div></body></html>`;
}
