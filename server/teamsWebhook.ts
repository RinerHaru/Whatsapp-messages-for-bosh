import { assertSafeExternalHttpsUrl } from './security';

export type TeamsCompatibilityMode = 'auto' | 'workflows' | 'legacy';
export type ResolvedTeamsFormat = 'workflows' | 'legacy';

export interface TeamsWebhookPayloadInput {
  webhookUrl: string;
  compatibilityMode?: TeamsCompatibilityMode;
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  notSentReason?: string;
  isTest?: boolean;
}

export interface TeamsSendResult {
  success: boolean;
  formatUsed: ResolvedTeamsFormat;
  statusCode: number;
  message: string;
}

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

function isIpLiteral(hostname: string): boolean {
  // IPv4 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    return true;
  }
  // IPv6 literal (with or without brackets)
  if (hostname.includes(':') || hostname.startsWith('[')) {
    return true;
  }
  return false;
}

export function validateAndInspectTeamsUrl(rawUrl: string): {
  parsedUrl: URL;
  detectedFormat: ResolvedTeamsFormat;
} {
  const trimmed = rawUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
  if (!trimmed) {
    throw new Error('Ingresa la URL del webhook de Microsoft Teams.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL ingresada no tiene un formato válido.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('La URL del webhook debe utilizar HTTPS (https://).');
  }

  if (parsed.username || parsed.password) {
    throw new Error('La URL del webhook no debe incluir credenciales incrustadas.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || isIpLiteral(hostname)) {
    throw new Error('El destino ingresado no corresponde a un servidor válido de Microsoft Teams.');
  }

  const isAllowedMicrosoftHost =
    ALLOWED_EXACT_MICROSOFT_HOSTS.has(hostname) ||
    ALLOWED_MICROSOFT_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));

  if (!isAllowedMicrosoftHost) {
    throw new Error(
      'La URL debe pertenecer a un webhook oficial de Microsoft Teams (Workflows / Power Automate o Incoming Webhook de Office 365).'
    );
  }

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

function extractTeamsErrorCode(responseText: string): string | null {
  if (!responseText) return null;
  try {
    const parsed = JSON.parse(responseText);
    const code = parsed?.error?.code || parsed?.code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim().slice(0, 64);
    }
  } catch {
    // No es JSON; ignorar
  }
  return null;
}

function sanitizeField(value: string | undefined, fallback: string, maxLength = 180): string {
  const cleaned = (value || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function buildWorkflowsPayload(input: {
  cliente: string;
  vendedor: string;
  factura: string;
  fechaHora: string;
  empresa?: string;
  remito?: string;
  notSentReason?: string;
  isTest: boolean;
}) {
  const facts: Array<{ title: string; value: string }> = [];

  if (input.empresa) {
    facts.push({ title: 'Empresa:', value: input.empresa });
  }

  facts.push(
    { title: 'Cliente:', value: input.cliente },
    { title: 'Vendedor:', value: input.vendedor },
    { title: 'N° de Factura:', value: input.factura }
  );

  if (input.remito && input.remito !== input.factura) {
    facts.push({ title: 'N° de Remito:', value: input.remito });
  }

  if (input.notSentReason) {
    facts.push({ title: 'Estado:', value: 'No enviado por WhatsApp' });
    facts.push({ title: 'Motivo:', value: input.notSentReason });
  }

  facts.push({ title: 'Fecha y hora:', value: input.fechaHora });

  const isBosch = (input.empresa || '').toLowerCase().includes('bosch');
  const isJuan = (input.empresa || '').toLowerCase().includes('juan');
  const isNotSent = Boolean(input.notSentReason);
  const titleText = input.isTest
    ? `Prueba de conexión${input.empresa ? ` — ${input.empresa}` : ''}`
    : isNotSent
    ? `WhatsApp no enviado${input.empresa ? ` — ${input.empresa}` : ''}`
    : `Aviso enviado por WhatsApp${input.empresa ? ` — ${input.empresa}` : ''}`;

  const headerItems: Array<Record<string, unknown>> = [
    {
      type: 'TextBlock',
      text: titleText,
      weight: 'Bolder',
      size: 'Medium',
      color: input.isTest
        ? 'Accent'
        : isNotSent
        ? 'Attention'
        : isBosch
        ? 'Accent'
        : isJuan
        ? 'Warning'
        : 'Good',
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
            {
              type: 'Container',
              style: 'emphasis',
              bleed: true,
              items: headerItems,
            },
            {
              type: 'FactSet',
              separator: true,
              spacing: 'Medium',
              facts,
            },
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
  notSentReason?: string;
  isTest: boolean;
}) {
  const facts: Array<{ name: string; value: string }> = [];

  if (input.empresa) {
    facts.push({ name: 'Empresa', value: input.empresa });
  }

  facts.push(
    { name: 'Cliente', value: input.cliente },
    { name: 'Vendedor', value: input.vendedor },
    { name: 'N° de Factura', value: input.factura }
  );

  if (input.remito && input.remito !== input.factura) {
    facts.push({ name: 'N° de Remito', value: input.remito });
  }

  if (input.notSentReason) {
    facts.push({ name: 'Estado', value: 'No enviado por WhatsApp' });
    facts.push({ name: 'Motivo', value: input.notSentReason });
  }

  facts.push({ name: 'Fecha y hora', value: input.fechaHora });

  const isBosch = (input.empresa || '').toLowerCase().includes('bosch');
  const isJuan = (input.empresa || '').toLowerCase().includes('juan');
  const isNotSent = Boolean(input.notSentReason);
  const themeColor = input.isTest
    ? '4F46E5'
    : isNotSent
    ? 'E20015'
    : isBosch
    ? '2563EB'
    : isJuan
    ? 'D97706'
    : '10B981';

  return {
    '@type': 'MessageCard',
    '@context': 'http://schema.org/extensions',
    themeColor,
    summary: input.isTest
      ? `Prueba de conexión${input.empresa ? ` - ${input.empresa}` : ''}`
      : isNotSent
      ? `WhatsApp no enviado${input.empresa ? ` (${input.empresa})` : ''}: ${input.cliente}`
      : `Aviso WhatsApp${input.empresa ? ` (${input.empresa})` : ''}: ${input.cliente}`,
    sections: [
      {
        activityTitle: isTestTitle(input.isTest, input.empresa, input.notSentReason),
        activitySubtitle: input.empresa ? `Canal ${input.empresa}` : 'Registro automático de envío',
        facts,
        markdown: true,
      },
    ],
  };
}

function isTestTitle(isTest: boolean, empresa?: string, notSentReason?: string): string {
  const suffix = empresa ? ` — ${empresa}` : '';
  if (isTest) return `Prueba de conexión${suffix}`;
  if (notSentReason) return `WhatsApp no enviado${suffix}`;
  return `Aviso enviado por WhatsApp${suffix}`;
}

export async function sendTeamsWebhookNotification(
  input: TeamsWebhookPayloadInput
): Promise<TeamsSendResult> {
  const { parsedUrl, detectedFormat } = validateAndInspectTeamsUrl(input.webhookUrl);

  // Protección adicional contra DNS rebinding y direcciones internas/privadas
  await assertSafeExternalHttpsUrl(parsedUrl.toString(), {
    allowedHostSuffixes: ALLOWED_MICROSOFT_HOST_SUFFIXES,
    exactAllowedHosts: ALLOWED_EXACT_MICROSOFT_HOSTS,
    errorPrefix:
      'La URL debe pertenecer a un webhook oficial de Microsoft Teams.',
  });

  const requestedMode: TeamsCompatibilityMode =
    input.compatibilityMode === 'workflows' || input.compatibilityMode === 'legacy'
      ? input.compatibilityMode
      : 'auto';

  const formatUsed: ResolvedTeamsFormat =
    requestedMode === 'auto' ? detectedFormat : requestedMode;

  const cleanData = {
    cliente: sanitizeField(input.cliente, 'Cliente sin especificar'),
    vendedor: sanitizeField(input.vendedor, 'No especificado'),
    factura: sanitizeField(input.factura, 'Sin factura'),
    fechaHora: sanitizeField(input.fechaHora, new Date().toLocaleString('es-UY')),
    empresa: input.empresa ? sanitizeField(input.empresa, '') : undefined,
    remito: input.remito ? sanitizeField(input.remito, '') : undefined,
    notSentReason: input.notSentReason ? sanitizeField(input.notSentReason, '', 240) : undefined,
    isTest: Boolean(input.isTest),
  };

  const payload =
    formatUsed === 'workflows'
      ? buildWorkflowsPayload(cleanData)
      : buildLegacyMessageCardPayload(cleanData);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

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
            `Microsoft Teams devolvió HTTP ${response.status}${codeSuffix}: Microsoft retiró las URLs antiguas de logic.azure.com. Abre tu flujo en Teams > Workflows (o Power Automate) y copia la nueva URL que usa api.powerplatform.com.`
          );
        }
        if (detectedFormat === 'legacy') {
          throw new Error(
            `Microsoft Teams devolvió HTTP ${response.status}${codeSuffix}: este conector clásico fue eliminado, la URL está incompleta o los Conectores de Office 365 ya fueron retirados. Crea un webhook nuevo desde la app Workflows de tu canal en Teams.`
          );
        }
        throw new Error(
          `Microsoft Teams devolvió HTTP ${response.status}${codeSuffix}: no se encontró el flujo activo. Revisa en Teams > Workflows que el flujo esté Activado (Turned on) y guardado, o vuelve a copiar la URL HTTP POST completa del desencadenador.`
        );
      }
      if (response.status === 400) {
        throw new Error(
          `Teams rechazó el formato de la tarjeta (HTTP 400)${codeSuffix}. Prueba cambiar el modo de compatibilidad entre Workflows y Conector Clásico.`
        );
      }
      throw new Error(`Microsoft Teams respondió con estado HTTP ${response.status}${codeSuffix}.`);
    }

    // Los conectores clásicos a veces responden 200 con texto de error si el payload no coincide
    if (
      formatUsed === 'legacy' &&
      responseText &&
      responseText.trim() !== '1' &&
      (responseText.toLowerCase().includes('error') ||
        responseText.toLowerCase().includes('invalid') ||
        responseText.toLowerCase().includes('failed'))
    ) {
      throw new Error(
        'Teams devolvió una advertencia de formato. Prueba seleccionar "Workflows (Adaptive Card)" en compatibilidad.'
      );
    }

    return {
      success: true,
      formatUsed,
      statusCode: response.status,
      message:
        formatUsed === 'workflows'
          ? 'Tarjeta enviada al flujo de Microsoft Teams.'
          : 'Tarjeta enviada al conector de Microsoft Teams.',
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al conectar con Microsoft Teams.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
