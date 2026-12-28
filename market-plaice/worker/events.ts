// Integration layer: every change worth syncing is appended to `events`. Integrations either pull
// them (GET /api/events?after=<id>) or receive them on a webhook (WEBHOOK_URL), signed with WEBHOOK_SECRET.
// A CRM connector is then a small consumer of this log plus `external_refs`, with no changes to the core app.

export interface EventEnv {
  DB: D1Database;
  /** HTTPS endpoint that receives batches of events (Zapier, Make, n8n, a CRM sync service...). Optional. */
  WEBHOOK_URL?: string;
  /** Shared secret for the X-Market-Plaice-Signature header (hex HMAC-SHA256 of the body). */
  WEBHOOK_SECRET?: string;
}

export type EntityName = 'org' | 'contact' | 'pipeline' | 'business_case' | 'activity' | 'signal' | 'notice' | 'external_ref' | 'digest';

export interface AppEvent {
  id: number;
  at: string;
  type: string;
  entity: EntityName;
  entity_id: string;
  payload: unknown;
}

/** Builds the statement that records an event, so callers can batch it with the change itself. */
export function eventStmt(db: D1Database, type: string, entity: EntityName, entityId: string, payload: unknown): D1PreparedStatement {
  return db.prepare('INSERT INTO events (type, entity, entity_id, payload) VALUES (?, ?, ?, ?)').bind(type, entity, entityId, JSON.stringify(payload ?? {}));
}

export async function recordEvent(db: D1Database, type: string, entity: EntityName, entityId: string, payload: unknown) {
  await eventStmt(db, type, entity, entityId, payload).run();
}

const decode = (r: Record<string, unknown>): AppEvent => {
  let payload: unknown = {};
  try {
    payload = JSON.parse(String(r.payload ?? '{}'));
  } catch {
    /* keep {} */
  }
  return { id: Number(r.id), at: String(r.at), type: String(r.type), entity: r.entity as EntityName, entity_id: String(r.entity_id), payload };
};

export async function listEvents(db: D1Database, after: number, limit: number, type?: string | null) {
  const where = ['id > ?'];
  const args: unknown[] = [after];
  if (type) {
    where.push('type LIKE ?');
    args.push(type.endsWith('*') ? `${type.slice(0, -1)}%` : type);
  }
  const { results } = await db.prepare(`SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`).bind(...args, Math.min(Math.max(limit, 1), 500)).all();
  const events = (results as Record<string, unknown>[]).map(decode);
  return { events, next: events.length ? events[events.length - 1].id : after };
}

async function hmac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const MAX_ATTEMPTS = 8;

/** Sends undelivered events to WEBHOOK_URL in order, in batches. Stops at the first failure and retries on the next run. */
export async function deliverEvents(env: EventEnv, batches = 5): Promise<{ delivered: number; error?: string }> {
  if (!env.WEBHOOK_URL) return { delivered: 0 };
  let delivered = 0;
  for (let b = 0; b < batches; b++) {
    const { results } = await env.DB.prepare(
      `SELECT * FROM events WHERE delivered_at IS NULL AND attempts < ? ORDER BY id LIMIT 50`,
    ).bind(MAX_ATTEMPTS).all();
    const events = (results as Record<string, unknown>[]).map(decode);
    if (!events.length) break;
    const body = JSON.stringify({ source: 'market-plaice', events });
    const ids = events.map((e) => e.id);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': 'market-plaice-webhook/1' };
      if (env.WEBHOOK_SECRET) headers['X-Market-Plaice-Signature'] = `sha256=${await hmac(env.WEBHOOK_SECRET, body)}`;
      const res = await fetch(env.WEBHOOK_URL, { method: 'POST', headers, body });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await env.DB.prepare(`UPDATE events SET delivered_at = datetime('now'), attempts = attempts + 1, last_error = NULL WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
      delivered += ids.length;
    } catch (e) {
      const error = (e as Error).message.slice(0, 300);
      await env.DB.prepare(`UPDATE events SET attempts = attempts + 1, last_error = ? WHERE id IN (${ids.map(() => '?').join(',')})`).bind(error, ...ids).run();
      return { delivered, error };
    }
  }
  return { delivered };
}

export async function integrationStatus(env: EventEnv) {
  const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM events WHERE delivered_at IS NULL AND attempts < ?`).bind(MAX_ATTEMPTS).first<{ n: number }>();
  const failed = await env.DB.prepare(`SELECT COUNT(*) AS n FROM events WHERE delivered_at IS NULL AND attempts >= ?`).bind(MAX_ATTEMPTS).first<{ n: number }>();
  const last = await env.DB.prepare(`SELECT MAX(id) AS id, MAX(delivered_at) AS delivered FROM events`).first<{ id: number | null; delivered: string | null }>();
  const lastError = await env.DB.prepare(`SELECT last_error FROM events WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1`).first<{ last_error: string }>();
  const systems = await env.DB.prepare(`SELECT system, entity, COUNT(*) AS n FROM external_refs GROUP BY system, entity`).all();
  return {
    webhook: { configured: Boolean(env.WEBHOOK_URL), signed: Boolean(env.WEBHOOK_SECRET), pending: env.WEBHOOK_URL ? pending?.n ?? 0 : 0, failed: failed?.n ?? 0, lastDelivered: last?.delivered ?? null, lastError: lastError?.last_error ?? null },
    events: { latestId: last?.id ?? 0 },
    externalRefs: systems.results,
  };
}
