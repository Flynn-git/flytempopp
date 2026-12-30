#!/usr/bin/env bash
# Deploys market:plaice from CI, setting up whatever is missing. Safe to run repeatedly.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  echo "::notice::CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set; skipping deploy."; exit 0
fi
if [ -z "${APP_TOKEN:-}" ]; then
  echo "::error::Set the MARKET_PLAICE_APP_TOKEN repository secret (the team password for the app) before deploying."; exit 1
fi

# Tolerate common paste slips in the token secret: surrounding whitespace/newlines, a "Bearer " prefix,
# or the whole test command Cloudflare shows after creating a token.
tok=$(printf '%s' "$CLOUDFLARE_API_TOKEN" | tr -d '\r\n')
case "$tok" in *"Bearer "*) tok=${tok##*Bearer }; tok=${tok%%[\"\' ]*} ;; esac
tok=$(printf '%s' "$tok" | tr -d '[:space:]')
export CLOUDFLARE_API_TOKEN="$tok"
CLOUDFLARE_ACCOUNT_ID=$(printf '%s' "$CLOUDFLARE_ACCOUNT_ID" | tr -d '[:space:]'); export CLOUDFLARE_ACCOUNT_ID
if ! printf '%s' "$tok" | grep -Eq '^[A-Za-z0-9_-]{20,}$'; then
  echo "::error::CLOUDFLARE_API_TOKEN does not look like an API token (length ${#tok}; tokens are one unbroken string of letters, digits, - and _). Paste only the token value Cloudflare shows once after 'Create Token'."; exit 1
fi
if printf '%s' "$tok" | grep -Eq '^[0-9a-f]{37}$'; then
  echo "::error::CLOUDFLARE_API_TOKEN looks like the Global API Key (37 hex characters), which cannot be used here. Create an API token instead: My Profile → API Tokens → Create Token → 'Edit Cloudflare Workers' template."; exit 1
fi
if [ "$tok" = "$CLOUDFLARE_ACCOUNT_ID" ] || printf '%s' "$tok" | grep -Eq '^[0-9a-f]{32}$'; then
  echo "::error::CLOUDFLARE_API_TOKEN looks like an ID (32 hex characters), not a token secret. Paste the token value Cloudflare shows once after 'Create Token'."; exit 1
fi
if ! printf '%s' "$CLOUDFLARE_ACCOUNT_ID" | grep -Eq '^[0-9a-f]{32}$'; then
  echo "::error::CLOUDFLARE_ACCOUNT_ID should be a 32-character hex Account ID (got length ${#CLOUDFLARE_ACCOUNT_ID})."; exit 1
fi

# Calls the Cloudflare API; on failure prints Cloudflare's own error message instead of a parse error.
api() {
  local out
  out=$(curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4$1") || return 1
  if printf '%s' "$out" | grep -q '"success":[[:space:]]*true'; then printf '%s' "$out"; return 0; fi
  echo "::error::Cloudflare API ${1%%\?*} failed: $(printf '%s' "$out" | head -c 400)" >&2
  echo "::error::Check that CLOUDFLARE_ACCOUNT_ID is right and the token has Account: D1 Edit and Workers Scripts Edit for that account." >&2
  return 1
}

echo "Checking the API token…"
if ! api /user/tokens/verify > /dev/null; then
  echo "::error::Cloudflare rejected CLOUDFLARE_API_TOKEN (length ${#CLOUDFLARE_API_TOKEN}). Create an API token from the 'Edit Cloudflare Workers' template (not the Global API Key, Origin CA key or token ID) and paste only the token value."; exit 1
fi

# 1. D1 database: reuse by name, create if missing.
db_id() { api "/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database?name=market-plaice" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s||"{}").result||[];const m=r.find(x=>x.name==="market-plaice");process.stdout.write(m?m.uuid:"")})'; }
ID=$(db_id)
if [ -z "$ID" ]; then
  echo "Creating D1 database market-plaice…"
  npx wrangler d1 create market-plaice > /dev/null
  ID=$(db_id)
fi
[ -n "$ID" ] || { echo "::error::Could not find or create the D1 database."; exit 1; }
sed -i "s/00000000-0000-0000-0000-000000000000/$ID/" wrangler.jsonc
echo "D1 database: $ID"

