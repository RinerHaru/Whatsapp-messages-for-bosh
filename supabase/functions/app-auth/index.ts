import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_USER_PBKDF2 =
  '3c14f5872706ae32c8c75e9d48ac1570:b951489ec9a67ec7f6243cb89d4f02f69698a6a5c0a4ed46f04f16ff76f3d63d';
const DEFAULT_PASS_PBKDF2 =
  '0de50424c86da4c83ade432a64e8ed30:7f83ab280a5182fbb46b2a54d656001e42f8d70b966fdc4c74fa785db457509b';

const MAX_LOGIN_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 15 * 60 * 1000;
const ESCALATED_LOCKOUT_MS = 30 * 60 * 1000;
const FAILURE_RESET_WINDOW_MS = 2 * 60 * 60 * 1000;
const GLOBAL_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const MAX_GLOBAL_FAILURES = 15;
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const configuredAllowed = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let allowOrigin = '';
  if (origin) {
    if (configuredAllowed.length > 0) {
      if (configuredAllowed.includes(origin)) allowOrigin = origin;
    } else {
      try {
        const parsed = new URL(origin);
        const host = parsed.hostname.toLowerCase();
        if (
          parsed.protocol === 'https:' ||
          (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1'))
        ) {
          allowOrigin = origin;
        }
      } catch {
        allowOrigin = '';
      }
    }
  }

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-app-session',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin;
  return headers;
}

function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function getSupabaseAdmin(): SupabaseClient {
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
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  );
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
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return timingSafeEqualBytes(new Uint8Array(derivedBits), hexToBytes(expectedHex));
}

async function verifyCredentialsCaseSensitive(username: string, password: string): Promise<boolean> {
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

async function signSessionId(sessionId: string): Promise<string> {
  const secretSource =
    Deno.env.get('APP_SESSION_SECRET') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    'fallback-ephemeral-key';
  const rawDigest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`app-session-hmac-v1:${secretSource}`)
  );
  const key = await crypto.subtle.importKey(
    'raw',
    rawDigest,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(sessionId));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function getClientIpHash(req: Request): Promise<string> {
  const raw =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown';
  const hex = await sha256Hex(`ip:${raw}`);
  return `ip:${hex.slice(0, 32)}`;
}

async function getUserAgentHash(req: Request): Promise<string> {
  const ua = (req.headers.get('user-agent') || '').slice(0, 512);
  return sha256Hex(`ua:${ua}`);
}

