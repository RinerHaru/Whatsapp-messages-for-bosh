import { Contact, TeamsCompatibilityMode, TeamsWebhookConfig } from '../types';
import { detectEmpresaFromRemito } from './empresaDetector';
import { getAuthHeaders, getAuthToken, notifyUnauthorized } from './authClient';
import { hasSupabaseConnection, invokeSupabaseEdgeFunction } from './supabaseConfig';

const TEAMS_STORAGE_KEY = 'whatsapp_notifier_teams_webhook_v1';

export const DEFAULT_TEAMS_CONFIG: TeamsWebhookConfig = {
  enabled: false,
  webhookUrlJuan: '',
  webhookUrlBosch: '',
  webhookUrl: '',
  compatibilityMode: 'auto',
  defaultVendedor: '',
};

function sanitizeLoadedConfig(raw: unknown): TeamsWebhookConfig {
  const parsed = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mode: TeamsCompatibilityMode =
    parsed.compatibilityMode === 'workflows' || parsed.compatibilityMode === 'legacy'
      ? parsed.compatibilityMode
      : 'auto';

  return {
    enabled: Boolean(parsed.enabled),
    webhookUrlJuan: typeof parsed.webhookUrlJuan === 'string' ? parsed.webhookUrlJuan : '',
    webhookUrlBosch: typeof parsed.webhookUrlBosch === 'string' ? parsed.webhookUrlBosch : '',
    webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : '',
    compatibilityMode: mode,
    defaultVendedor: typeof parsed.defaultVendedor === 'string' ? parsed.defaultVendedor : '',
  };
}

export function loadTeamsConfig(): TeamsWebhookConfig {
  try {
    const raw = localStorage.getItem(TEAMS_STORAGE_KEY);
    if (!raw) return DEFAULT_TEAMS_CONFIG;
    return sanitizeLoadedConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_TEAMS_CONFIG;
  }
}

export async function loadProtectedTeamsConfig(): Promise<{
  config: TeamsWebhookConfig;
  source: 'supabase' | 'local';
}> {
  if (!hasSupabaseConnection()) {
    try {
      const apiRes = await fetch('/api/teams-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ action: 'get' }),
      });

      if (apiRes.status === 401) {
        notifyUnauthorized();
        throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
      }

      if (apiRes.ok) {
        const data = await apiRes.json().catch(() => null);
        if (data?.success && data.config) {
          return { config: sanitizeLoadedConfig(data.config), source: 'local' };
        }
      }
    } catch {
      // Fallback a almacenamiento local si el endpoint no existe
    }

    return { config: loadTeamsConfig(), source: 'local' };
  }

  const res = await invokeSupabaseEdgeFunction<{
    success?: boolean;
    config?: TeamsWebhookConfig;
    error?: string;
  }>('teams-config', { action: 'get' }, { sessionToken: getAuthToken() });

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
  }

  if (res.ok && res.data?.success && res.data.config) {
    try {
      localStorage.removeItem(TEAMS_STORAGE_KEY);
    } catch {
      // Ignorar
    }
    return {
      config: sanitizeLoadedConfig(res.data.config),
      source: 'supabase',
    };
  }

  throw new Error(
    res.data?.error ||
      `No se pudo cargar la configuración de Teams desde Supabase (HTTP ${res.status}).`
  );
}

export async function saveProtectedTeamsConfig(
  config: TeamsWebhookConfig
): Promise<{ savedTo: 'supabase' | 'local' }> {
  if (!hasSupabaseConnection()) {
    try {
      const apiRes = await fetch('/api/teams-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ action: 'save', config }),
      });

      if (apiRes.status === 401) {
        notifyUnauthorized();
        throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
      }

      if (apiRes.ok) {
        return { savedTo: 'local' };
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('sesión')) throw err;
    }

    saveTeamsConfig(config);
    return { savedTo: 'local' };
  }

  const res = await invokeSupabaseEdgeFunction<{
    success?: boolean;
    config?: TeamsWebhookConfig;
    error?: string;
  }>(
    'teams-config',
    { action: 'save', config },
    { sessionToken: getAuthToken() }
  );

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
  }

  if (res.status === 404) {
    throw new Error(
      'La función teams-config no está desplegada aún en tu proyecto Supabase (HTTP 404).'
    );
  }

  if (!res.ok || !res.data?.success) {
    throw new Error(
      res.data?.error ||
        `No se pudo guardar la configuración de Teams en Supabase (HTTP ${res.status}).`
    );
  }

  try {
    localStorage.removeItem(TEAMS_STORAGE_KEY);
  } catch {
    // Ignorar
  }

  return { savedTo: 'supabase' };
}

