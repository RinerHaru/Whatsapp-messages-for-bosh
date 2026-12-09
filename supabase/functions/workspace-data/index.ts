import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const PRIMARY_ADMIN_ID = 'primary_admin';
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_RAW_CSV_LENGTH = 2 * 1024 * 1024;
const MAX_CONTACTS_COUNT = 10000;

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
): Promise<{ valid: boolean; userId?: string }> {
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

  return { valid: true, userId };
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
        { success: false, error: 'Debes iniciar sesión para acceder a tus contactos guardados.' },
        401
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'get';

    if (action === 'get') {
      const { data, error } = await admin
        .from('user_workspaces')
        .select('*')
        .eq('user_id', session.userId)
        .maybeSingle();

      if (error) {
        return jsonResponse(
          req,
          {
            success: false,
            error:
              error.code === '42P01'
                ? 'Falta crear la tabla user_workspaces en Supabase (Paso 1 SQL).'
                : 'No se pudo cargar tu espacio de trabajo guardado.',
          },
          500
        );
      }

      if (!data) {
        return jsonResponse(req, { success: true, found: false, workspace: null });
      }

      return jsonResponse(req, {
        success: true,
        found: true,
        workspace: {
          contacts: Array.isArray(data.contacts) ? data.contacts : [],
          headers: Array.isArray(data.headers) ? data.headers : [],
          columnMapping:
            data.column_mapping && typeof data.column_mapping === 'object'
              ? data.column_mapping
              : {},
          templateConfig:
            data.template_config && typeof data.template_config === 'object'
              ? data.template_config
              : {},
          teamsStatuses:
            data.teams_statuses && typeof data.teams_statuses === 'object'
              ? data.teams_statuses
              : {},
          importMode: data.import_mode === 'replace' ? 'replace' : 'append',
          selectedContactId:
            typeof data.selected_contact_id === 'string' ? data.selected_contact_id : null,
          isSampleData: Boolean(data.is_sample_data),
          rawCsvText: typeof data.raw_csv_text === 'string' ? data.raw_csv_text : '',
          updatedAt: data.updated_at || null,
        },
      });
    }

    if (action === 'save') {
      const ws = body.workspace;
      if (!ws || typeof ws !== 'object') {
        return jsonResponse(req, { success: false, error: 'Datos de espacio de trabajo inválidos.' }, 400);
      }

      if (!Array.isArray(ws.contacts)) {
        return jsonResponse(req, { success: false, error: 'La lista de contactos es inválida.' }, 400);
      }
      if (ws.contacts.length > MAX_CONTACTS_COUNT) {
        return jsonResponse(
          req,
          { success: false, error: `Máximo ${MAX_CONTACTS_COUNT} contactos permitidos por cuenta.` },
          400
        );
      }

      const headers = Array.isArray(ws.headers)
        ? ws.headers.filter((h: unknown): h is string => typeof h === 'string').slice(0, 100)
        : [];
      const columnMapping =
        ws.columnMapping && typeof ws.columnMapping === 'object' && !Array.isArray(ws.columnMapping)
          ? ws.columnMapping
          : {};
      const templateConfig =
        ws.templateConfig && typeof ws.templateConfig === 'object' && !Array.isArray(ws.templateConfig)
          ? ws.templateConfig
          : {};
      const teamsStatuses =
        ws.teamsStatuses && typeof ws.teamsStatuses === 'object' && !Array.isArray(ws.teamsStatuses)
          ? ws.teamsStatuses
          : {};
      const importMode = ws.importMode === 'replace' ? 'replace' : 'append';
      const selectedContactId =
        typeof ws.selectedContactId === 'string' && ws.selectedContactId.trim()
          ? ws.selectedContactId.trim().slice(0, 128)
          : null;
      const isSampleData = Boolean(ws.isSampleData);
      const rawCsvText =
        typeof ws.rawCsvText === 'string' ? ws.rawCsvText.slice(0, MAX_RAW_CSV_LENGTH) : '';
      const updatedAt = new Date().toISOString();

      const { error } = await admin.from('user_workspaces').upsert({
        user_id: session.userId,
        contacts: ws.contacts,
        headers,
        column_mapping: columnMapping,
        template_config: templateConfig,
        teams_statuses: teamsStatuses,
        import_mode: importMode,
        selected_contact_id: selectedContactId,
        is_sample_data: isSampleData,
        raw_csv_text: rawCsvText,
        updated_at: updatedAt,
      });

      if (error) {
        return jsonResponse(
          req,
          {
            success: false,
            error:
              error.code === '42P01'
                ? 'Falta crear la tabla user_workspaces en Supabase (Paso 1 SQL).'
                : 'No se pudo guardar tus contactos en Supabase.',
          },
          500
        );
      }

      return jsonResponse(req, { success: true, updatedAt });
    }

    return jsonResponse(req, { success: false, error: 'Acción inválida.' }, 400);
  } catch {
    return jsonResponse(
      req,
      { success: false, error: 'Error al sincronizar el espacio de trabajo.' },
      500
    );
  }
});