function generateRandomSessionId(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function verifyAppSession(
  req: Request,
  admin: SupabaseClient
): Promise<{ valid: boolean; sessionId?: string; expiresAt?: number }> {
  const rawToken = (req.headers.get('x-app-session') || '').trim();
  const dotIdx = rawToken.indexOf('.');
  if (!rawToken || dotIdx <= 0 || dotIdx === rawToken.length - 1) return { valid: false };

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { success: false, error: 'Método no permitido.' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'login';

    if (action === 'status') {
      return jsonResponse(req, { ok: true, mode: 'supabase' });
    }

    const admin = getSupabaseAdmin();

    if (action === 'session') {
      const check = await verifyAppSession(req, admin);
      if (!check.valid) {
        return jsonResponse(req, { authenticated: false, error: 'Sesión inválida o expirada.' }, 401);
      }
      return jsonResponse(req, {
        authenticated: true,
        expiresAt: check.expiresAt,
        idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
      });
    }

    if (action === 'logout') {
      const check = await verifyAppSession(req, admin);
      if (check.valid && check.sessionId) {
        await admin.from('app_sessions').delete().eq('id', check.sessionId);
      }
      return jsonResponse(req, { success: true });
    }

    if (action !== 'login') {
      return jsonResponse(req, { success: false, error: 'Acción inválida.' }, 400);
    }

    const now = Date.now();
    const ipKey = await getClientIpHash(req);
    const globalKey = 'global';

    const { data: attemptRows } = await admin
      .from('auth_attempts')
      .select('*')
      .in('key', [ipKey, globalKey]);

    const ipRow = attemptRows?.find((r) => r.key === ipKey);
    const globalRow = attemptRows?.find((r) => r.key === globalKey);

    const ipLockedUntil = ipRow?.locked_until ? new Date(ipRow.locked_until).getTime() : 0;
    const globalLockedUntil = globalRow?.locked_until ? new Date(globalRow.locked_until).getTime() : 0;
    const activeLockUntil = Math.max(ipLockedUntil, globalLockedUntil);

    if (activeLockUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((activeLockUntil - now) / 1000));
      return jsonResponse(
        req,
        {
          success: false,
          locked: true,
          retryAfterSeconds,
          lockedUntil: activeLockUntil,
          remainingAttempts: 0,
          error: 'Demasiados intentos fallidos. Acceso bloqueado temporalmente por seguridad.',
        },
        429,
        { 'Retry-After': String(retryAfterSeconds) }
      );
    }

    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password || username.length > 128 || password.length > 256) {
      return jsonResponse(req, { success: false, error: 'Ingresa usuario y contraseña válidos.' }, 400);
    }

    const isValid = await verifyCredentialsCaseSensitive(username, password);

    if (isValid) {
      await admin.from('auth_attempts').delete().in('key', [ipKey, globalKey]);
      await admin.from('app_sessions').delete().lt('expires_at', new Date(now).toISOString());

      const sessionId = generateRandomSessionId();
      const expiresAtMs = now + SESSION_TTL_MS;
      const uaHash = await getUserAgentHash(req);

      const { error: insertErr } = await admin.from('app_sessions').insert({
        id: sessionId,
        ua_hash: uaHash,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(expiresAtMs).toISOString(),
        last_activity_at: new Date(now).toISOString(),
      });

      if (insertErr) {
        return jsonResponse(req, { success: false, error: 'No se pudo inicializar la sesión segura.' }, 500);
      }

      const sig = await signSessionId(sessionId);
      return jsonResponse(req, {
        success: true,
        token: `${sessionId}.${sig}`,
        expiresAt: expiresAtMs,
        idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
      });
    }

    const lastIpFailure = ipRow?.last_failure_at ? new Date(ipRow.last_failure_at).getTime() : 0;
    const resetIp = !ipRow || now - lastIpFailure > FAILURE_RESET_WINDOW_MS;

    let nextFailures = resetIp ? 1 : Number(ipRow.failures || 0) + 1;
    let nextStrikes = resetIp ? 0 : Number(ipRow.lockout_strikes || 0);
    let nextLockedUntil: number | null = null;

    if (nextFailures >= MAX_LOGIN_ATTEMPTS) {
      nextStrikes += 1;
      const lockoutMs = nextStrikes >= 2 ? ESCALATED_LOCKOUT_MS : BASE_LOCKOUT_MS;
      nextLockedUntil = now + lockoutMs;
      nextFailures = 0;
    }

    await admin.from('auth_attempts').upsert({
      key: ipKey,
      failures: nextFailures,
      lockout_strikes: nextStrikes,
      locked_until: nextLockedUntil ? new Date(nextLockedUntil).toISOString() : null,
      last_failure_at: new Date(now).toISOString(),
      window_start: new Date(now).toISOString(),
    });

    const globalWindowStart = globalRow?.window_start ? new Date(globalRow.window_start).getTime() : 0;
    const resetGlobal = !globalRow || now - globalWindowStart > GLOBAL_FAILURE_WINDOW_MS;
    const nextGlobalFailures = resetGlobal ? 1 : Number(globalRow.failures || 0) + 1;
    const nextGlobalLocked = nextGlobalFailures >= MAX_GLOBAL_FAILURES ? now + BASE_LOCKOUT_MS : null;

    await admin.from('auth_attempts').upsert({
      key: globalKey,
      failures: nextGlobalFailures,
      lockout_strikes: 0,
      locked_until: nextGlobalLocked ? new Date(nextGlobalLocked).toISOString() : null,
      last_failure_at: new Date(now).toISOString(),
      window_start: resetGlobal ? new Date(now).toISOString() : globalRow.window_start,
    });

    if (nextLockedUntil) {
      const retryAfterSeconds = Math.ceil((nextLockedUntil - now) / 1000);
      await sleep(450);
      return jsonResponse(
        req,
        {
          success: false,
          locked: true,
          retryAfterSeconds,
          lockedUntil: nextLockedUntil,
          remainingAttempts: 0,
          error: `Límite de ${MAX_LOGIN_ATTEMPTS} intentos alcanzado. Acceso bloqueado temporalmente por seguridad.`,
        },
        429,
        { 'Retry-After': String(retryAfterSeconds) }
      );
    }

    const remainingAttempts = Math.max(0, MAX_LOGIN_ATTEMPTS - nextFailures);
    await sleep(Math.min(1200, 150 + nextFailures * 220));

    return jsonResponse(
      req,
      {
        success: false,
        locked: false,
        remainingAttempts,
        error: `Credenciales incorrectas (distingue mayúsculas y minúsculas). Queda${
          remainingAttempts === 1 ? '' : 'n'
        } ${remainingAttempts} intento${remainingAttempts === 1 ? '' : 's'}.`,
      },
      401
    );
  } catch {
    return jsonResponse(req, { success: false, error: 'Error interno al procesar la autenticación.' }, 500);
  }
});