export function hasAnyTeamsWebhookConfigured(config?: TeamsWebhookConfig): boolean {
  if (!config) return false;
  return Boolean(
    config.webhookUrlJuan.trim() ||
      config.webhookUrlBosch.trim() ||
      config.webhookUrl.trim()
  );
}

export interface ResolvedTeamsTarget {
  empresa?: string;
  targetChannel: 'Juan Construye' | 'Bosch & Cia' | 'General';
  webhookUrl: string;
  missingReason?: string;
}

export function resolveTeamsTargetForContact(
  contact: Contact,
  teamsConfig: TeamsWebhookConfig,
  fallbackEmpresa?: string
): ResolvedTeamsTarget {
  let detectedEmpresa: string | undefined = contact.empresa;

  if (!detectedEmpresa && contact.datosExtra) {
    for (const [k, v] of Object.entries(contact.datosExtra)) {
      const lk = k.toLowerCase();
      if (lk.includes('empresa') || lk.includes('compan') || lk.includes('razon')) {
        if (v && String(v).trim()) {
          detectedEmpresa = String(v).trim();
          break;
        }
      }
    }
  }

  if (!detectedEmpresa) {
    const reDetected = detectEmpresaFromRemito(contact.pedido, contact.datosExtra);
    if (reDetected.empresa) {
      detectedEmpresa = reDetected.empresa;
    }
  }

  const lowerEmpresa = (detectedEmpresa || '').toLowerCase();

  if (
    detectedEmpresa === 'Juan Construye' ||
    lowerEmpresa.includes('juan') ||
    lowerEmpresa.includes('construye')
  ) {
    const url = teamsConfig.webhookUrlJuan.trim() || teamsConfig.webhookUrl.trim();
    return {
      empresa: 'Juan Construye',
      targetChannel: 'Juan Construye',
      webhookUrl: url,
      missingReason: url
        ? undefined
        : 'Falta configurar el webhook de Microsoft Teams para Juan Construye.',
    };
  }

  if (
    detectedEmpresa === 'Bosch & Cia' ||
    lowerEmpresa.includes('bosch')
  ) {
    const url = teamsConfig.webhookUrlBosch.trim() || teamsConfig.webhookUrl.trim();
    return {
      empresa: 'Bosch & Cia',
      targetChannel: 'Bosch & Cia',
      webhookUrl: url,
      missingReason: url
        ? undefined
        : 'Falta configurar el webhook de Microsoft Teams para Bosch & Cia.',
    };
  }

  const generalUrl = teamsConfig.webhookUrl.trim();
  return {
    empresa: detectedEmpresa || fallbackEmpresa || undefined,
    targetChannel: 'General',
    webhookUrl: generalUrl,
    missingReason: generalUrl
      ? undefined
      : 'Este contacto no está asociado a Bosch & Cia ni a Juan Construye y no hay webhook general configurado.',
  };
}

