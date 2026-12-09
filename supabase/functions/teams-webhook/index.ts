import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {
  assertSafeExternalHttpsUrl,
  buildCorsHeaders,
  jsonResponse,
} from '../_shared/security.ts';
import { getSupabaseAdmin, verifyAppSession } from '../_shared/auth.ts';

type TeamsCompatibilityMode = 'auto' | 'workflows' | 'legacy';
type ResolvedTeamsFormat = 'workflows' | 'legacy';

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

async function validateTeamsUrl(rawUrl: string): Promise<{
  parsedUrl: URL;
  detectedFormat: ResolvedTeamsFormat;
}> {
  const trimmed = rawUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
  if (!trimmed) {
    throw new Error('Ingresa la URL del webhook de Microsoft Teams.');
  }

  const parsed = await assertSafeExternalHttpsUrl(trimmed, {
    allowedHostSuffixes: ALLOWED_MICROSOFT_HOST_SUFFIXES,
    exactAllowedHosts: ALLOWED_EXACT_MICROSOFT_HOSTS,
    errorPrefix:
      'La URL debe pertenecer a un webhook oficial de Microsoft Teams (Workflows / Power Automate o Incoming Webhook de Office 365).',
  });

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const isLegacyHost =
    hostname.endsWith('.webhook.office.com') || ALLOWED_EXACT_MICROSOFT_HOSTS.has(hostname);

  if (!isLegacyHost && !parsed.searchParams.get('sig')) {
    throw new Error(
      'La URL de Workflows está incompleta (falta el parámetro de firma ?...&sig=). Copia la URL HTTP POST completa desde Teams > Workflows.'
    );
  }

  return {
    parsedUrl: parsed,
    detectedFormat: isLegacyHost ? 'legacy' : 'workflows',
  };
}

function sanitizeField(value: unknown, fallback: string, maxLength = 180): string {
  const str = typeof value === 'string' ? value : '';
  const cleaned = str
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function extractTeamsErrorCode(responseText: string): string | null {
  if (!responseText) return null;
  try {
    const parsed = JSON.parse(responseText);
    const code = parsed?.error?.code || parsed?.code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim().slice(0, 64);
    }
  } catch {
    // Ignore
  }
  return null;
}

function buildWorkflowsPayload(input: {
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  isTest: boolean;
}) {
  const facts: Array<{ title: string; value: string }> = [];
  if (input.empresa) facts.push({ title: 'Empresa:', value: input.empresa });
  facts.push(
    { title: 'Cliente:', value: input.cliente },
    { title: 'Vendedor:', value: input.vendedor },
    { title: 'N° de Factura:', value: input.factura }
  );
  if (input.remito && input.remito !== input.factura) {
    facts.push({ title: 'N° de Remito:', value: input.remito });
  }
  facts.push({ title: 'Fecha y hora:', value: input.fechaHora });

  const isBosch = (input.empresa || '').toLowerCase().includes('bosch');
  const isJuan = (input.empresa || '').toLowerCase().includes('juan');
  const titleText = input.isTest
    ? `Prueba de conexión${input.empresa ? ` — ${input.empresa}` : ''}`
    : `Aviso enviado por WhatsApp${input.empresa ? ` — ${input.empresa}` : ''}`;

  const headerItems: Array<Record<string, unknown>> = [
    {
      type: 'TextBlock',
      text: titleText,
      weight: 'Bolder',
      size: 'Medium',
      color: input.isTest ? 'Accent' : isBosch ? 'Accent' : isJuan ? 'Warning' : 'Good',
      wrap: true,
    },
  ];

  if (input.empresa) {
    headerItems.push({
      type: 'TextBlock',
      text: `Canal asignado: ${input.empresa}`,
      isSubtle: true,
      spacing: 'None',
      size: 'Small',
      wrap: true,
    });
  }

  return {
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
            { type: 'Container', style: 'emphasis', bleed: true, items: headerItems },
            { type: 'FactSet', separator: true, spacing: 'Medium', facts },
          ],
        },
      },
    ],
  };
}

