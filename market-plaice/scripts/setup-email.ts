// Sets up digest email for market:plaice: registers the sending domain with Resend (EU region),
// adds the DNS records it needs to the domain's Cloudflare zone, and asks Resend to verify them.
// Run by deploy-ci.sh when RESEND_API_KEY is set; safe to run repeatedly. Never prints secrets.
//
//   node --experimental-strip-types scripts/setup-email.ts <domain>
//
// Needs RESEND_API_KEY (a Full access key, so it can manage domains), CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID. If the token cannot edit DNS, it prints the records to add by hand.

type Fetch = typeof fetch;
export interface ResendRecord { record: string; name: string; type: string; value: string; priority?: number; status?: string; ttl?: string }
export interface EmailSetupResult { domain: string; status: string; added: string[]; manual: ResendRecord[]; notes: string[] }

const RESEND = 'https://api.resend.com';
const CF = 'https://api.cloudflare.com/client/v4';

async function call<T>(f: Fetch, url: string, key: string, init: RequestInit = {}): Promise<T> {
  const res = await f(url, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text.slice(0, 200) };
  }
  if (!res.ok || (body as { success?: boolean }).success === false) {
    const b = body as { message?: string; errors?: { message?: string }[] };
    throw new Error(`${new URL(url).host} ${res.status}: ${b.message ?? b.errors?.map((e) => e.message).join('; ') ?? text.slice(0, 200)}`);
  }
  return body as T;
}

/** Resend gives names relative to the domain ("send", "resend._domainkey"); Cloudflare wants them in full. */
export const fqdn = (name: string, domain: string) => (!name || name === '@' ? domain : name.endsWith(domain) ? name : `${name}.${domain}`);

export async function setupEmail(domain: string, env: { RESEND_API_KEY: string; CLOUDFLARE_API_TOKEN: string; CLOUDFLARE_ACCOUNT_ID: string }, f: Fetch = fetch): Promise<EmailSetupResult> {
  const out: EmailSetupResult = { domain, status: 'unknown', added: [], manual: [], notes: [] };
  const rk = env.RESEND_API_KEY;

  // 1. The domain in Resend: reuse it, or create it in the EU region (data stays in the EU).
  let list: { data?: { id: string; name: string; status: string }[] };
  try {
    list = await call(f, `${RESEND}/domains`, rk);
  } catch (e) {
    if (/401|403/.test((e as Error).message)) {
      throw new Error('Resend refused the API key. Create a key with "Full access" permission (needed to set up the domain) and save it as the RESEND_API_KEY secret.');
    }
    throw e;
  }
  let id = list.data?.find((d) => d.name === domain)?.id;
  if (!id) {
    const made = await call<{ id: string }>(f, `${RESEND}/domains`, rk, { method: 'POST', body: JSON.stringify({ name: domain, region: 'eu-west-1' }) });
    id = made.id;
    out.notes.push(`Registered ${domain} with Resend (EU region).`);
  }
  const dom = await call<{ status: string; records: ResendRecord[] }>(f, `${RESEND}/domains/${id}`, rk);
  out.status = dom.status;
  const pending = (dom.records ?? []).filter((r) => r.status !== 'verified');
  if (dom.status === 'verified' || !pending.length) {
    out.status = 'verified';
    return out;
  }

  // 2. The DNS records, in the Cloudflare zone for the domain (or its parent).
  let zoneId = '';
  try {
    const parts = domain.split('.');
    for (let i = 0; i < parts.length - 1 && !zoneId; i++) {
      const z = await call<{ result: { id: string }[] }>(f, `${CF}/zones?name=${parts.slice(i).join('.')}&account.id=${env.CLOUDFLARE_ACCOUNT_ID}`, env.CLOUDFLARE_API_TOKEN);
      zoneId = z.result[0]?.id ?? '';
    }
  } catch (e) {
    out.notes.push(`Could not look up the Cloudflare zone (${(e as Error).message}).`);
  }
  for (const r of pending) {
    if (!zoneId) {
      out.manual.push(r);
      continue;
    }
    const name = fqdn(r.name, domain);
    try {
      const existing = await call<{ result: { id: string; content: string }[] }>(f, `${CF}/zones/${zoneId}/dns_records?type=${r.type}&name=${encodeURIComponent(name)}`, env.CLOUDFLARE_API_TOKEN);
      const same = existing.result.some((x) => x.content.replace(/^"|"$/g, '') === r.value);
      if (same) continue;
      // Never overwrite: an SPF or MX record already at this name belongs to something else.
      if (existing.result.length && r.type !== 'TXT') {
        out.manual.push(r);
        out.notes.push(`${r.type} ${name} already exists with another value: left unchanged.`);
        continue;
      }
      if (existing.result.length && /^v=spf1/i.test(r.value) && existing.result.some((x) => /v=spf1/i.test(x.content))) {
        out.manual.push(r);
        out.notes.push(`${name} already has an SPF record: merge Resend's include into it by hand.`);
        continue;
      }
      await call(f, `${CF}/zones/${zoneId}/dns_records`, env.CLOUDFLARE_API_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ type: r.type, name, content: r.value, ttl: 1, proxied: false, ...(r.type === 'MX' ? { priority: r.priority ?? 10 } : {}), comment: 'market:plaice digest email (Resend)' }),
      });
      out.added.push(`${r.type} ${name}`);
    } catch (e) {
      out.manual.push(r);
      if (!out.notes.some((n) => n.startsWith('Cloudflare would not')))
        out.notes.push(`Cloudflare would not add DNS records (${(e as Error).message}). Give the token Zone: DNS Edit for ${domain}, or add the records below by hand.`);
    }
  }

  // 3. Ask Resend to check. Verification usually completes within minutes of the records existing.
  try {
    await call(f, `${RESEND}/domains/${id}/verify`, rk, { method: 'POST' });
    const after = await call<{ status: string }>(f, `${RESEND}/domains/${id}`, rk);
    out.status = after.status;
  } catch (e) {
    out.notes.push(`Verification request failed (${(e as Error).message}); Resend retries on its own.`);
  }
  return out;
}

