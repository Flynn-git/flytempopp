import { describe, expect, it } from 'vitest';
import { fqdn, setupEmail } from '../scripts/setup-email';

const env = { RESEND_API_KEY: 're_x', CLOUDFLARE_API_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acc' };
const RECORDS = [
  { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=MIGf', status: 'not_started' },
  { record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.eu-west-1.amazonses.com', priority: 10, status: 'not_started' },
  { record: 'SPF', name: 'send', type: 'TXT', value: 'v=spf1 include:amazonses.com ~all', status: 'not_started' },
];

function fake(opts: { existingDomain?: boolean; dnsWrite?: boolean; existing?: Record<string, string> } = {}) {
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url === 'https://api.resend.com/domains' && method === 'GET') return ok({ data: opts.existingDomain ? [{ id: 'd1', name: 'flyworld.me', status: 'pending' }] : [] });
    if (url === 'https://api.resend.com/domains' && method === 'POST') return ok({ id: 'd1' });
    if (url === 'https://api.resend.com/domains/d1') return ok({ status: calls.some((c) => c.url.endsWith('/verify')) ? 'pending' : 'not_started', records: RECORDS });
    if (url.endsWith('/verify')) return ok({});
    if (url.includes('/zones?name=flyworld.me')) return ok({ success: true, result: [{ id: 'z1' }] });
    if (url.includes('/dns_records?')) {
      const key = `${new URL(url).searchParams.get('type')} ${new URL(url).searchParams.get('name')}`;
      const v = opts.existing?.[key];
      return ok({ success: true, result: v ? [{ id: 'r', content: v }] : [] });
    }
    if (url.endsWith('/dns_records') && method === 'POST') {
      return opts.dnsWrite === false
        ? new Response(JSON.stringify({ success: false, errors: [{ message: 'Authentication error' }] }), { status: 403 })
        : ok({ success: true, result: {} });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe('digest email setup', () => {
  it('registers the domain in the EU, adds its DNS records and asks Resend to verify', async () => {
    const { f, calls } = fake();
    const r = await setupEmail('flyworld.me', env, f);
    expect(calls.find((c) => c.method === 'POST' && c.url === 'https://api.resend.com/domains')!.body).toEqual({ name: 'flyworld.me', region: 'eu-west-1' });
    expect(r.added).toEqual(['TXT resend._domainkey.flyworld.me', 'MX send.flyworld.me', 'TXT send.flyworld.me']);
    const mx = calls.find((c) => c.method === 'POST' && c.url.endsWith('/dns_records') && c.body!.type === 'MX')!.body!;
    expect(mx).toMatchObject({ name: 'send.flyworld.me', priority: 10, proxied: false });
    expect(calls.some((c) => c.url.endsWith('/domains/d1/verify'))).toBe(true);
    expect(r.manual).toEqual([]);
  });

  it('reuses the domain, skips records already in place and never overwrites others', async () => {
    const { f, calls } = fake({ existingDomain: true, existing: { 'TXT resend._domainkey.flyworld.me': '"p=MIGf"', 'MX send.flyworld.me': 'mx.other.example' } });
    const r = await setupEmail('flyworld.me', env, f);
    expect(calls.filter((c) => c.method === 'POST' && c.url === 'https://api.resend.com/domains')).toHaveLength(0);
    expect(r.added).toEqual(['TXT send.flyworld.me']);
    expect(r.manual.map((m) => m.type)).toEqual(['MX']);
  });

  it('lists the records to add by hand when the token cannot edit DNS', async () => {
    const { f } = fake({ dnsWrite: false });
    const r = await setupEmail('flyworld.me', env, f);
    expect(r.added).toEqual([]);
    expect(r.manual).toHaveLength(3);
    expect(r.notes.join(' ')).toMatch(/DNS Edit/);
  });

  it('explains a key without domain permission', async () => {
    const f = (async () => new Response(JSON.stringify({ message: 'restricted' }), { status: 401 })) as unknown as typeof fetch;
    await expect(setupEmail('flyworld.me', env, f)).rejects.toThrow(/Full access/);
  });

  it('builds full DNS names', () => {
    expect(fqdn('send', 'flyworld.me')).toBe('send.flyworld.me');
    expect(fqdn('@', 'flyworld.me')).toBe('flyworld.me');
    expect(fqdn('send.flyworld.me', 'flyworld.me')).toBe('send.flyworld.me');
  });
});
