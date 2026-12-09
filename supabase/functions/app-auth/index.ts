import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { buildCorsHeaders, jsonResponse } from '../_shared/security.ts';
import {
  BASE_LOCKOUT_MS,
  ESCALATED_LOCKOUT_MS,
  FAILURE_RESET_WINDOW_MS,
  generateRandomSessionId,
  getClientIpHash,
  getSupabaseAdmin,
  getUserAgentHash,
  GLOBAL_FAILURE_WINDOW_MS,
  MAX_GLOBAL_FAILURES,
  MAX_LOGIN_ATTEMPTS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_TTL_MS,
  signSessionId,
  verifyAppSession,
  verifyCredentialsCaseSensitive,
} from '../_shared/auth.ts';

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
        return jsonResponse(
          req,
          { authenticated: false, error: 'Sesión inválida o expirada.' },
          401
        );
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
    const globalLockedUntil = globalRow?.locked_until
      ? new Date(globalRow.locked_until).getTime()
      : 0;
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
          error:
            'Demasiados intentos fallidos. Acceso bloqueado temporalmente por seguridad.',
        },
        429,
        { 'Retry-After': String(retryAfterSeconds) }
      );
    }

    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password || username.length > 128 || password.length > 256) {
      return jsonResponse(
        req,
        { success: false, error: 'Ingresa usuario y contraseña válidos.' },
        400
      );
    }

    const isValid = await verifyCredentialsCaseSensitive(username, password);

    if (isValid) {
      await admin.from('auth_attempts').delete().in('key', [ipKey, globalKey]);

      // Limpiar sesiones expiradas en segundo plano
      await admin
        .from('app_sessions')
        .delete()
        .lt('expires_at', new Date(now).toISOString());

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
        return jsonResponse(
          req,
          { success: false, error: 'No se pudo inicializar la sesión segura.' },
          500
        );
      }

      const sig = await signSessionId(sessionId);
      return jsonResponse(req, {
        success: true,
        token: `${sessionId}.${sig}`,
        expiresAt: expiresAtMs,
        idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
      });
    }

    // Registrar intento fallido en Postgres
    const lastIpFailure = ipRow?.last_failure_at
      ? new Date(ipRow.last_failure_at).getTime()
      : 0;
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

    const globalWindowStart = globalRow?.window_start
      ? new Date(globalRow.window_start).getTime()
      : 0;
    const resetGlobal =
      !globalRow || now - globalWindowStart > GLOBAL_FAILURE_WINDOW_MS;
    const nextGlobalFailures = resetGlobal ? 1 : Number(globalRow.failures || 0) + 1;
    const nextGlobalLocked =
      nextGlobalFailures >= MAX_GLOBAL_FAILURES ? now + BASE_LOCKOUT_MS : null;

    await admin.from('auth_attempts').upsert({
      key: globalKey,
      failures: nextGlobalFailures,
      lockout_strikes: 0,
      locked_until: nextGlobalLocked ? new Date(nextGlobalLocked).toISOString() : null,
      last_failure_at: new Date(now).toISOString(),
      window_start: resetGlobal
        ? new Date(now).toISOString()
        : globalRow.window_start,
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
    return jsonResponse(
      req,
      { success: false, error: 'Error interno al procesar la autenticación.' },
      500
    );
  }
});
