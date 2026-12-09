import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const DEFAULT_USER_DIGEST =
  '896128f9517428b74ce8f36a18fe7749:995baf3f4aa6291ae919d03fae416d3b2ccbf2e1ec84ba28802670d3a15037bb25a21ffdb5d55dab0e10d261cdb864cf6aea461250e2251f3751b353615e6c8b';
const DEFAULT_PASS_DIGEST =
  'c188cf2b11a5b4b8429331b82b98fb66:b67ec528033e16b8fa748487c88f90d8cdf3ce4289e65a3aafb83a000488c9a5c898685f0ed731ff5809a41321bf9e4d5037c5fb8c965084bcfec607552801f3';

const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };

export const MAX_LOGIN_ATTEMPTS = 5;
export const BASE_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutos
export const ESCALATED_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutos tras reincidencia
export const FAILURE_RESET_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 horas
export const GLOBAL_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_GLOBAL_FAILURES = 15;

export const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 horas duración máxima
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos de inactividad
const MAX_ACTIVE_SESSIONS = 12;

// Clave de firma de sesión en memoria (o desde secreto de entorno)
const SESSION_SIGNING_KEY =
  process.env.AUTH_SESSION_SECRET && process.env.AUTH_SESSION_SECRET.length >= 32
    ? process.env.AUTH_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface IpAttemptState {
  failures: number;
  lockoutStrikes: number;
  lockedUntil: number;
  lastFailureAt: number;
}

interface GlobalFailureState {
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

interface SessionRecord {
  id: string;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
  uaHash: string;
}

const ipAttempts = new Map<string, IpAttemptState>();
const globalFailureState: GlobalFailureState = {
  failures: 0,
  windowStart: 0,
  lockedUntil: 0,
};
const activeSessions = new Map<string, SessionRecord>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deriveScryptKey(input: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(input, salt, SCRYPT_KEYLEN, SCRYPT_OPTS, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(derivedKey);
    });
  });
}

function getClientIp(req: Request): string {
  return (req.ip || req.socket.remoteAddress || 'unknown').trim();
}

function hashUserAgent(req: Request): string {
  const ua = String(req.headers['user-agent'] || '').slice(0, 512);
  return crypto.createHash('sha256').update(ua).digest('hex');
}

function timingSafeSha256Compare(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

async function verifyScryptDigest(input: string, storedRecord: string): Promise<boolean> {
  const [salt, expectedHex] = storedRecord.split(':');
  if (!salt || !expectedHex) return false;
  const derived = await deriveScryptKey(input, salt);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

async function verifyCredentialsCaseSensitive(
  username: string,
  password: string
): Promise<boolean> {
  const envUser = process.env.AUTH_USERNAME;
  const envPass = process.env.AUTH_PASSWORD;

  if (envUser && envPass) {
    const userOk = timingSafeSha256Compare(username, envUser);
    const passOk = timingSafeSha256Compare(password, envPass);
    return userOk && passOk;
  }

  // Verificar siempre ambos en paralelo para evitar filtración de usuario por tiempo
  const [userOk, passOk] = await Promise.all([
    verifyScryptDigest(username, DEFAULT_USER_DIGEST),
    verifyScryptDigest(password, DEFAULT_PASS_DIGEST),
  ]);

  return userOk && passOk;
}

function signSessionId(sessionId: string): string {
  return crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sessionId)
    .digest('base64url');
}

function createSession(req: Request): { token: string; expiresAt: number } {
  const now = Date.now();

  // Purgar sesiones expiradas o inactivas
  for (const [id, rec] of activeSessions.entries()) {
    if (now >= rec.expiresAt || now - rec.lastActivityAt >= SESSION_IDLE_TIMEOUT_MS) {
      activeSessions.delete(id);
    }
  }

  // Evitar crecimiento ilimitado de sesiones en memoria
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldestKey = activeSessions.keys().next().value;
    if (!oldestKey) break;
    activeSessions.delete(oldestKey);
  }

  const id = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now + SESSION_TTL_MS;
  activeSessions.set(id, {
    id,
    createdAt: now,
    expiresAt,
    lastActivityAt: now,
    uaHash: hashUserAgent(req),
  });

  const sig = signSessionId(id);
  return {
    token: `${id}.${sig}`,
    expiresAt,
  };
}

function extractVerifiedSession(req: Request): SessionRecord | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') return null;

  const rawToken = parts[1].trim();
  const dotIdx = rawToken.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rawToken.length - 1) return null;

  const sessionId = rawToken.slice(0, dotIdx);
  const providedSig = rawToken.slice(dotIdx + 1);
  const expectedSig = signSessionId(sessionId);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  const record = activeSessions.get(sessionId);
  if (!record) return null;

  const now = Date.now();
  if (now >= record.expiresAt || now - record.lastActivityAt >= SESSION_IDLE_TIMEOUT_MS) {
    activeSessions.delete(sessionId);
    return null;
  }

  // Verificar coincidencia de User-Agent para mitigar robo simple de token entre entornos distintos
  if (!timingSafeSha256Compare(hashUserAgent(req), record.uaHash)) {
    return null;
  }

  record.lastActivityAt = now;
  return record;
}

