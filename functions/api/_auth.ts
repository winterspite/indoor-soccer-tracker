export interface AppEnv {
  DB?: D1Database;
  // Google OAuth 2.0 (for Admin View)
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ADMIN_EMAILS?: string; // Comma-separated admin email addresses (REQUIRED — fails closed)
  SESSION_SECRET?: string; // Random 32+ char secret for HMAC signing cookies & tokens (REQUIRED — fails closed)
  // Optional Cloudflare Zero Trust Access (also accepted for Admin auth)
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
}

export interface AdminSession {
  email: string;
  name?: string;
  exp: number;
}

export interface TeamSession {
  teamCode: string;
  role: 'team' | 'admin';
  tv: number; // token_version — incremented on password reset for instant revocation
  exp: number;
}

export interface OAuthStatePayload {
  state: string;
  verifier: string;
  exp: number;
}

export const ADMIN_COOKIE_NAME = 'subline_admin_session';
export const OAUTH_STATE_COOKIE = 'subline_oauth_state';
const ADMIN_SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 days
const TEAM_TOKEN_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const MIN_SECRET_LENGTH = 16;

// Pre-computed dummy PBKDF2 hash used to equalize response timing when a team code does not exist
const DUMMY_PBKDF2_HASH =
  'pbkdf2$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

export function normalizeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function getAdminEmails(env: AppEnv): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function getSessionSecret(env: AppEnv): string | null {
  const secret = env.SESSION_SECRET?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH) return null;
  return secret;
}

export function isGoogleOAuthConfigured(env: AppEnv): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() &&
      env.GOOGLE_CLIENT_SECRET?.trim() &&
      getSessionSecret(env) &&
      getAdminEmails(env).length > 0,
  );
}

export function isCloudflareAccessConfigured(env: AppEnv): boolean {
  return Boolean(
    env.CF_ACCESS_TEAM_DOMAIN?.trim() &&
      env.CF_ACCESS_AUD?.trim() &&
      getAdminEmails(env).length > 0,
  );
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function pkceChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Hash a team password with salted PBKDF2-SHA256 (100,000 iterations). */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return `pbkdf2$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

const MAX_PASSWORD_LEN = 128;

/** Verify a team password against a PBKDF2-SHA256 hash (or legacy SHA-256 pin_hash). */
export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined,
  legacyTeamCode?: string,
): Promise<boolean> {
  if (!password || password.length > MAX_PASSWORD_LEN) return false;

  // Equalize timing when no hash exists (prevents team code enumeration)
  if (!storedHash) {
    await verifyPassword(password, DUMMY_PBKDF2_HASH);
    return false;
  }

  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const salt = hexToBytes(parts[1]);
    const expected = hexToBytes(parts[2]);
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      256,
    );
    return timingSafeEqual(new Uint8Array(bits), expected);
  }

  if (legacyTeamCode) {
    const data = new TextEncoder().encode(`subline:${legacyTeamCode}:${password.trim()}`);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return timingSafeEqual(digest, hexToBytes(storedHash));
  }
  return false;
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/** Sign an arbitrary JSON payload with HMAC-SHA256. */
export async function signToken<T extends object>(payload: T, secret: string): Promise<string> {
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  return `${encoded}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

/** Verify and decode an HMAC-SHA256 token. */
export async function verifyToken<T extends { exp?: number }>(
  token: string,
  secret: string,
): Promise<T | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sigPart] = parts;
    const key = await getHmacKey(secret);
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded)),
    );
    const providedSig = base64UrlToBytes(sigPart);
    if (!timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(encoded))) as T;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get('Cookie') ?? '';
  const map: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        // Ignore malformed cookie encoding
      }
    }
  }
  return map;
}

