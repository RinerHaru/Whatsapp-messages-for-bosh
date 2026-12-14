import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

type TeamsCompatibilityMode = 'auto' | 'workflows' | 'legacy';
type ResolvedTeamsFormat = 'workflows' | 'legacy';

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

async function verifyAppSession(req: Request, admin: SupabaseClient): Promise<{ valid: boolean }> {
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
    .select('id, ua_hash, expires_at, last_activity_at')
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

  await admin
    .from('app_sessions')
    .update({ last_activity_at: new Date(now).toISOString() })
    .eq('id', sessionId);

  return { valid: true };
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const intVal = ipv4ToInt(ip);
  if (intVal === null) return true;
  const ranges: Array<[number, number]> = [
    [0x00000000, 0x00ffffff],
    [0x0a000000, 0x0affffff],
    [0x64400000, 0x647fffff],
    [0x7f000000, 0x7fffffff],
    [0xa9fe0000, 0xa9feffff],
    [0xac100000, 0xac1fffff],
    [0xc0000000, 0xc00000ff],
    [0xc0000200, 0xc00002ff],
    [0xc0a80000, 0xc0a8ffff],
    [0xc6120000, 0xc613ffff],
    [0xc6336400, 0xc63364ff],
    [0xcb007100, 0xcb0071ff],
    [0xe0000000, 0xffffffff],
  ];
  return ranges.some(([start, end]) => intVal >= start && intVal <= end);
}

function expandIpv6ToWords(ip: string): number[] | null {
  const withoutZone = ip.split('%')[0].toLowerCase();
  const parts = withoutZone.split('::');
  if (parts.length > 2) return null;
  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4Int = ipv4ToInt(tok);
        if (v4Int === null) return null;
        words.push((v4Int >>> 16) & 0xffff, v4Int & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };
  const left = parseSegment(parts[0]);
  if (!left) return null;
  if (parts.length === 1) return left.length === 8 ? left : null;
  const right = parseSegment(parts[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) return isPrivateOrReservedIpv4(cleaned);
  if (cleaned.includes(':')) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return true;
    if (words.every((w) => w === 0)) return true;
    if (words.slice(0, 7).every((w) => w === 0) && words[7] === 1) return true;
    const isIpv4Mapped =
      words.slice(0, 5).every((w) => w === 0) && (words[5] === 0xffff || words[5] === 0);
    if (isIpv4Mapped) {
      const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }
    const firstWord = words[0];
    if ((firstWord & 0xfe00) === 0xfc00) return true;
    if ((firstWord & 0xffc0) === 0xfe80) return true;
    if ((firstWord & 0xff00) === 0xff00) return true;
    if (firstWord === 0x2001 && words[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

function isIpLiteralHost(hostname: string): boolean {
  const cleaned = hostname.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!cleaned) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) return true;
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(cleaned)) return true;
  return cleaned.includes(':');
}

async function validateTeamsUrl(rawUrl: string): Promise<{
  parsedUrl: URL;
  detectedFormat: ResolvedTeamsFormat;
}> {
  const trimmed = rawUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
  if (!trimmed) throw new Error('Ingresa la URL del webhook de Microsoft Teams.');
  if (trimmed.length > 4096) throw new Error('La URL excede la longitud máxima permitida.');

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL ingresada no tiene un formato válido.');
  }

  if (parsed.protocol !== 'https:') throw new Error('Por seguridad, solo se permiten enlaces HTTPS (https://).');
  if (parsed.username || parsed.password) throw new Error('La URL no debe incluir credenciales incrustadas.');
  if (parsed.port && parsed.port !== '443') throw new Error('El puerto especificado en la URL no está permitido.');

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa') ||
    isIpLiteralHost(hostname)
  ) {
    throw new Error('El destino ingresado no corresponde a un servidor externo público válido.');
  }

  const isOfficial =
    ALLOWED_EXACT_MICROSOFT_HOSTS.has(hostname) ||
    ALLOWED_MICROSOFT_HOST_SUFFIXES.some((s) => hostname.endsWith(s));
  if (!isOfficial) {
    throw new Error(
      'La URL debe pertenecer a un webhook oficial de Microsoft Teams (Workflows / Power Automate o Incoming Webhook de Office 365).'
    );
  }

  try {
    const [aRecords, aaaaRecords] = await Promise.all([
      Deno.resolveDns(hostname, 'A').catch(() => [] as string[]),
      Deno.resolveDns(hostname, 'AAAA').catch(() => [] as string[]),
    ]);
    for (const ip of [...aRecords, ...aaaaRecords]) {
      if (isPrivateOrReservedIp(ip)) {
        throw new Error('Acceso bloqueado: el dominio resuelve a una dirección de red privada o reservada.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Acceso bloqueado')) throw err;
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

function sanitizeField(value: unknown, fallback: string, maxLength = 180): string {
  const str = typeof value === 'string' ? value : '';
  const cleaned = str.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function extractTeamsErrorCode(responseText: string): string | null {
  if (!responseText) return null;
  try {
    const parsed = JSON.parse(responseText);
    const code = parsed?.error?.code || parsed?.code;
    if (typeof code === 'string' && code.trim()) return code.trim().slice(0, 64);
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
  notSentReason?: string;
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
  notSentReason?: string;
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
  const suffix = input.empresa ? ` — ${input.empresa}` : '';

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
        activityTitle: input.isTest
          ? `Prueba de conexión${suffix}`
          : isNotSent
          ? `WhatsApp no enviado${suffix}`
          : `Aviso enviado por WhatsApp${suffix}`,
        activitySubtitle: input.empresa ? `Canal ${input.empresa}` : 'Registro automático de envío',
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
      notSentReason:
        typeof body.notSentReason === 'string'
          ? sanitizeField(body.notSentReason, '', 240)
          : undefined,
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

    return jsonResponse(req, { success: false, error: safeMessage }, isValidation ? 400 : 502);
  }
});
