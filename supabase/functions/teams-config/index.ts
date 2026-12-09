import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const PRIMARY_ADMIN_ID = 'primary_admin';
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const ALLOWED_MICROSOFT_HOST_SUFFIXES = [
  '.webhook.office.com',
  '.logic.azure.com',
  '.api.powerplatform.com',
  '.api.powerplatform.us',
  '.powerautomate.com',
  '.flow.microsoft.com',
];

const ALLOWED_EXACT_MICROSOFT_HOSTS = new Set([
  'outlook.office.com',
  'outlook.office365.com',
]);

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

async function verifyAppSession(
  req: Request,
  admin: SupabaseClient
): Promise<{ valid: boolean; sessionId?: string; userId?: string }> {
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
    .select('id, user_id, ua_hash, expires_at, last_activity_at')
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

  const ua = (req.headers.get('user-agent') || '').slice(0, 512);
  const uaHash = await sha256Hex(`ua:${ua}`);
  if (!(await timingSafeSha256Compare(uaHash, row.ua_hash))) {
    return { valid: false };
  }

  const userId = typeof row.user_id === 'string' && row.user_id ? row.user_id : PRIMARY_ADMIN_ID;
  if (userId !== PRIMARY_ADMIN_ID) {
    const { data: userRow } = await admin
      .from('app_users')
      .select('active')
      .eq('id', userId)
      .maybeSingle();
    if (!userRow || !userRow.active) {
      await admin.from('app_sessions').delete().eq('id', sessionId);
      return { valid: false };
    }
  }

  await admin
    .from('app_sessions')
    .update({ last_activity_at: new Date(now).toISOString() })
    .eq('id', sessionId);

  return { valid: true, sessionId, userId };
}

function validateOptionalWebhookUrl(raw: unknown, label: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label}: La URL no tiene un formato válido.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${label}: La URL debe utilizar HTTPS.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label}: La URL no debe incluir credenciales.`);
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const isOfficial =
    ALLOWED_EXACT_MICROSOFT_HOSTS.has(host) ||
    ALLOWED_MICROSOFT_HOST_SUFFIXES.some((s) => host.endsWith(s));
  if (!isOfficial) {
    throw new Error(`${label}: Debe ser un dominio oficial de Microsoft Teams.`);
  }

  const isLegacy =
    host.endsWith('.webhook.office.com') || ALLOWED_EXACT_MICROSOFT_HOSTS.has(host);
  if (!isLegacy && !parsed.searchParams.get('sig')) {
    throw new Error(`${label}: Falta el parámetro de firma (?...&sig=) de Workflows.`);
  }

  return trimmed;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { success: false, error: 'Método no permitido.' }, 405);
  }

  try {
    const admin = getSupabaseAdmin();
    const session = await verifyAppSession(req, admin);
    if (!session.valid || !session.userId) {
      return jsonResponse(
        req,
        { success: false, error: 'Debes iniciar sesión para acceder a esta configuración.' },
        401
      );
    }

    const settingsKey = session.userId === PRIMARY_ADMIN_ID ? 'default' : session.userId;
    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'get';

    if (action === 'get') {
      const { data, error } = await admin
        .from('teams_settings')
        .select('*')
        .eq('id', settingsKey)
        .maybeSingle();

      if (error) {
        return jsonResponse(
          req,
          { success: false, error: 'No se pudo leer la configuración en Supabase.' },
          500
        );
      }

      return jsonResponse(req, {
        success: true,
        config: {
          enabled: Boolean(data?.enabled),
          webhookUrlJuan: data?.webhook_url_juan || '',
          webhookUrlBosch: data?.webhook_url_bosch || '',
          webhookUrl: data?.webhook_url_general || '',
          compatibilityMode:
            data?.compatibility_mode === 'workflows' ||
            data?.compatibility_mode === 'legacy'
              ? data.compatibility_mode
              : 'auto',
          defaultVendedor: data?.default_vendedor || '',
        },
      });
    }

    if (action === 'save') {
      const cfg = body.config || {};
      const webhookUrlJuan = validateOptionalWebhookUrl(cfg.webhookUrlJuan, 'Webhook Juan Construye');
      const webhookUrlBosch = validateOptionalWebhookUrl(cfg.webhookUrlBosch, 'Webhook Bosch & Cia');
      const webhookUrlGeneral = validateOptionalWebhookUrl(cfg.webhookUrl, 'Webhook general');
      const compatibilityMode =
        cfg.compatibilityMode === 'workflows' || cfg.compatibilityMode === 'legacy'
          ? cfg.compatibilityMode
          : 'auto';
      const defaultVendedor =
        typeof cfg.defaultVendedor === 'string' ? cfg.defaultVendedor.trim().slice(0, 120) : '';
      const enabled = Boolean(cfg.enabled);

      const { error } = await admin.from('teams_settings').upsert({
        id: settingsKey,
        enabled,
        webhook_url_juan: webhookUrlJuan,
        webhook_url_bosch: webhookUrlBosch,
        webhook_url_general: webhookUrlGeneral,
        compatibility_mode: compatibilityMode,
        default_vendedor: defaultVendedor,
        updated_at: new Date().toISOString(),
      });

      if (error) {
        return jsonResponse(
          req,
          { success: false, error: 'No se pudo guardar la configuración en Supabase.' },
          500
        );
      }

      return jsonResponse(req, {
        success: true,
        config: {
          enabled,
          webhookUrlJuan,
          webhookUrlBosch,
          webhookUrl: webhookUrlGeneral,
          compatibilityMode,
          defaultVendedor,
        },
      });
    }

    return jsonResponse(req, { success: false, error: 'Acción inválida.' }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error al procesar configuración de Teams.';
    return jsonResponse(req, { success: false, error: msg }, 400);
  }
});
