import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const MAX_SPREADSHEET_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MICROSOFT_COOKIE_HOST_SUFFIXES = [
  '.onedrive.live.com',
  '.live.com',
  '.sharepoint.com',
  '.sharepoint-df.com',
  '.office.com',
  '.officeapps.live.com',
  '.microsoft.com',
  '.svc.ms',
  '.1drv.ms',
];

const MICROSOFT_COOKIE_EXACT_HOSTS = new Set([
  'onedrive.live.com',
  '1drv.ms',
  'login.live.com',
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

async function assertSafeExternalHttpsUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('La URL no puede estar vacía.');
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

  return parsed;
}

function isTrustedMicrosoftCookieHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (MICROSOFT_COOKIE_EXACT_HOSTS.has(normalized)) return true;
  return MICROSOFT_COOKIE_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

async function readResponseBufferWithLimit(
  res: Response,
  maxBytes: number = MAX_SPREADSHEET_DOWNLOAD_BYTES
): Promise<Uint8Array> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
      throw new Error('El archivo remoto supera el tamaño máximo permitido (20 MB).');
    }
  }

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error('El archivo remoto supera el tamaño máximo permitido (20 MB).');
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('El archivo remoto supera el tamaño máximo permitido (20 MB).');
      }
      chunks.push(value);
    }
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readResponseTextWithLimit(
  res: Response,
  maxBytes: number = MAX_SPREADSHEET_DOWNLOAD_BYTES
): Promise<string> {
  const bytes = await readResponseBufferWithLimit(res, maxBytes);
  return new TextDecoder('utf-8').decode(bytes);
}

function sanitizeFilename(rawName: string | null | undefined, fallback: string): string {
  const base = (rawName || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[/\\]/g, '_')
    .replace(/\.\./g, '')
    .trim();
  return base ? base.slice(0, 120) : fallback;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al descargar la hoja de cálculo remota.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  options: {
    headers?: Record<string, string>;
    maxRedirects?: number;
    onResponse?: (res: Response, currentUrl: URL) => void;
    getExtraHeaders?: (targetUrl: URL) => Record<string, string>;
  } = {}
): Promise<{ response: Response; finalUrl: URL }> {
  const maxRedirects = options.maxRedirects ?? 10;
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validatedUrl = await assertSafeExternalHttpsUrl(currentUrl);
    const mergedHeaders: Record<string, string> = {
      'User-Agent': DEFAULT_USER_AGENT,
      ...(options.headers || {}),
      ...(options.getExtraHeaders ? options.getExtraHeaders(validatedUrl) : {}),
    };

    const res = await fetchWithTimeout(validatedUrl.toString(), {
      method: 'GET',
      headers: mergedHeaders,
      redirect: 'manual',
    });

    if (options.onResponse) options.onResponse(res, validatedUrl);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { response: res, finalUrl: validatedUrl };
      await res.body?.cancel().catch(() => {});
      currentUrl = new URL(location, validatedUrl).toString();
      continue;
    }

    return { response: res, finalUrl: validatedUrl };
  }

  throw new Error('Demasiadas redirecciones al intentar descargar el archivo.');
}

