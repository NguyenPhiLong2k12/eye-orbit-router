const REMEMBERED_SESSION_SECONDS = 60 * 60 * 24 * 30;
const TEMPORARY_SESSION_SECONDS = 60 * 60 * 12;
const MAX_DATA_BYTES = 1_500_000;
const PROVIDERS = new Set(['anthropic', 'openai', 'google', 'groq']);
const ACCOUNT_ID = /^[0-9]{8,32}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function encodeBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(bytes) {
  return encodeBase64(bytes).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function digestHex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function encryptionKey(env) {
  if (!env.DATA_ENCRYPTION_KEY) throw new Error('Server encryption is not configured.');
  const raw = decodeBase64(env.DATA_ENCRYPTION_KEY.trim());
  if (raw.length !== 32) throw new Error('Server encryption key must be 32 bytes.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptJson(value, env, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const additionalData = new TextEncoder().encode(context);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await encryptionKey(env), plain);
  return { iv: encodeBase64(iv), ciphertext: encodeBase64(new Uint8Array(ciphertext)) };
}

async function decryptJson(record, env, context) {
  const additionalData = new TextEncoder().encode(context);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBase64(record.iv), additionalData },
    await encryptionKey(env),
    decodeBase64(record.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function bodyJson(request, maximum = MAX_DATA_BYTES) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maximum) throw new Error('Request is too large.');
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maximum) throw new Error('Request is too large.');
  return JSON.parse(text);
}

async function authenticate(request, env) {
  const match = request.headers.get('authorization')?.match(/^Bearer\s+([A-Za-z0-9_-]{32,128})$/);
  if (!match) return null;
  const tokenHash = await digestHex(match[1]);
  const now = Math.floor(Date.now() / 1000);
  const session = await env.DB.prepare(
    `SELECT users.google_sub
     FROM sessions JOIN users ON users.google_sub = sessions.google_sub
     WHERE sessions.token_hash = ? AND sessions.expires_at > ? LIMIT 1`,
  ).bind(tokenHash, now).first();
  return session ? { tokenHash, user: { id: session.google_sub } } : null;
}

async function verifyGoogleAuthorization(body, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error('Google OAuth is not configured on the server.');
  if (typeof body.code !== 'string' || body.code.length < 8 || body.code.length > 4096
    || typeof body.codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(body.codeVerifier)) {
    return null;
  }
  let redirect;
  try { redirect = new URL(body.redirectUri); } catch { return null; }
  if (redirect.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(redirect.hostname)
    || redirect.pathname !== '/oauth/callback' || redirect.search || redirect.hash
    || !redirect.port || Number(redirect.port) < 1 || Number(redirect.port) > 65535) return null;

  const tokenBody = new URLSearchParams({
    code: body.code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    code_verifier: body.codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirect.toString(),
  });
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody,
    signal: AbortSignal.timeout(10_000),
  });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokens.id_token !== 'string') return null;
  const verifyResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`, {
    signal: AbortSignal.timeout(10_000),
  });
  const identity = await verifyResponse.json().catch(() => ({}));
  if (!verifyResponse.ok || identity.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(identity.iss)
    || Number(identity.exp) * 1000 <= Date.now() || identity.email_verified !== 'true'
    || typeof identity.sub !== 'string' || !ACCOUNT_ID.test(identity.sub) || !identity.email) return null;

  return {
    id: identity.sub,
    email: String(identity.email).slice(0, 320),
    name: String(identity.name || identity.given_name || identity.email.split('@')[0]).slice(0, 160),
    picture: typeof identity.picture === 'string' && identity.picture.startsWith('https://') ? identity.picture.slice(0, 2048) : '',
  };
}

async function signIn(request, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({ error: 'Google OAuth is not configured on the server.' }, 503);
  const body = await bodyJson(request, 20_000);
  const profile = await verifyGoogleAuthorization(body, env);
  if (!profile) return json({ error: 'Google could not verify this sign-in. Try again.' }, 401);

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO users (google_sub, created_at, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET updated_at=excluded.updated_at`,
  ).bind(profile.id, now, now).run();

  const token = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await digestHex(token);
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run();
  const lifetime = body.remember === false ? TEMPORARY_SESSION_SECONDS : REMEMBERED_SESSION_SECONDS;
  await env.DB.prepare('INSERT INTO sessions (token_hash, google_sub, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, profile.id, now + lifetime, now).run();
  return json({ token, profile, expiresAt: now + lifetime });
}