// CLI: prints GitHub Actions annotations and exits 0, so email problems never block a deploy.
if (import.meta.url === `file://${process.argv[1]}`) {
  const domain = process.argv[2];
  const env = process.env as Record<string, string>;
  try {
    const r = await setupEmail(domain, { RESEND_API_KEY: env.RESEND_API_KEY, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID });
    for (const n of r.notes) console.log(`::notice::${n}`);
    if (r.added.length) console.log(`::notice::Added DNS records for digest email: ${r.added.join(', ')}`);
    if (r.manual.length) {
      console.log(`::warning::Add these DNS records for ${domain} in Cloudflare (DNS → Records, proxy off), then re-run this workflow:`);
      for (const m of r.manual) console.log(`::warning::${m.type}  ${fqdn(m.name, domain)}  ${m.type === 'MX' ? `${m.priority ?? 10} ` : ''}${m.value}`);
    }
    console.log(r.status === 'verified' ? `Digest email: ${domain} is verified with Resend.` : `::notice::Digest email: ${domain} is "${r.status}" in Resend. Emails start once it is verified (usually minutes after the DNS records exist).`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) {
      const { appendFileSync } = await import('node:fs');
      appendFileSync(summary, `\n### Digest email\n${domain}: **${r.status}**${r.added.length ? `\n\nAdded: ${r.added.join(', ')}` : ''}${r.manual.length ? `\n\nAdd by hand:\n\n| Type | Name | Value |\n|---|---|---|\n${r.manual.map((m) => `| ${m.type} | ${fqdn(m.name, domain)} | \`${m.type === 'MX' ? `${m.priority ?? 10} ` : ''}${m.value}\` |`).join('\n')}` : ''}\n`);
    }
  } catch (e) {
    console.log(`::warning::Digest email setup: ${(e as Error).message}`);
  }
}