function extractFilenameFromHeader(contentDisposition: string): string | null {
  if (!contentDisposition) return null;
  const utf8Match = contentDisposition.match(/filename\*=utf-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const standardMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  return standardMatch?.[1] || null;
}

async function downloadGoogleSheet(sheetUrl: string) {
  let exportUrl = sheetUrl;
  const sheetIdMatch = sheetUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (sheetIdMatch?.[1]) {
    const sheetId = sheetIdMatch[1];
    const gidMatch = sheetUrl.match(/[#&?]gid=([0-9]+)/);
    exportUrl = gidMatch?.[1]
      ? `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidMatch[1]}`
      : `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
  }

  const { response: res } = await fetchWithSafeRedirects(exportUrl);
  if (!res.ok) {
    throw new Error(
      `Google Sheets respondió con estado HTTP ${res.status}. Asegúrate de que los permisos estén en "Cualquier persona con el enlace".`
    );
  }

  const text = await readResponseTextWithLimit(res);
  if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
    throw new Error(
      'La hoja de Google Sheets requiere iniciar sesión o no está compartida como pública (Lector).'
    );
  }

  return {
    isBinary: false,
    text,
    filename: 'Google_Sheets_Export.csv',
    contentType: 'text/csv',
  };
}

async function downloadDirectFile(url: string) {
  const { response: res, finalUrl } = await fetchWithSafeRedirects(url);
  if (!res.ok) throw new Error(`El servidor remoto respondió con estado HTTP ${res.status}.`);

  const contentType = res.headers.get('content-type') || '';
  const contentDisp = res.headers.get('content-disposition') || '';
  const lowerPath = finalUrl.pathname.toLowerCase();
  const isBinary =
    contentType.includes('spreadsheet') ||
    contentType.includes('excel') ||
    contentType.includes('officedocument') ||
    contentType.includes('octet-stream') ||
    lowerPath.endsWith('.xlsx') ||
    lowerPath.endsWith('.xls');

  const filename = sanitizeFilename(
    extractFilenameFromHeader(contentDisp),
    isBinary ? 'archivo_excel.xlsx' : 'archivo_datos.csv'
  );

  if (isBinary) {
    const bytes = await readResponseBufferWithLimit(res);
    return { isBinary: true, base64: uint8ArrayToBase64(bytes), filename, contentType };
  }

  const text = await readResponseTextWithLimit(res);
  return { isBinary: false, text, filename, contentType: contentType || 'text/csv' };
}

async function downloadOneDriveFile(oneDriveUrl: string) {
  const cookieJar = new Map<string, string>();

  function updateCookies(res: Response, sourceUrl: URL) {
    if (!isTrustedMicrosoftCookieHost(sourceUrl.hostname)) return;
    const rawSetCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const setCookieHeader = res.headers.get('set-cookie');
    const allHeaders =
      rawSetCookies.length > 0 ? rawSetCookies : setCookieHeader ? [setCookieHeader] : [];

    for (const header of allHeaders) {
      const parts = header.split(';');
      if (parts.length > 0) {
        const [name, ...rest] = parts[0].trim().split('=');
        if (name) cookieJar.set(name.trim(), rest.join('='));
      }
    }
  }

  function getCookieHeadersForHost(targetUrl: URL): Record<string, string> {
    if (!isTrustedMicrosoftCookieHost(targetUrl.hostname) || cookieJar.size === 0) return {};
    const cookieStr = Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    return cookieStr ? { Cookie: cookieStr } : {};
  }

  const { response } = await fetchWithSafeRedirects(oneDriveUrl, {
    headers: {
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*;q=0.8',
    },
    onResponse: updateCookies,
    getExtraHeaders: getCookieHeadersForHost,
  });

  if (!response.ok) throw new Error(`OneDrive respondió con error HTTP ${response.status}.`);

  const contentType = response.headers.get('content-type') || '';
  const contentDisp = response.headers.get('content-disposition') || '';

  if (
    contentType.includes('spreadsheet') ||
    contentType.includes('excel') ||
    contentType.includes('octet-stream') ||
    contentDisp.includes('.xlsx') ||
    contentDisp.includes('.xls')
  ) {
    const bytes = await readResponseBufferWithLimit(response);
    return {
      isBinary: true,
      base64: uint8ArrayToBase64(bytes),
      filename: sanitizeFilename(extractFilenameFromHeader(contentDisp), 'Libro_OneDrive.xlsx'),
      contentType,
    };
  }

  const htmlText = await readResponseTextWithLimit(response);
  const wopiMatch = htmlText.match(/_wopiContextJson\s*=\s*(\{.*?\});/s);
  let fileUrlToDownload: string | null = null;
  let detectedFilename = 'Libro_OneDrive.xlsx';

  if (wopiMatch?.[1]) {
    try {
      const wopiData = JSON.parse(wopiMatch[1]);
      if (typeof wopiData.FileName === 'string') {
        detectedFilename = sanitizeFilename(wopiData.FileName, 'Libro_OneDrive.xlsx');
      }
      if (typeof wopiData.FileUrlNoAuth === 'string') {
        fileUrlToDownload = wopiData.FileUrlNoAuth.replace(/\\u0026/g, '&');
      } else if (typeof wopiData.FileGetUrl === 'string') {
        fileUrlToDownload = wopiData.FileGetUrl.replace(/\\u0026/g, '&');
      }
    } catch {
      // Ignore
    }
  }

  if (!fileUrlToDownload) {
    const fileUrlMatch = htmlText.match(/"(?:FileUrlNoAuth|FileGetUrl)":"([^"]+)"/);
    if (fileUrlMatch?.[1]) fileUrlToDownload = fileUrlMatch[1].replace(/\\u0026/g, '&');
  }

  if (detectedFilename === 'Libro_OneDrive.xlsx') {
    const nameMatch = htmlText.match(/"FileName":"([^"]+)"/);
    if (nameMatch?.[1]) detectedFilename = sanitizeFilename(nameMatch[1], 'Libro_OneDrive.xlsx');
  }

  if (!fileUrlToDownload) {
    if (htmlText.includes('Sign in to your account') || htmlText.includes('login.live.com')) {
      throw new Error(
        'El archivo de OneDrive es privado o requiere inicio de sesión. Compártelo seleccionando "Cualquier persona que tenga el vínculo puede ver".'
      );
    }
    throw new Error('No se pudo extraer el enlace de descarga directa de OneDrive.');
  }

  const { response: downloadRes } = await fetchWithSafeRedirects(fileUrlToDownload, {
    headers: { Accept: '*/*' },
    onResponse: updateCookies,
    getExtraHeaders: getCookieHeadersForHost,
  });

  if (!downloadRes.ok) {
    throw new Error(`Falló la descarga del archivo de Excel desde OneDrive (HTTP ${downloadRes.status}).`);
  }

  const finalContentType =
    downloadRes.headers.get('content-type') ||
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const finalContentDisp = downloadRes.headers.get('content-disposition') || '';
  const bytes = await readResponseBufferWithLimit(downloadRes);

  return {
    isBinary: true,
    base64: uint8ArrayToBase64(bytes),
    filename: sanitizeFilename(
      extractFilenameFromHeader(finalContentDisp) || detectedFilename,
      'Libro_OneDrive.xlsx'
    ),
    contentType: finalContentType,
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
        { success: false, error: 'Debes iniciar sesión para importar planillas en línea.' },
        401
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawUrl = typeof body.url === 'string' ? body.url : '';
    if (!rawUrl.trim()) {
      return jsonResponse(req, { success: false, error: 'Por favor ingresa una URL válida.' }, 400);
    }

    const validatedInitial = await assertSafeExternalHttpsUrl(rawUrl);
    const host = validatedInitial.hostname.toLowerCase();
    const normalizedUrl = validatedInitial.toString();

    let result;
    if (host === 'docs.google.com' && validatedInitial.pathname.includes('/spreadsheets')) {
      result = await downloadGoogleSheet(normalizedUrl);
    } else if (host === 'drive.google.com' && validatedInitial.pathname.includes('/file/d/')) {
      const match = validatedInitial.pathname.match(/\/file\/d\/([a-zA-Z0-9-_]+)/);
      result = match?.[1]
        ? await downloadDirectFile(`https://drive.google.com/uc?export=download&id=${match[1]}`)
        : await downloadDirectFile(normalizedUrl);
    } else if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
      const dbxUrl = new URL(normalizedUrl);
      dbxUrl.searchParams.set('dl', '1');
      result = await downloadDirectFile(dbxUrl.toString());
    } else if (
      host === '1drv.ms' ||
      host === 'onedrive.live.com' ||
      host.endsWith('.onedrive.live.com') ||
      host.endsWith('.sharepoint.com') ||
      host.endsWith('.sharepoint-df.com')
    ) {
      result = await downloadOneDriveFile(normalizedUrl);
    } else {
      result = await downloadDirectFile(normalizedUrl);
    }

    return jsonResponse(req, { success: true, ...result });
  } catch (err) {
    const safeMessage =
      err instanceof Error ? err.message : 'Error al descargar la planilla desde la nube.';
    const isClientErr =
      safeMessage.includes('HTTPS') ||
      safeMessage.includes('formato válido') ||
      safeMessage.includes('credenciales') ||
      safeMessage.includes('puerto') ||
      safeMessage.includes('servidor externo') ||
      safeMessage.includes('red privada') ||
      safeMessage.includes('vacía');
    return jsonResponse(req, { success: false, error: safeMessage }, isClientErr ? 400 : 502);
  }
});
