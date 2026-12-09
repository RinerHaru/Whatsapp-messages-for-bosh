export interface SupabaseConnectionConfig {
  url: string;
  anonKey: string;
  source: 'env' | 'browser' | 'none';
}

const SUPABASE_CONN_STORAGE_KEY = 'whatsapp_notifier_supabase_conn_v1';

function getEnvSupabaseConfig(): { url: string; anonKey: string } {
  const metaEnv = (
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      : undefined
  );
  const envUrl = metaEnv?.VITE_SUPABASE_URL ? String(metaEnv.VITE_SUPABASE_URL).trim() : '';
  const envAnon = metaEnv?.VITE_SUPABASE_ANON_KEY ? String(metaEnv.VITE_SUPABASE_ANON_KEY).trim() : '';
  return { url: envUrl.replace(/\/+$/, ''), anonKey: envAnon };
}

export function isServiceRoleOrSecretKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sb_secret_')) return true;

  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      const payload = JSON.parse(window.atob(padded));
      if (payload && payload.role === 'service_role') {
        return true;
      }
    } catch {
      // No es un JWT decodificable; permitir
    }
  }
  return false;
}

export function validateSupabaseConnectionInput(
  rawUrl: string,
  rawAnonKey: string
): { url: string; anonKey: string } {
  const cleanUrl = rawUrl.trim().replace(/\/+$/, '');
  const cleanKey = rawAnonKey.trim();

  if (!cleanUrl || !cleanKey) {
    throw new Error('Ingresa tanto la URL del proyecto como la clave pública (anon).');
  }

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error('La URL de Supabase no tiene un formato válido.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('La URL de Supabase debe comenzar con https://');
  }

  if (isServiceRoleOrSecretKey(cleanKey)) {
    throw new Error(
      'Por seguridad, nunca pegues la clave secreta (service_role). Usa únicamente la clave pública "anon" o "publishable".'
    );
  }

  return {
    url: `${parsed.protocol}//${parsed.host}`,
    anonKey: cleanKey,
  };
}

export function getSupabaseConnection(): SupabaseConnectionConfig {
  const envCfg = getEnvSupabaseConfig();
  if (envCfg.url && envCfg.anonKey) {
    return { url: envCfg.url, anonKey: envCfg.anonKey, source: 'env' };
  }

  try {
    const raw = localStorage.getItem(SUPABASE_CONN_STORAGE_KEY);
    if (!raw) return { url: '', anonKey: '', source: 'none' };
    const parsed = JSON.parse(raw);
    const url = typeof parsed?.url === 'string' ? parsed.url.trim().replace(/\/+$/, '') : '';
    const anonKey = typeof parsed?.anonKey === 'string' ? parsed.anonKey.trim() : '';
    if (url && anonKey && !isServiceRoleOrSecretKey(anonKey)) {
      return { url, anonKey, source: 'browser' };
    }
  } catch {
    // Ignorar errores de almacenamiento
  }

  return { url: '', anonKey: '', source: 'none' };
}

export function hasSupabaseConnection(): boolean {
  const cfg = getSupabaseConnection();
  return Boolean(cfg.url && cfg.anonKey);
}

export function saveSupabaseConnection(rawUrl: string, rawAnonKey: string): SupabaseConnectionConfig {
  const { url, anonKey } = validateSupabaseConnectionInput(rawUrl, rawAnonKey);
  try {
    localStorage.setItem(
      SUPABASE_CONN_STORAGE_KEY,
      JSON.stringify({ url, anonKey })
    );
  } catch {
    throw new Error('No se pudo guardar la configuración de Supabase en este navegador.');
  }
  return { url, anonKey, source: 'browser' };
}

export function clearSupabaseConnection(): void {
  try {
    localStorage.removeItem(SUPABASE_CONN_STORAGE_KEY);
  } catch {
    // Ignorar
  }
}

