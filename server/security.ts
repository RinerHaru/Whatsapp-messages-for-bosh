import dns from 'node:dns/promises';
import net from 'node:net';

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
    [0x00000000, 0x00ffffff], // 0.0.0.0/8 ("this" network)
    [0x0a000000, 0x0affffff], // 10.0.0.0/8 (RFC1918)
    [0x64400000, 0x647fffff], // 100.64.0.0/10 (CGNAT)
    [0x7f000000, 0x7fffffff], // 127.0.0.0/8 (Loopback)
    [0xa9fe0000, 0xa9feffff], // 169.254.0.0/16 (Link-local & cloud metadata)
    [0xac100000, 0xac1fffff], // 172.16.0.0/12 (RFC1918)
    [0xc0000000, 0xc00000ff], // 192.0.0.0/24 (IETF protocol assignments)
    [0xc0000200, 0xc00002ff], // 192.0.2.0/24 (TEST-NET-1)
    [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16 (RFC1918)
    [0xc6120000, 0xc613ffff], // 198.18.0.0/15 (Benchmarking)
    [0xc6336400, 0xc63364ff], // 198.51.100.0/24 (TEST-NET-2)
    [0xcb007100, 0xcb0071ff], // 203.0.113.0/24 (TEST-NET-3)
    [0xe0000000, 0xffffffff], // 224.0.0.0/4+ (Multicast & reserved)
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

  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSegment(parts[1]);
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  const kind = net.isIP(cleaned);

  if (kind === 4) {
    return isPrivateOrReservedIpv4(cleaned);
  }

  if (kind === 6) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return true;

    const allZero = words.every((w) => w === 0);
    if (allZero) return true; // ::

    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1

    // IPv4-mapped ::ffff:a.b.c.d or IPv4-compatible ::a.b.c.d
    const isIpv4Mapped =
      words.slice(0, 5).every((w) => w === 0) && (words[5] === 0xffff || words[5] === 0);
    if (isIpv4Mapped) {
      const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }

    // 64:ff9b::/96 NAT64
    if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
      const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }

    const firstWord = words[0];
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (firstWord === 0x2001 && words[1] === 0x0db8) return true; // 2001:db8::/32 documentation

    return false;
  }

  return true;
}

export function isIpLiteralHost(hostname: string): boolean {
  const cleaned = hostname.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!cleaned) return true;
  if (net.isIP(cleaned) !== 0) return true;
  // Also block hex/octal/decimal single-integer IP tricks like 2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(cleaned)) return true;
  if (cleaned.includes(':')) return true;
  return false;
}

export interface SafeUrlValidationOptions {
  allowedHostSuffixes?: string[];
  exactAllowedHosts?: Set<string>;
  errorPrefix?: string;
}

export async function assertSafeExternalHttpsUrl(
  rawUrl: string,
  options: SafeUrlValidationOptions = {}
): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('La URL no puede estar vacía.');
  }
  if (trimmed.length > 4096) {
    throw new Error('La URL excede la longitud máxima permitida.');
  }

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
      throw new Error(
        options.errorPrefix || 'El dominio de la URL no está autorizado.'
      );
    }
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('No se pudo resolver el dominio de la URL solicitada.');
  }

  if (!addresses || addresses.length === 0) {
    throw new Error('No se encontraron direcciones públicas válidas para el dominio solicitado.');
  }

  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('Acceso bloqueado: el dominio resuelve a una dirección de red privada o reservada.');
    }
  }

  return parsed;
}

export function isTrustedMicrosoftCookieHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (MICROSOFT_COOKIE_EXACT_HOSTS.has(normalized)) {
    return true;
  }
  return MICROSOFT_COOKIE_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export async function readResponseBufferWithLimit(
  res: Response,
  maxBytes: number = MAX_SPREADSHEET_DOWNLOAD_BYTES
): Promise<Buffer> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
      throw new Error('El archivo remoto supera el tamaño máximo permitido (20 MB).');
    }
  }

  if (!res.body) {
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > maxBytes) {
      throw new Error('El archivo remoto supera el tamaño máximo permitido (20 MB).');
    }
    return Buffer.from(arrayBuf);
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

  return Buffer.concat(chunks, totalBytes);
}

export async function readResponseTextWithLimit(
  res: Response,
  maxBytes: number = MAX_SPREADSHEET_DOWNLOAD_BYTES
): Promise<string> {
  const buf = await readResponseBufferWithLimit(res, maxBytes);
  return buf.toString('utf-8');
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