function getLockoutRemainingMs(ip: string, now: number): number {
  const ipState = ipAttempts.get(ip);
  const ipLockRem = ipState && ipState.lockedUntil > now ? ipState.lockedUntil - now : 0;
  const globalLockRem =
    globalFailureState.lockedUntil > now ? globalFailureState.lockedUntil - now : 0;
  return Math.max(ipLockRem, globalLockRem);
}

function cleanupOldAttemptEntries(now: number): void {
  if (ipAttempts.size <= 2000) return;
  for (const [k, v] of ipAttempts.entries()) {
    if (now - v.lastFailureAt > FAILURE_RESET_WINDOW_MS && v.lockedUntil <= now) {
      ipAttempts.delete(k);
    }
  }
}

export async function handleLoginRequest(req: Request, res: Response): Promise<Response> {
  const clientIp = getClientIp(req);
  const now = Date.now();
  cleanupOldAttemptEntries(now);

  const activeLockMs = getLockoutRemainingMs(clientIp, now);
  if (activeLockMs > 0) {
    const retryAfterSeconds = Math.max(1, Math.ceil(activeLockMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      locked: true,
      retryAfterSeconds,
      lockedUntil: now + activeLockMs,
      remainingAttempts: 0,
      error: `Demasiados intentos fallidos. Acceso bloqueado temporalmente por seguridad.`,
    });
  }

  const body = req.body || {};
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password || username.length > 128 || password.length > 256) {
    return res.status(400).json({
      success: false,
      error: 'Ingresa usuario y contraseña válidos.',
    });
  }

  const isValid = await verifyCredentialsCaseSensitive(username, password);

  if (isValid) {
    ipAttempts.delete(clientIp);
    globalFailureState.failures = 0;
    globalFailureState.lockedUntil = 0;

    const session = createSession(req);
    return res.json({
      success: true,
      token: session.token,
      expiresAt: session.expiresAt,
      idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
    });
  }

  // Registrar fallo por IP y globalmente
  const existing = ipAttempts.get(clientIp);
  let state: IpAttemptState;
  if (!existing || now - existing.lastFailureAt > FAILURE_RESET_WINDOW_MS) {
    state = {
      failures: 0,
      lockoutStrikes: 0,
      lockedUntil: 0,
      lastFailureAt: now,
    };
  } else {
    state = existing;
  }

  state.failures += 1;
  state.lastFailureAt = now;

  if (
    !globalFailureState.windowStart ||
    now - globalFailureState.windowStart > GLOBAL_FAILURE_WINDOW_MS
  ) {
    globalFailureState.windowStart = now;
    globalFailureState.failures = 1;
  } else {
    globalFailureState.failures += 1;
  }

  if (globalFailureState.failures >= MAX_GLOBAL_FAILURES) {
    globalFailureState.lockedUntil = now + BASE_LOCKOUT_MS;
  }

  if (state.failures >= MAX_LOGIN_ATTEMPTS) {
    state.lockoutStrikes += 1;
    const lockoutMs =
      state.lockoutStrikes >= 2 ? ESCALATED_LOCKOUT_MS : BASE_LOCKOUT_MS;
    state.lockedUntil = now + lockoutMs;
    state.failures = 0;
    ipAttempts.set(clientIp, state);

    const retryAfterSeconds = Math.ceil(lockoutMs / 1000);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    await sleep(450);

    return res.status(429).json({
      success: false,
      locked: true,
      retryAfterSeconds,
      lockedUntil: state.lockedUntil,
      remainingAttempts: 0,
      error: `Límite de ${MAX_LOGIN_ATTEMPTS} intentos alcanzado. Acceso bloqueado temporalmente por seguridad.`,
    });
  }

  ipAttempts.set(clientIp, state);
  const remainingAttempts = Math.max(0, MAX_LOGIN_ATTEMPTS - state.failures);

  // Retraso progresivo anti fuerza bruta (250ms -> 1100ms)
  const delayMs = Math.min(1200, 150 + state.failures * 220);
  await sleep(delayMs);

  return res.status(401).json({
    success: false,
    locked: false,
    remainingAttempts,
    error: `Credenciales incorrectas (distingue mayúsculas y minúsculas). Queda${
      remainingAttempts === 1 ? '' : 'n'
    } ${remainingAttempts} intento${remainingAttempts === 1 ? '' : 's'}.`,
  });
}

export function handleSessionCheckRequest(req: Request, res: Response): Response {
  const session = extractVerifiedSession(req);
  if (!session) {
    return res.status(401).json({
      authenticated: false,
      error: 'Sesión inválida o expirada.',
    });
  }
  return res.json({
    authenticated: true,
    expiresAt: session.expiresAt,
    idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
  });
}

export function handleLogoutRequest(req: Request, res: Response): Response {
  const session = extractVerifiedSession(req);
  if (session) {
    activeSessions.delete(session.id);
  }
  return res.json({ success: true });
}

export function requireAuthenticatedSession(
  req: Request,
  res: Response,
  next: NextFunction
): Response | void {
  const session = extractVerifiedSession(req);
  if (!session) {
    return res.status(401).json({
      success: false,
      error: 'Debes iniciar sesión para realizar esta operación.',
    });
  }
  return next();
}
