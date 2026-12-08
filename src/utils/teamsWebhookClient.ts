import { Contact, TeamsCompatibilityMode, TeamsWebhookConfig } from '../types';

const TEAMS_STORAGE_KEY = 'whatsapp_notifier_teams_webhook_v1';

export const DEFAULT_TEAMS_CONFIG: TeamsWebhookConfig = {
  enabled: false,
  webhookUrl: '',
  compatibilityMode: 'auto',
  defaultVendedor: '',
};

export function loadTeamsConfig(): TeamsWebhookConfig {
  try {
    const raw = localStorage.getItem(TEAMS_STORAGE_KEY);
    if (!raw) return DEFAULT_TEAMS_CONFIG;
    const parsed = JSON.parse(raw);
    const mode: TeamsCompatibilityMode =
      parsed?.compatibilityMode === 'workflows' || parsed?.compatibilityMode === 'legacy'
        ? parsed.compatibilityMode
        : 'auto';

    return {
      enabled: Boolean(parsed?.enabled),
      webhookUrl: typeof parsed?.webhookUrl === 'string' ? parsed.webhookUrl : '',
      compatibilityMode: mode,
      defaultVendedor: typeof parsed?.defaultVendedor === 'string' ? parsed.defaultVendedor : '',
    };
  } catch {
    return DEFAULT_TEAMS_CONFIG;
  }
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
        val &&
        String(val).trim()
      ) {
        return String(val).trim();
      }
    }
  }

  return 'Sin factura';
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
  isTest?: boolean;
}): Promise<TeamsNotificationResponse> {
  try {
    const res = await fetch('/api/teams-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });

    let data: TeamsNotificationResponse;
    try {
      data = await res.json();
    } catch {
      if (res.status === 404) {
        return {
          success: false,
          error:
            'La ruta interna del servidor (/api/teams-webhook) respondió HTTP 404. Recarga la página o verifica que el servidor esté ejecutándose.',
        };
      }
      return {
        success: false,
        error: `Respuesta inesperada del servidor (HTTP ${res.status}).`,
      };
    }

    if (!res.ok || !data.success) {
      return {
        success: false,
        error: data.error || `Error al enviar a Microsoft Teams (HTTP ${res.status}).`,
      };
    }

    return data;
  } catch {
    return {
      success: false,
      error: 'No se pudo conectar con el servidor para enviar la notificación a Teams.',
    };
  }
}

export async function sendContactNotificationToTeams(
  contact: Contact,
  teamsConfig: TeamsWebhookConfig,
  sentDate: Date = new Date(),
  fallbackEmpresa?: string
): Promise<TeamsNotificationResponse> {
  const vendedor = extractVendedorFromContact(contact, teamsConfig.defaultVendedor);
  const factura = extractFacturaFromContact(contact);
  const fechaHora = formatTeamsTimestamp(sentDate);
  const remito =
    contact.pedido && contact.pedido !== 'Sin número' ? contact.pedido : undefined;
  const empresa =
    contact.empresa ||
    contact.datosExtra?.['Empresa'] ||
    fallbackEmpresa ||
    undefined;

  return postToTeamsWebhook({
    webhookUrl: teamsConfig.webhookUrl,
    compatibilityMode: teamsConfig.compatibilityMode,
    cliente: contact.nombre || 'Cliente sin nombre',
    vendedor,
    factura,
    fechaHora,
    empresa,
    remito,
    isTest: false,
  });
}