function buildLegacyMessageCardPayload(input: {
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  isTest: boolean;
}) {
  const facts: Array<{ name: string; value: string }> = [];
  if (input.empresa) facts.push({ name: 'Empresa', value: input.empresa });
  facts.push(
    { name: 'Cliente', value: input.cliente },
    { name: 'Vendedor', value: input.vendedor },
    { name: 'N° de Factura', value: input.factura }
  );
  if (input.remito && input.remito !== input.factura) {
    facts.push({ name: 'N° de Remito', value: input.remito });
  }
  facts.push({ name: 'Fecha y hora', value: input.fechaHora });

  const isBosch = (input.empresa || '').toLowerCase().includes('bosch');
  const isJuan = (input.empresa || '').toLowerCase().includes('juan');
  const themeColor = input.isTest ? '4F46E5' : isBosch ? '2563EB' : isJuan ? 'D97706' : '10B981';
  const suffix = input.empresa ? ` — ${input.empresa}` : '';

  return {
    '@type': 'MessageCard',
    '@context': 'http://schema.org/extensions',
    themeColor,
    summary: input.isTest
      ? `Prueba de conexión${input.empresa ? ` - ${input.empresa}` : ''}`
      : `Aviso WhatsApp${input.empresa ? ` (${input.empresa})` : ''}: ${input.cliente}`,
    sections: [
      {
        activityTitle: input.isTest
          ? `Prueba de conexión${suffix}`
          : `Aviso enviado por WhatsApp${suffix}`,
        activitySubtitle: input.empresa
          ? `Canal ${input.empresa}`
          : 'Registro automático de envío',
        facts,
        markdown: true,
      },
    ],
  };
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
        { success: false, error: 'Debes iniciar sesión para enviar avisos a Teams.' },
        401
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawWebhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl : '';
    if (!rawWebhookUrl.trim()) {
      return jsonResponse(
        req,
        { success: false, error: 'Debes configurar la URL del webhook de Microsoft Teams.' },
        400
      );
    }

    const { parsedUrl, detectedFormat } = await validateTeamsUrl(rawWebhookUrl);
    const requestedMode: TeamsCompatibilityMode =
      body.compatibilityMode === 'workflows' || body.compatibilityMode === 'legacy'
        ? body.compatibilityMode
        : 'auto';
    const formatUsed: ResolvedTeamsFormat =
      requestedMode === 'auto' ? detectedFormat : requestedMode;

    const cleanData = {
      cliente: sanitizeField(body.cliente, 'Cliente sin especificar'),
      vendedor: sanitizeField(body.vendedor, 'No especificado'),
      factura: sanitizeField(body.factura, 'Sin factura'),
      fechaHora: sanitizeField(body.fechaHora, new Date().toLocaleString('es-UY')),
      empresa: typeof body.empresa === 'string' ? sanitizeField(body.empresa, '') : undefined,
      remito: typeof body.remito === 'string' ? sanitizeField(body.remito, '') : undefined,
      isTest: Boolean(body.isTest),
    };

    const payload =
      formatUsed === 'workflows'
        ? buildWorkflowsPayload(cleanData)
        : buildLegacyMessageCardPayload(cleanData);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/plain, */*',
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      });

      const responseText = await response.text().catch(() => '');

      if (!response.ok) {
        const hostname = parsedUrl.hostname.toLowerCase();
        const errorCode = extractTeamsErrorCode(responseText);
        const codeSuffix = errorCode ? ` [${errorCode}]` : '';

        if (response.status === 401 || response.status === 403) {
          throw new Error(
            `Microsoft Teams rechazó la autorización (HTTP ${response.status})${codeSuffix}. Verifica que la URL del webhook esté completa y vigente.`
          );
        }
        if (response.status === 404 || response.status === 410) {
          if (hostname.endsWith('.logic.azure.com')) {
            throw new Error(
              `Microsoft Teams devolvió HTTP ${response.status}${codeSuffix}: Microsoft retiró las URLs antiguas de logic.azure.com. Usa la nueva URL de api.powerplatform.com.`
            );
          }
          throw new Error(
            `Microsoft Teams devolvió HTTP ${response.status}${codeSuffix}: verifica en Teams > Workflows que el flujo esté activado.`
          );
        }
        if (response.status === 400) {
          throw new Error(
            `Teams rechazó el formato de la tarjeta (HTTP 400)${codeSuffix}. Prueba cambiar el modo de compatibilidad.`
          );
        }
        throw new Error(`Microsoft Teams respondió con estado HTTP ${response.status}${codeSuffix}.`);
      }

      if (
        formatUsed === 'legacy' &&
        responseText &&
        responseText.trim() !== '1' &&
        (responseText.toLowerCase().includes('error') ||
          responseText.toLowerCase().includes('invalid') ||
          responseText.toLowerCase().includes('failed'))
      ) {
        throw new Error(
          'Teams devolvió una advertencia de formato. Prueba seleccionar "Workflows (Adaptive Card)".'
        );
      }

      return jsonResponse(req, {
        success: true,
        formatUsed,
        statusCode: response.status,
        message:
          formatUsed === 'workflows'
            ? 'Tarjeta enviada al flujo de Microsoft Teams.'
            : 'Tarjeta enviada al conector de Microsoft Teams.',
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const safeMessage =
      err instanceof Error && err.name === 'AbortError'
        ? 'Tiempo de espera agotado al conectar con Microsoft Teams.'
        : err instanceof Error
        ? err.message
        : 'No se pudo enviar la notificación a Microsoft Teams.';
    const isValidation =
      safeMessage.includes('HTTPS') ||
      safeMessage.includes('formato válido') ||
      safeMessage.includes('oficial de Microsoft') ||
      safeMessage.includes('incompleta') ||
      safeMessage.includes('Ingresa la URL') ||
      safeMessage.includes('servidor externo') ||
      safeMessage.includes('red privada');

    return jsonResponse(
      req,
      { success: false, error: safeMessage },
      isValidation ? 400 : 502
    );
  }
});