async function readEncryptedRecord(env, table, userId) {
  const row = await env.DB.prepare(`SELECT iv, ciphertext FROM ${table} WHERE google_sub = ?`).bind(userId).first();
  if (!row) return null;
  return decryptJson(row, env, `${table}:${userId}`);
}

async function writeEncryptedRecord(env, table, userId, value) {
  const encrypted = await encryptJson(value, env, `${table}:${userId}`);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO ${table} (google_sub, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET iv=excluded.iv, ciphertext=excluded.ciphertext, updated_at=excluded.updated_at`,
  ).bind(userId, encrypted.iv, encrypted.ciphertext, now).run();
}

function validateCredentialMap(credentials) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) return false;
  const accounts = Object.entries(credentials);
  if (accounts.length > 100) return false;
  return accounts.every(([accountId, values]) => ACCOUNT_ID.test(accountId) && values && typeof values === 'object' && !Array.isArray(values)
    && Object.entries(values).length <= PROVIDERS.size
    && Object.entries(values).every(([provider, key]) => PROVIDERS.has(provider) && typeof key === 'string' && key.length >= 8 && key.length <= 4096));
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/v1/health' && request.method === 'GET') return json({ service: 'EYE Orbit sync', status: 'ok' });
  if (url.pathname === '/v1/auth/google' && request.method === 'POST') return signIn(request, env);
  if (url.pathname === '/v1/auth/google/profile' && request.method === 'POST') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({ error: 'Google OAuth is not configured on the server.' }, 503);
    const profile = await verifyGoogleAuthorization(await bodyJson(request, 20_000), env);
    return profile ? json({ profile }) : json({ error: 'Google could not verify this account. Try again.' }, 401);
  }

  const session = await authenticate(request, env);
  if (!session) return json({ error: 'Sign-in expired. Sign in with Google again.' }, 401);

  if (url.pathname === '/v1/session' && request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(session.tokenHash).run();
    return json({ ok: true });
  }
  if (url.pathname === '/v1/data' && request.method === 'GET') {
    const data = await readEncryptedRecord(env, 'user_data', session.user.id);
    return json({ data });
  }
  if (url.pathname === '/v1/data' && request.method === 'PUT') {
    const body = await bodyJson(request);
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return json({ error: 'Workspace data must be a JSON object.' }, 400);
    await writeEncryptedRecord(env, 'user_data', session.user.id, body.data);
    return json({ ok: true });
  }
  if (url.pathname === '/v1/credentials' && request.method === 'GET') {
    const credentials = await readEncryptedRecord(env, 'provider_credentials', session.user.id);
    return json({ credentials: credentials || {}, hasCredentials: credentials !== null });
  }
  if (url.pathname === '/v1/credentials' && request.method === 'PUT') {
    const body = await bodyJson(request, 1_000_000);
    if (!validateCredentialMap(body.credentials)) return json({ error: 'Provider API key data is invalid.' }, 400);
    await writeEncryptedRecord(env, 'provider_credentials', session.user.id, body.credentials);
    return json({ ok: true });
  }
  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error('EYE Orbit sync request failed.');
      const message = error?.message === 'Server encryption is not configured.'
        ? 'Server encryption is not configured.'
        : error?.message === 'Server encryption key must be 32 bytes.'
          ? error.message
          : 'The sync service could not complete the request.';
      return json({ error: message }, 500);
    }
  },
};