# 2. Custom domain, only if its zone is on this account (otherwise deploy to workers.dev).
if [ -n "${DOMAIN:-}" ]; then
  ZONE=$(api "/zones?name=$DOMAIN&account.id=$CLOUDFLARE_ACCOUNT_ID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s||"{}").result||[];process.stdout.write(r[0]?r[0].status:"")})' || true)
  if [ -n "$ZONE" ]; then
    sed -i "s|  \"triggers\":|  \"routes\": [{ \"pattern\": \"$DOMAIN\", \"custom_domain\": true }],\n  \"triggers\":|" wrangler.jsonc
    echo "Attaching custom domain $DOMAIN (zone status: $ZONE)"
  else
    echo "::warning::$DOMAIN is not a zone on this Cloudflare account, so it was not attached. Add the domain to Cloudflare (Domains → Add a domain), change its nameservers at the registrar, then re-run this workflow."
    DOMAIN=""
  fi
fi

# 3. Schema, code, secrets.
npx wrangler d1 migrations apply market-plaice --remote
npx wrangler deploy | tee deploy.log
printf '%s' "$APP_TOKEN" | npx wrangler secret put APP_TOKEN
if [ -n "${SAM_API_KEY:-}" ]; then printf '%s' "$SAM_API_KEY" | npx wrangler secret put SAM_API_KEY; fi

# Optional integrations: copied to the Worker when the repository secret is set (values are never printed).
put_optional() { local v; v=$(printf '%s' "${!1:-}" | tr -d '\r\n'); if [ -n "$v" ]; then printf '%s' "$v" | npx wrangler secret put "$1" > /dev/null && echo "Secret $1 set"; fi; }
for s in WEBHOOK_URL WEBHOOK_SECRET DIGEST_CHAT_WEBHOOK; do put_optional "$s"; done

# Digest email (Resend): set up the sending domain and its DNS records, then the Worker secrets.
if [ -n "${RESEND_API_KEY:-}" ]; then
  MAIL_DOMAIN=${DIGEST_EMAIL_DOMAIN:-${DOMAIN:-}}
  TO=$(printf '%s' "${DIGEST_EMAIL_TO:-}" | tr -d '\r\n' | tr ';' ',' | tr -d ' ')
  if [ -z "$MAIL_DOMAIN" ]; then
    echo "::warning::Digest email: set the MARKET_PLAICE_DOMAIN (or DIGEST_EMAIL_DOMAIN) variable to the domain to send from."
  elif ! printf '%s' "$TO" | grep -Eq '^[^@,[:space:]]+@[^@,[:space:]]+\.[^@,[:space:]]+(,[^@,[:space:]]+@[^@,[:space:]]+\.[^@,[:space:]]+)*$'; then
    echo "::warning::Digest email: set the DIGEST_EMAIL_TO secret to one or more addresses, separated by commas."
  else
    RESEND_API_KEY=$(printf '%s' "$RESEND_API_KEY" | tr -d '[:space:]') node --experimental-strip-types --no-warnings scripts/setup-email.ts "$MAIL_DOMAIN"
    FROM=${DIGEST_EMAIL_FROM:-"market:plaice <digest@$MAIL_DOMAIN>"}
    RESEND_API_KEY=$(printf '%s' "$RESEND_API_KEY" | tr -d '[:space:]') put_optional RESEND_API_KEY
    DIGEST_EMAIL_TO=$TO put_optional DIGEST_EMAIL_TO
    DIGEST_EMAIL_FROM=$FROM put_optional DIGEST_EMAIL_FROM
    echo "Digest email: $(printf '%s' "$TO" | awk -F, '{print NF}') recipient(s), from $FROM"
  fi
fi

# 4. First feed run, so the app has data straight away (later runs come from the cron trigger).
URL=${DOMAIN:+https://$DOMAIN}
URL=${URL:-$(grep -Eo 'https://[^ ]+workers\.dev' deploy.log | head -1)}
if [ -n "$URL" ]; then
  sleep 10
  curl -fsS -m 60 -X POST -H "Authorization: Bearer $APP_TOKEN" "$URL/api/feeds/run?days=30" || echo "::warning::First feed run did not answer in time; the cron trigger will fill the database within 6 hours."
  { echo "### market:plaice deployed"; echo "$URL"; } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
fi
