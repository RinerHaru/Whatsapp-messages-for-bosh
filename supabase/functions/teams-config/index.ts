import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { buildCorsHeaders, jsonResponse } from '../_shared/security.ts';
import { getSupabaseAdmin, verifyAppSession } from '../_shared/auth.ts';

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
    throw new Error(
      `${label}: Falta el parámetro de firma (?...&sig=) de Workflows.`
    );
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
    if (!session.valid) {
      return jsonResponse(
        req,
        { success: false, error: 'Debes iniciar sesión para acceder a esta configuración.' },
        401
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'get';

    if (action === 'get') {
      const { data, error } = await admin
        .from('teams_settings')
        .select('*')
        .eq('id', 'default')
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
      const webhookUrlJuan = validateOptionalWebhookUrl(
        cfg.webhookUrlJuan,
        'Webhook Juan Construye'
      );
      const webhookUrlBosch = validateOptionalWebhookUrl(
        cfg.webhookUrlBosch,
        'Webhook Bosch & Cia'
      );
      const webhookUrlGeneral = validateOptionalWebhookUrl(
        cfg.webhookUrl,
        'Webhook general'
      );
      const compatibilityMode =
        cfg.compatibilityMode === 'workflows' || cfg.compatibilityMode === 'legacy'
          ? cfg.compatibilityMode
          : 'auto';
      const defaultVendedor =
        typeof cfg.defaultVendedor === 'string'
          ? cfg.defaultVendedor.trim().slice(0, 120)
          : '';
      const enabled = Boolean(cfg.enabled);

      const { error } = await admin.from('teams_settings').upsert({
        id: 'default',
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
    const msg =
      err instanceof Error ? err.message : 'Error al procesar configuración de Teams.';
    return jsonResponse(req, { success: false, error: msg }, 400);
  }
});
