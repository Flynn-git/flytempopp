// Sign-in gate: the whole site (app pages, scripts, data and API) is private.
// Without a valid session cookie or bearer token, a visitor gets only the sign-in page, on any
// hostname the Worker serves (workers.dev, flyworld.me). The session is derived from APP_TOKEN, so
// rotating that secret signs everyone out.

const COOKIE = 'mp_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export interface GateEnv {
  APP_TOKEN?: string;
  ALLOW_OPEN?: string;
}

/** Headers added to every response: never index, never cache private content in shared caches. */
export const PRIVATE_HEADERS: Record<string, string> = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

export function withPrivateHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(PRIVATE_HEADERS)) out.headers.set(k, v);
  if (!out.headers.has('Cache-Control')) out.headers.set('Cache-Control', 'private, no-store');
  return out;
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sessionValue(token: string): Promise<string> {
  const data = new TextEncoder().encode(`market-plaice-session:${token}`);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(req: Request, name: string): string {
  const raw = req.headers.get('Cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return '';
}

export function gateConfigured(env: GateEnv): boolean {
  return Boolean(env.APP_TOKEN) || env.ALLOW_OPEN === 'true';
}

/** True when the request carries the team token (bearer) or a valid session cookie. */
export async function isAuthorised(req: Request, env: GateEnv): Promise<boolean> {
  if (!env.APP_TOKEN) return env.ALLOW_OPEN === 'true';
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (bearer && equal(bearer, env.APP_TOKEN)) return true;
  const cookie = readCookie(req, COOKIE);
  return Boolean(cookie) && equal(cookie, await sessionValue(env.APP_TOKEN));
}

function cookieHeader(value: string, maxAge: number, secure: boolean) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/** POST /login (form or JSON). Sets the session cookie and redirects to the app. */
export async function login(req: Request, env: GateEnv): Promise<Response> {
  if (!env.APP_TOKEN) return signInPage(503, 'Sign-in is not configured yet (APP_TOKEN secret missing).');
  let token = '';
  const type = req.headers.get('Content-Type') ?? '';
  try {
    if (type.includes('application/json')) token = String(((await req.json()) as { token?: unknown }).token ?? '');
    else token = String((await req.formData()).get('token') ?? '');
  } catch {
    token = '';
  }
  token = token.trim();
  if (!equal(token, env.APP_TOKEN)) {
    // Slow down guessing a little; the token itself should be long and random.
    await new Promise((r) => setTimeout(r, 600));
    return signInPage(401, 'That password is not right.');
  }
  const secure = new URL(req.url).protocol === 'https:';
  return new Response(null, {
    status: 303,
    headers: { Location: '/', 'Set-Cookie': cookieHeader(await sessionValue(env.APP_TOKEN), MAX_AGE, secure) },
  });
}

export function logout(req: Request): Response {
  const secure = new URL(req.url).protocol === 'https:';
  return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookieHeader('', 0, secure) } });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function signInPage(status = 200, message = ''): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Sign in · Market:Place</title>
<link rel="icon" href="/favicon.ico?v=2" sizes="32x32"><link rel="icon" href="/favicon.svg?v=2" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2"><link rel="manifest" href="/site.webmanifest?v=2"><meta name="theme-color" content="#111111">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#1a1a19);--ink:light-dark(#111,#f2f2ef);--line:light-dark(#c9c9c4,#3a3a37);--muted:light-dark(#5d5d58,#a9a9a3)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;padding:20px}
main{width:min(380px,100%)}h1{font-size:30px;margin:0 0 4px;letter-spacing:-.02em}h1 span{color:#e6c800}p{color:var(--muted);margin:0 0 20px}
label{display:block;font-size:14px;font-weight:600;margin-bottom:6px}input{width:100%;font:inherit;font-size:16px;padding:10px 12px;min-height:44px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
button{margin-top:12px;width:100%;min-height:44px;font:inherit;font-weight:600;border:0;border-radius:6px;background:var(--ink);color:var(--bg);cursor:pointer}
.err{color:#c0392b;margin:0 0 12px;font-weight:600}:focus-visible{outline:3px solid #ffe600;outline-offset:2px}
</style></head><body><main>
<h1>Market<span>:</span>Place</h1><p>Private workspace. Sign in with the team password.</p>
${message ? `<p class="err" role="alert">${esc(message)}</p>` : ''}
<form method="post" action="/login"><label for="token">Team password</label>
<input id="token" name="token" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Sign in</button></form>
</main></body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
