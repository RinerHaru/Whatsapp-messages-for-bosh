import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_USER_PBKDF2 =
  '3c14f5872706ae32c8c75e9d48ac1570:b951489ec9a67ec7f6243cb89d4f02f69698a6a5c0a4ed46f04f16ff76f3d63d';
const DEFAULT_PASS_PBKDF2 =
  '0de50424c86da4c83ade432a64e8ed30:7f83ab280a5182fbb46b2a54d656001e42f8d70b966fdc4c74fa785db457509b';

export const MAX_LOGIN_ATTEMPTS = 5;
export const BASE_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutos
export const ESCALATED_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutos
export const FAILURE_RESET_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 horas
export const GLOBAL_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_GLOBAL_FAILURES = 15;

export const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 horas
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos

export function getSupabaseAdmin(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !serviceKey) {
    throw new Error('Faltan variables internas SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function timingSafeSha256Compare(input: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(input)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  return timingSafeEqualBytes(new Uint8Array(a), new Uint8Array(b));
}

async function verifyPbkdf2Digest(input: string, storedRecord: string): Promise<boolean> {
  const [saltHex, expectedHex] = storedRecord.split(':');
  if (!saltHex || !expectedHex) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(input),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return timingSafeEqualBytes(new Uint8Array(derivedBits), hexToBytes(expectedHex));
}

export async function verifyCredentialsCaseSensitive(
  username: string,
  password: string
): Promise<boolean> {
  const envUser = Deno.env.get('APP_AUTH_USERNAME');
  const envPass = Deno.env.get('APP_AUTH_PASSWORD');

  if (envUser && envPass) {
    const [uOk, pOk] = await Promise.all([
      timingSafeSha256Compare(username, envUser),
      timingSafeSha256Compare(password, envPass),
    ]);
    return uOk && pOk;
  }

  const [userOk, passOk] = await Promise.all([
    verifyPbkdf2Digest(username, DEFAULT_USER_PBKDF2),
    verifyPbkdf2Digest(password, DEFAULT_PASS_PBKDF2),
  ]);
  return userOk && passOk;
}

async function getSessionSigningKey(): Promise<CryptoKey> {
  const secretSource =
    Deno.env.get('APP_SESSION_SECRET') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    'fallback-ephemeral-key';
  const rawDigest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`app-session-hmac-v1:${secretSource}`)
  );
  return crypto.subtle.importKey(
    'raw',
    rawDigest,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSessionId(sessionId: string): Promise<string> {
  const key = await getSessionSigningKey();
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(sessionId));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function getClientIpHash(req: Request): Promise<string> {
  const raw =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown';
  const hex = await sha256Hex(`ip:${raw}`);
  return `ip:${hex.slice(0, 32)}`;
}

export async function getUserAgentHash(req: Request): Promise<string> {
  const ua = (req.headers.get('user-agent') || '').slice(0, 512);
  return sha256Hex(`ua:${ua}`);
}

export function generateRandomSessionId(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function verifyAppSession(
  req: Request,
  admin: SupabaseClient
): Promise<{ valid: boolean; sessionId?: string; expiresAt?: number }> {
  const rawToken = (req.headers.get('x-app-session') || '').trim();
  if (!rawToken) return { valid: false };

  const dotIdx = rawToken.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rawToken.length - 1) return { valid: false };

  const sessionId = rawToken.slice(0, dotIdx);
  const providedSig = rawToken.slice(dotIdx + 1);
  const expectedSig = await signSessionId(sessionId);

  const enc = new TextEncoder();
  if (!timingSafeEqualBytes(enc.encode(providedSig), enc.encode(expectedSig))) {
    return { valid: false };
  }

  const { data: row, error } = await admin
    .from('app_sessions')
    .select('id, ua_hash, expires_at, last_activity_at')
    .eq('id', sessionId)
    .maybeSingle();

  if (error || !row) return { valid: false };

  const now = Date.now();
  const expiresAtMs = new Date(row.expires_at).getTime();
  const lastActivityMs = new Date(row.last_activity_at).getTime();

  if (now >= expiresAtMs || now - lastActivityMs >= SESSION_IDLE_TIMEOUT_MS) {
    await admin.from('app_sessions').delete().eq('id', sessionId);
    return { valid: false };
  }

  const uaHash = await getUserAgentHash(req);
  if (!(await timingSafeSha256Compare(uaHash, row.ua_hash))) {
    return { valid: false };
  }

  await admin
    .from('app_sessions')
    .update({ last_activity_at: new Date(now).toISOString() })
    .eq('id', sessionId);

  return { valid: true, sessionId, expiresAt: expiresAtMs };
}