export function saveTeamsConfig(config: TeamsWebhookConfig): void {
  try {
    localStorage.setItem(TEAMS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

export type DetectedUrlCompatibility =
  | { kind: 'empty'; label: string }
  | { kind: 'workflows'; label: string }
  | { kind: 'legacy'; label: string }
  | { kind: 'invalid'; label: string; reason: string };

export function detectTeamsUrlType(rawUrl: string): DetectedUrlCompatibility {
  const trimmed = rawUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
  if (!trimmed) {
    return { kind: 'empty', label: 'Sin URL configurada' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      kind: 'invalid',
      label: 'URL inválida',
      reason: 'Pega una dirección web completa iniciada en https://',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      kind: 'invalid',
      label: 'Requiere HTTPS',
      reason: 'La URL del webhook de Teams debe comenzar con https://',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host.endsWith('.webhook.office.com') ||
    host === 'outlook.office.com' ||
    host === 'outlook.office365.com'
  ) {
    return {
      kind: 'legacy',
      label: 'Conector Clásico de Office 365 detectado',
    };
  }

  if (
    host.endsWith('.api.powerplatform.com') ||
    host.endsWith('.api.powerplatform.us') ||
    host.endsWith('.powerautomate.com') ||
    host.endsWith('.flow.microsoft.com') ||
    host.endsWith('.logic.azure.com')
  ) {
    if (!parsed.searchParams.get('sig')) {
      return {
        kind: 'invalid',
        label: 'URL de Workflows incompleta',
        reason:
          'Falta el parámetro de firma (?...&sig=). Copia la URL HTTP POST completa desde Teams > Workflows.',
      };
    }

    return {
      kind: 'workflows',
      label: host.endsWith('.logic.azure.com')
        ? 'Workflows antiguo (logic.azure.com — usa api.powerplatform.com si falla)'
        : 'Workflows / Power Automate detectado',
    };
  }

  return {
    kind: 'invalid',
    label: 'Dominio no reconocido',
    reason:
      'Debe ser un enlace oficial de Workflows (api.powerplatform.com / Power Automate) o Incoming Webhook de Office 365.',
  };
}

export function maskWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const pathSegments = parsed.pathname.split('/').filter(Boolean);
    const previewPath = pathSegments.length > 0 ? `/${pathSegments[0]}/…` : '';
    return `${parsed.protocol}//${parsed.hostname}${previewPath}`;
  } catch {
    return trimmed.length > 36 ? `${trimmed.slice(0, 24)}…${trimmed.slice(-8)}` : trimmed;
  }
}

function normalizeHeaderKey(key: string): string {
  return key
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractVendedorFromContact(
  contact: Contact,
  defaultVendedor?: string
): string {
  if (contact.datosExtra) {
    const entries = Object.entries(contact.datosExtra);

    // 1. Coincidencia exacta preferida
    for (const [key, val] of entries) {
      const norm = normalizeHeaderKey(key);
      if (
        (norm === 'vendedor' ||
          norm === 'nombre vendedor' ||
          norm === 'asesor' ||
          norm === 'ejecutivo' ||
          norm === 'comercial') &&
        val &&
        String(val).trim()
      ) {
        return String(val).trim();
      }
    }

    // 2. Coincidencia parcial segura
    for (const [key, val] of entries) {
      const norm = normalizeHeaderKey(key);
      if (
        (norm.includes('vendedor') || norm.includes('asesor') || norm.includes('ejecutivo')) &&
        !norm.includes('telefono') &&
        !norm.includes('email') &&
        !norm.includes('correo') &&
        val &&
        String(val).trim()
      ) {
        return String(val).trim();
      }
    }
  }

  const fallback = (defaultVendedor || '').trim();
  return fallback || 'No especificado';
}

export function extractFacturaFromContact(contact: Contact): string {
  if (contact.facturas && contact.facturas.length > 0) {
    return contact.facturas.join(', ');
  }

  if (contact.datosExtra) {
    const entries = Object.entries(contact.datosExtra);

    // 1. Coincidencia exacta preferida para número de factura
    for (const [key, val] of entries) {
      const norm = normalizeHeaderKey(key);
      if (
        (norm === 'nro factura' ||
          norm === 'nro de factura' ||
          norm === 'numero factura' ||
          norm === 'numero de factura' ||
          norm === 'n factura' ||
          norm === 'factura' ||
          norm === 'comprobante') &&
        val &&
        String(val).trim()
      ) {
        return String(val).trim();
      }
    }

    // 2. Coincidencia parcial excluyendo campos de dirección/fecha/importe
    for (const [key, val] of entries) {
      const norm = normalizeHeaderKey(key);
      if (
        (norm.includes('factura') || norm.includes('comprobante')) &&
        !norm.includes('dir') &&
        !norm.includes('fecha') &&
        !norm.includes('monto') &&
        !norm.includes('total') &&
        !norm.includes('tipo') &&
        !norm.includes('importe') &&
        val &&
        String(val).trim()
      ) {
        return String(val).trim();
      }
    }
  }

  return 'Sin factura';
}

export function extractRemitoFromContact(contact: Contact): string | undefined {
  if (contact.remitos && contact.remitos.length > 0) {
    return contact.remitos.join(', ');
  }
  return contact.pedido && contact.pedido !== 'Sin número' ? contact.pedido : undefined;
}

export function formatTeamsTimestamp(date: Date = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat('es-UY', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
    return `${formatted} hs`;
  } catch {
    return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })} hs`;
  }
}

export interface TeamsNotificationResponse {
  success: boolean;
  formatUsed?: 'workflows' | 'legacy';
  statusCode?: number;
  message?: string;
  error?: string;
  targetChannel?: 'Juan Construye' | 'Bosch & Cia' | 'General';
}

function buildClientFallbackPayload(params: {
  webhookUrl: string;
  compatibilityMode: TeamsCompatibilityMode;
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  notSentReason?: string;
  isTest?: boolean;
}): { formatUsed: 'workflows' | 'legacy'; payload: Record<string, unknown> } {
  const detected = detectTeamsUrlType(params.webhookUrl);
  const formatUsed: 'workflows' | 'legacy' =
    params.compatibilityMode === 'workflows' || params.compatibilityMode === 'legacy'
      ? params.compatibilityMode
      : detected.kind === 'legacy'
      ? 'legacy'
      : 'workflows';

  const hasMultipleFacturas = Boolean(params.factura && params.factura.includes(','));
  const hasMultipleRemitos = Boolean(params.remito && params.remito.includes(','));
  const facturaLabel = hasMultipleFacturas ? 'N° de Facturas' : 'N° de Factura';
  const remitoLabel = hasMultipleRemitos ? 'N° de Remitos' : 'N° de Remito';

  const facts = [
    ...(params.empresa
      ? [{ name: 'Empresa', title: 'Empresa:', value: params.empresa }]
      : []),
    { name: 'Cliente', title: 'Cliente:', value: params.cliente || 'Cliente sin especificar' },
    { name: 'Vendedor', title: 'Vendedor:', value: params.vendedor || 'No especificado' },
    { name: facturaLabel, title: `${facturaLabel}:`, value: params.factura || 'Sin factura' },
    ...(params.remito && params.remito !== params.factura
      ? [{ name: remitoLabel, title: `${remitoLabel}:`, value: params.remito }]
      : []),
    ...(params.notSentReason
      ? [
          { name: 'Estado', title: 'Estado:', value: 'No enviado por WhatsApp' },
          { name: 'Motivo', title: 'Motivo:', value: params.notSentReason },
        ]
      : []),
    { name: 'Fecha y hora', title: 'Fecha y hora:', value: params.fechaHora },
  ];

  const isNotSent = Boolean(params.notSentReason);

  if (formatUsed === 'legacy') {
    const themeColor = params.isTest
      ? '4F46E5'
      : isNotSent
      ? 'E20015'
      : '10B981';

    return {
      formatUsed,
      payload: {
        '@type': 'MessageCard',
        '@context': 'http://schema.org/extensions',
        themeColor,
        summary: params.isTest
          ? `Prueba de conexión${params.empresa ? ` - ${params.empresa}` : ''}`
          : isNotSent
          ? `Cliente no Avisado${params.empresa ? ` (${params.empresa})` : ''}: ${params.cliente}`
          : `Aviso WhatsApp${params.empresa ? ` (${params.empresa})` : ''}: ${params.cliente}`,
        sections: [
          {
            activityTitle: params.isTest
              ? `Prueba de conexión${params.empresa ? ` — ${params.empresa}` : ''}`
              : isNotSent
              ? `Cliente no Avisado${params.empresa ? ` — ${params.empresa}` : ''}`
              : `Aviso enviado por WhatsApp${params.empresa ? ` — ${params.empresa}` : ''}`,
            activitySubtitle: params.empresa ? `Canal ${params.empresa}` : 'Registro automático de envío',
            facts: facts.map(({ name, value }) => ({ name, value })),
            markdown: true,
          },
        ],
      },
    };
  }

  return {
    formatUsed,
    payload: {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              {
                type: 'Container',
                style: 'emphasis',
                bleed: true,
                items: [
                  {
                    type: 'TextBlock',
                    text: params.isTest
                      ? `Prueba de conexión${params.empresa ? ` — ${params.empresa}` : ''}`
                      : isNotSent
                      ? `Cliente no Avisado${params.empresa ? ` — ${params.empresa}` : ''}`
                      : `Aviso enviado por WhatsApp${params.empresa ? ` — ${params.empresa}` : ''}`,
                    weight: 'Bolder',
                    size: 'Medium',
                    color: params.isTest
                      ? 'Accent'
                      : isNotSent
                      ? 'Attention'
                      : 'Good',
                    wrap: true,
                  },
                  ...(params.empresa
                    ? [
                        {
                          type: 'TextBlock',
                          text: `Canal asignado: ${params.empresa}`,
                          isSubtle: true,
                          spacing: 'None',
                          size: 'Small',
                          wrap: true,
                        },
                      ]
                    : []),
                ],
              },
              {
                type: 'FactSet',
                separator: true,
                spacing: 'Medium',
                facts: facts.map(({ title, value }) => ({ title, value })),
              },
            ],
          },
        },
      ],
    },
  };
}

export async function postToTeamsWebhook(params: {
  webhookUrl: string;
  compatibilityMode: TeamsCompatibilityMode;
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  notSentReason?: string;
  isTest?: boolean;
}): Promise<TeamsNotificationResponse> {
  if (hasSupabaseConnection()) {
    try {
      const res = await invokeSupabaseEdgeFunction<TeamsNotificationResponse>(
        'teams-webhook',
        params,
        { sessionToken: getAuthToken(), timeoutMs: 15000 }
      );

      if (res.status === 401) {
        notifyUnauthorized();
        return {
          success: false,
          error: 'Tu sesión expiró por seguridad. Inicia sesión nuevamente.',
        };
      }

      if (res.status === 404) {
        return {
          success: false,
          error:
            'La función teams-webhook no está desplegada aún en tu proyecto Supabase (HTTP 404). Despliégala desde "Conectar proyecto Supabase".',
        };
      }

      if (res.data) {
        if (!res.ok || !res.data.success) {
          return {
            success: false,
            error:
              res.data.error || `Error al enviar a Microsoft Teams (HTTP ${res.status}).`,
          };
        }
        return res.data;
      }

      return {
        success: false,
        error: `Supabase respondió con estado inesperado (HTTP ${res.status}).`,
      };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo conectar con Supabase para enviar el aviso a Teams.',
      };
    }
  }

  let backendStatus = 0;

  try {
    const res = await fetch('/api/teams-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(params),
    });
    backendStatus = res.status;

    if (res.status === 401) {
      notifyUnauthorized();
      return {
        success: false,
        error: 'Tu sesión expiró por seguridad. Inicia sesión nuevamente.',
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const data: TeamsNotificationResponse = await res.json();
      if (!res.ok || !data.success) {
        return {
          success: false,
          error: data.error || `Error al enviar a Microsoft Teams (HTTP ${res.status}).`,
        };
      }
      return data;
    }
  } catch {
    // Continuar para diagnóstico o fallback si el backend no está disponible
  }

  // Si estamos en un hosting estático sin ruta /api/teams-webhook (404/405), validar antes de intentar envío directo
  if (backendStatus === 404 || backendStatus === 405 || backendStatus === 0) {
    const inspected = detectTeamsUrlType(params.webhookUrl);
    if (inspected.kind === 'invalid' || inspected.kind === 'empty') {
      return {
        success: false,
        error:
          inspected.kind === 'invalid'
            ? inspected.reason
            : 'Debes configurar una URL válida de Microsoft Teams.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const { formatUsed, payload } = buildClientFallbackPayload(params);
      const directRes = await fetch(params.webhookUrl.trim(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (directRes.ok) {
        return {
          success: true,
          formatUsed,
          statusCode: directRes.status,
          message: 'Tarjeta enviada a Microsoft Teams.',
        };
      }

      return {
        success: false,
        error: `Microsoft Teams respondió con HTTP ${directRes.status}.`,
      };
    } catch {
      const isSharedStaticPreview =
        typeof window !== 'undefined' && window.location.hostname.startsWith('ais-pre-');

      return {
        success: false,
        error: isSharedStaticPreview
          ? 'La URL compartida (ais-pre) está sirviendo solo archivos estáticos sin el servidor interno (/api/teams-webhook, HTTP 404), y Microsoft Teams bloquea envíos directos desde el navegador (CORS). Conecta tu proyecto Supabase para enviar a Teams desde cualquier URL.'
          : 'El servidor interno (/api/teams-webhook) no está disponible en esta URL (HTTP 404) y el navegador bloquea el envío directo a Microsoft Teams (CORS). Conecta tu proyecto Supabase o recarga el servidor.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    success: false,
    error: `Respuesta inesperada del servidor (HTTP ${backendStatus}).`,
  };
}

export async function sendContactNotificationToTeams(
  contact: Contact,
  teamsConfig: TeamsWebhookConfig,
  sentDate: Date = new Date(),
  fallbackEmpresa?: string,
  notSentReason?: string
): Promise<TeamsNotificationResponse> {
  const target = resolveTeamsTargetForContact(contact, teamsConfig, fallbackEmpresa);

  if (!target.webhookUrl) {
    return {
      success: false,
      targetChannel: target.targetChannel,
      error:
        target.missingReason ||
        'No hay URL de webhook configurada para esta empresa.',
    };
  }

  const vendedor = extractVendedorFromContact(contact, teamsConfig.defaultVendedor);
  const factura = extractFacturaFromContact(contact);
  const fechaHora = formatTeamsTimestamp(sentDate);
  const remito = extractRemitoFromContact(contact);

  const result = await postToTeamsWebhook({
    webhookUrl: target.webhookUrl,
    compatibilityMode: teamsConfig.compatibilityMode,
    cliente: contact.nombre || 'Cliente sin nombre',
    vendedor,
    factura,
    fechaHora,
    empresa: target.empresa,
    remito,
    notSentReason,
    isTest: false,
  });

  return {
    ...result,
    targetChannel: target.targetChannel,
  };
}