export async function invokeSupabaseEdgeFunction<T = Record<string, unknown>>(
  functionName: string,
  body: Record<string, unknown>,
  options: {
    sessionToken?: string | null;
    timeoutMs?: number;
    overrideConfig?: { url: string; anonKey: string };
  } = {}
): Promise<{ status: number; ok: boolean; data: T | null }> {
  const cfg = options.overrideConfig || getSupabaseConnection();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('El proyecto de Supabase no está configurado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: cfg.anonKey,
      Authorization: `Bearer ${cfg.anonKey}`,
    };

    if (options.sessionToken) {
      headers['x-app-session'] = options.sessionToken;
    }

    const res = await fetch(`${cfg.url}/functions/v1/${functionName}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const data = contentType.includes('application/json')
      ? ((await res.json().catch(() => null)) as T | null)
      : null;

    return {
      status: res.status,
      ok: res.ok,
      data,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Tiempo de espera agotado al conectar con "${functionName}" en Supabase.`);
    }
    const msg = err instanceof Error ? err.message : '';
    if (err instanceof TypeError || msg.toLowerCase().includes('failed to fetch')) {
      throw new Error(
        `No se pudo conectar con la función "${functionName}" en Supabase (Failed to fetch / bloqueo CORS). Verifica en tu panel de Supabase → Edge Functions que "${functionName}" esté desplegada con el código actual y que tenga desactivado "Verify JWT" en su configuración.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function testSupabaseEdgeConnection(
  rawUrl: string,
  rawAnonKey: string
): Promise<{ ok: boolean; message: string; needsDeploy?: boolean }> {
  const { url, anonKey } = validateSupabaseConnectionInput(rawUrl, rawAnonKey);

  try {
    const res = await invokeSupabaseEdgeFunction<{ ok?: boolean; error?: string }>(
      'app-auth',
      { action: 'status' },
      { overrideConfig: { url, anonKey }, timeoutMs: 10000 }
    );

    if (res.ok && res.data?.ok) {
      const otherFunctions = [
        'teams-config',
        'teams-webhook',
        'fetch-spreadsheet',
        'workspace-data',
      ] as const;

      const checks = await Promise.all(
        otherFunctions.map(async (fnName) => {
          try {
            const checkRes = await invokeSupabaseEdgeFunction<{
              success?: boolean;
              error?: string;
              message?: string;
            }>(
              fnName,
              { action: 'status' },
              { overrideConfig: { url, anonKey }, timeoutMs: 8000 }
            );
            // Nuestras funciones responden 401 JSON con { success: false, error: ... } cuando no hay sesión
            const isReachableAppFn =
              checkRes.status === 401 &&
              checkRes.data !== null &&
              checkRes.data.success === false &&
              typeof checkRes.data.error === 'string';
            return {
              fnName,
              ok: checkRes.ok || isReachableAppFn,
              reason:
                checkRes.status === 404
                  ? 'no desplegada (404)'
                  : checkRes.status === 401 && !isReachableAppFn
                  ? 'Verify JWT activado'
                  : `HTTP ${checkRes.status}`,
            };
          } catch {
            return {
              fnName,
              ok: false,
              reason: 'no desplegada o con Verify JWT activado',
            };
          }
        })
      );

      const pending = checks.filter((c) => !c.ok);
      if (pending.length > 0) {
        const list = pending.map((p) => `${p.fnName} (${p.reason})`).join(', ');
        return {
          ok: false,
          needsDeploy: true,
          message: `app-auth responde bien, pero faltan o bloquean CORS las funciones: ${list}. Despliégalas en la pestaña "2. Guía SQL y Funciones Edge" y desactiva "Verify JWT" en cada una.`,
        };
      }

      return {
        ok: true,
        message: 'Conexión verificada con las 5 funciones Edge de tu proyecto Supabase.',
      };
    }

    if (res.status === 404) {
      return {
        ok: false,
        needsDeploy: true,
        message:
          'El proyecto Supabase responde, pero falta desplegar las Edge Functions (app-auth devolvió HTTP 404). Sigue la pestaña "2. Guía SQL y Funciones Edge".',
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        message: 'La clave pública (anon) fue rechazada por Supabase o falta desactivar "Verify JWT" en app-auth.',
      };
    }

    return {
      ok: false,
      message: res.data?.error || `Supabase respondió con estado HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      needsDeploy: true,
      message:
        err instanceof Error
          ? err.message
          : 'No se pudo conectar con la URL de Supabase.',
    };
  }
}