export function buildCookieHeader(
  name: string,
  value: string,
  opts: { maxAge: number; secure: boolean; httpOnly?: boolean; sameSite?: 'Lax' | 'Strict' },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${opts.maxAge}`,
    `SameSite=${opts.sameSite ?? 'Lax'}`,
  ];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export async function createAdminSessionCookie(
  session: Omit<AdminSession, 'exp'>,
  env: AppEnv,
  isHttps: boolean,
): Promise<string> {
  const secret = getSessionSecret(env);
  if (!secret) throw new Error('SESSION_SECRET is not configured.');
  const token = await signToken<AdminSession>(
    { ...session, exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SEC },
    secret,
  );
  return buildCookieHeader(ADMIN_COOKIE_NAME, token, {
    maxAge: ADMIN_SESSION_TTL_SEC,
    secure: isHttps,
    httpOnly: true,
    sameSite: 'Lax',
  });
}

export async function createTeamAccessToken(
  teamCode: string,
  role: 'team' | 'admin',
  tokenVersion: number,
  env: AppEnv,
): Promise<string | null> {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  return signToken<TeamSession>(
    {
      teamCode: normalizeCode(teamCode),
      role,
      tv: tokenVersion,
      exp: Math.floor(Date.now() / 1000) + TEAM_TOKEN_TTL_SEC,
    },
    secret,
  );
}

export async function verifyTeamAccessToken(
  token: string,
  expectedCode: string,
  expectedTokenVersion: number,
  env: AppEnv,
): Promise<TeamSession | null> {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const session = await verifyToken<TeamSession>(token, secret);
  if (!session) return null;
  if (session.teamCode !== normalizeCode(expectedCode)) return null;
  if (session.tv !== expectedTokenVersion) return null;
  return session;
}

/** Recursively strip prototype-polluting keys from untrusted JSON objects. */
export function sanitizeJsonValue<T>(value: T, depth = 0): T {
  if (depth > 12 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = sanitizeJsonValue(v, depth + 1);
  }
  return clean as T;
}

// D1-backed sliding-window rate limiter for team password unlock (8 failures / 15 min)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 8;

export async function checkUnlockRateLimit(
  db: D1Database,
  clientIp: string,
  teamCode: string,
): Promise<{ allowed: boolean; retryAfterSec: number; keyHash: string }> {
  const keyHash = await sha256Hex(`unlock:${clientIp}:${normalizeCode(teamCode)}`);
  const now = Date.now();
  try {
    const row = await db
      .prepare('SELECT attempts, window_start, blocked_until FROM auth_rate_limits WHERE key_hash = ?')
      .bind(keyHash)
      .first<{ attempts: number; window_start: number; blocked_until: number }>();

    if (row && row.blocked_until > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((row.blocked_until - now) / 1000),
        keyHash,
      };
    }
    return { allowed: true, retryAfterSec: 0, keyHash };
  } catch {
    // If table hasn't been migrated yet, don't crash unlock
    return { allowed: true, retryAfterSec: 0, keyHash };
  }
}

export async function recordUnlockFailure(db: D1Database, keyHash: string): Promise<void> {
  const now = Date.now();
  try {
    const row = await db
      .prepare('SELECT attempts, window_start FROM auth_rate_limits WHERE key_hash = ?')
      .bind(keyHash)
      .first<{ attempts: number; window_start: number }>();

    const inWindow = row && now - row.window_start < RATE_WINDOW_MS;
    const nextAttempts = inWindow ? row.attempts + 1 : 1;
    const nextWindowStart = inWindow ? row.window_start : now;
    const blockedUntil = nextAttempts >= RATE_MAX_ATTEMPTS ? now + RATE_WINDOW_MS : 0;

    await db
      .prepare(
        `INSERT INTO auth_rate_limits (key_hash, attempts, window_start, blocked_until)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key_hash) DO UPDATE SET
           attempts = excluded.attempts,
           window_start = excluded.window_start,
           blocked_until = excluded.blocked_until`,
      )
      .bind(keyHash, nextAttempts, nextWindowStart, blockedUntil)
      .run();
  } catch {
    // Non-fatal if migration not applied yet
  }
}

export async function clearUnlockFailures(db: D1Database, keyHash: string): Promise<void> {
  try {
    await db.prepare('DELETE FROM auth_rate_limits WHERE key_hash = ?').bind(keyHash).run();
  } catch {
    // Non-fatal
  }
}

// Optional Cloudflare Access JWT verification for Admin fallback
interface JwkKey {
  kid?: string;
  kty: string;
  n: string;
  e: string;
}

const jwksCache = new Map<string, { fetchedAt: number; keys: JwkKey[] }>();

async function verifyCfAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string,
): Promise<string | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0]))) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256') return null;

    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1]))) as {
      aud?: string | string[];
      email?: string;
      iss?: string;
      nbf?: number;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;
    if (payload.nbf && payload.nbf > nowSec + 60) return null;

    const cleanDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (payload.iss !== `https://${cleanDomain}`) return null;

    const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
    if (!audList.includes(expectedAud)) return null;
    let cached = jwksCache.get(cleanDomain);
    if (!cached || Date.now() - cached.fetchedAt > 10 * 60 * 1000) {
      const res = await fetch(`https://${cleanDomain}/cdn-cgi/access/certs`);
      if (!res.ok) return null;
      const body = (await res.json()) as { keys?: JwkKey[] };
      cached = { fetchedAt: Date.now(), keys: body.keys ?? [] };
      jwksCache.set(cleanDomain, cached);
    }

    const key = cached.keys.find((k) => k.kid === header.kid) ?? cached.keys[0];
    if (!key) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      base64UrlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    return ok ? payload.email?.toLowerCase() ?? null : null;
  } catch {
    return null;
  }
}

/** Resolve authenticated Admin — FAILS CLOSED if ADMIN_EMAILS is unset. */
export async function getAuthenticatedAdmin(
  request: Request,
  env: AppEnv,
): Promise<{ email: string; name?: string; provider: 'google' | 'cloudflare-access' } | null> {
  const allowedAdmins = getAdminEmails(env);
  if (allowedAdmins.length === 0) return null;

  // 1. Check signed Google OAuth session cookie
  const secret = getSessionSecret(env);
  if (secret) {
    const cookies = parseCookies(request);
    const cookieVal = cookies[ADMIN_COOKIE_NAME];
    if (cookieVal) {
      const session = await verifyToken<AdminSession>(cookieVal, secret);
      if (session?.email) {
        const email = session.email.toLowerCase();
        if (allowedAdmins.includes(email)) {
          return { email, name: session.name, provider: 'google' };
        }
      }
    }
  }

  // 2. Check Cloudflare Access JWT if configured (header on Access-protected paths, or CF_Authorization cookie on /api/auth/me)
  if (isCloudflareAccessConfigured(env)) {
    const jwt =
      request.headers.get('Cf-Access-Jwt-Assertion') ??
      parseCookies(request)['CF_Authorization'];
    if (jwt) {
      const email = await verifyCfAccessJwt(jwt, env.CF_ACCESS_TEAM_DOMAIN!, env.CF_ACCESS_AUD!);
      if (email && allowedAdmins.includes(email)) {
        return { email, provider: 'cloudflare-access' };
      }
    }
  }

  return null;
}
