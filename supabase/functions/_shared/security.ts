export const DEFAULT_FETCH_TIMEOUT_MS = 15000;
export const MAX_SPREADSHEET_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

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

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const configuredAllowed = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let allowOrigin = '';
  if (origin) {
    if (configuredAllowed.length > 0) {
      if (configuredAllowed.includes(origin)) {
        allowOrigin = origin;
      }
    } else {
      try {
        const parsed = new URL(origin);
        const host = parsed.hostname.toLowerCase();
        const isSafeHttps = parsed.protocol === 'https:';
        const isLocalDev =
          parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1');
        if (isSafeHttps || isLocalDev) {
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

  if (allowOrigin) {
    headers['Access-Control-Allow-Origin'] = allowOrigin;
  }

  return headers;
}

export function jsonResponse(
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

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) {
    return isPrivateOrReservedIpv4(cleaned);
  }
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

export function isIpLiteralHost(hostname: string): boolean {
  const cleaned = hostname.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!cleaned) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) return true;
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(cleaned)) return true;
  if (cleaned.includes(':')) return true;
  return false;
}

export async function assertSafeExternalHttpsUrl(
  rawUrl: string,
  options: {
    allowedHostSuffixes?: string[];
    exactAllowedHosts?: Set<string>;
    errorPrefix?: string;
  } = {}
): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('La URL no puede estar vacía.');
  if (trimmed.length > 4096) throw new Error('La URL excede la longitud máxima permitida.');

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL ingresada no tiene un formato válido.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Por seguridad, solo se permiten enlaces HTTPS (https://).');
  }
  if (parsed.username || parsed.password) {
    throw new Error('La URL no debe incluir credenciales incrustadas.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('El puerto especificado en la URL no está permitido.');
  }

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

  if (options.allowedHostSuffixes || options.exactAllowedHosts) {
    const exactOk = options.exactAllowedHosts ? options.exactAllowedHosts.has(hostname) : false;
    const suffixOk = options.allowedHostSuffixes
      ? options.allowedHostSuffixes.some((suffix) => hostname.endsWith(suffix))
      : false;
    if (!exactOk && !suffixOk) {
      throw new Error(options.errorPrefix || 'El dominio de la URL no está autorizado.');
    }
  }

  try {
    const [aRecords, aaaaRecords] = await Promise.all([
      Deno.resolveDns(hostname, 'A').catch(() => [] as string[]),
      Deno.resolveDns(hostname, 'AAAA').catch(() => [] as string[]),
    ]);
    const allIps = [...aRecords, ...aaaaRecords];
    for (const ip of allIps) {
      if (isPrivateOrReservedIp(ip)) {
        throw new Error('Acceso bloqueado: el dominio resuelve a una dirección de red privada o reservada.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Acceso bloqueado')) {
      throw err;
    }
    // Si Deno.resolveDns no está permitido por el entorno, continuar con validación de hostname/HTTPS
  }

  return parsed;
}

export function isTrustedMicrosoftCookieHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (MICROSOFT_COOKIE_EXACT_HOSTS.has(normalized)) return true;
  return MICROSOFT_COOKIE_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export async function readResponseBufferWithLimit(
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

export async function readResponseTextWithLimit(
  res: Response,
  maxBytes: number = MAX_SPREADSHEET_DOWNLOAD_BYTES
): Promise<string> {
  const bytes = await readResponseBufferWithLimit(res, maxBytes);
  return new TextDecoder('utf-8').decode(bytes);
}

export function sanitizeFilename(rawName: string | null | undefined, fallback: string): string {
  const base = (rawName || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[/\\]/g, '_')
    .replace(/\.\./g, '')
    .trim();
  if (!base) return fallback;
  return base.slice(0, 120);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
