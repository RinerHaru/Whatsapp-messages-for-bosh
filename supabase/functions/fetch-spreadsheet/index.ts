import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {
  assertSafeExternalHttpsUrl,
  buildCorsHeaders,
  DEFAULT_FETCH_TIMEOUT_MS,
  isTrustedMicrosoftCookieHost,
  jsonResponse,
  MAX_SPREADSHEET_DOWNLOAD_BYTES,
  readResponseBufferWithLimit,
  readResponseTextWithLimit,
  sanitizeFilename,
  uint8ArrayToBase64,
} from '../_shared/security.ts';
import { getSupabaseAdmin, verifyAppSession } from '../_shared/auth.ts';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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

    if (options.onResponse) {
      options.onResponse(res, validatedUrl);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { response: res, finalUrl: validatedUrl };
      }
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
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const standardMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  if (standardMatch && standardMatch[1]) {
    return standardMatch[1];
  }
  return null;
}

async function downloadGoogleSheet(sheetUrl: string) {
  let exportUrl = sheetUrl;
  const sheetIdMatch = sheetUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (sheetIdMatch && sheetIdMatch[1]) {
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

  const text = await readResponseTextWithLimit(res, MAX_SPREADSHEET_DOWNLOAD_BYTES);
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
  if (!res.ok) {
    throw new Error(`El servidor remoto respondió con estado HTTP ${res.status}.`);
  }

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
    const bytes = await readResponseBufferWithLimit(res, MAX_SPREADSHEET_DOWNLOAD_BYTES);
    return {
      isBinary: true,
      base64: uint8ArrayToBase64(bytes),
      filename,
      contentType,
    };
  }

  const text = await readResponseTextWithLimit(res, MAX_SPREADSHEET_DOWNLOAD_BYTES);
  return {
    isBinary: false,
    text,
    filename,
    contentType: contentType || 'text/csv',
  };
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
    if (!isTrustedMicrosoftCookieHost(targetUrl.hostname) || cookieJar.size === 0) {
      return {};
    }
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

  if (!response.ok) {
    throw new Error(`OneDrive respondió con error HTTP ${response.status}.`);
  }

  const contentType = response.headers.get('content-type') || '';
  const contentDisp = response.headers.get('content-disposition') || '';

  if (
    contentType.includes('spreadsheet') ||
    contentType.includes('excel') ||
    contentType.includes('octet-stream') ||
    contentDisp.includes('.xlsx') ||
    contentDisp.includes('.xls')
  ) {
    const bytes = await readResponseBufferWithLimit(response, MAX_SPREADSHEET_DOWNLOAD_BYTES);
    return {
      isBinary: true,
      base64: uint8ArrayToBase64(bytes),
      filename: sanitizeFilename(extractFilenameFromHeader(contentDisp), 'Libro_OneDrive.xlsx'),
      contentType,
    };
  }

  const htmlText = await readResponseTextWithLimit(response, MAX_SPREADSHEET_DOWNLOAD_BYTES);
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
    if (fileUrlMatch?.[1]) {
      fileUrlToDownload = fileUrlMatch[1].replace(/\\u0026/g, '&');
    }
  }

  if (detectedFilename === 'Libro_OneDrive.xlsx') {
    const nameMatch = htmlText.match(/"FileName":"([^"]+)"/);
    if (nameMatch?.[1]) {
      detectedFilename = sanitizeFilename(nameMatch[1], 'Libro_OneDrive.xlsx');
    }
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
  const bytes = await readResponseBufferWithLimit(downloadRes, MAX_SPREADSHEET_DOWNLOAD_BYTES);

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
      return jsonResponse(
        req,
        { success: false, error: 'Por favor ingresa una URL válida.' },
        400
      );
    }

    const validatedInitial = await assertSafeExternalHttpsUrl(rawUrl);
    const host = validatedInitial.hostname.toLowerCase();
    const normalizedUrl = validatedInitial.toString();

    let result;
    if (host === 'docs.google.com' && validatedInitial.pathname.includes('/spreadsheets')) {
      result = await downloadGoogleSheet(normalizedUrl);
    } else if (host === 'drive.google.com' && validatedInitial.pathname.includes('/file/d/')) {
      const match = validatedInitial.pathname.match(/\/file\/d\/([a-zA-Z0-9-_]+)/);
      if (match?.[1]) {
        result = await downloadDirectFile(
          `https://drive.google.com/uc?export=download&id=${match[1]}`
        );
      } else {
        result = await downloadDirectFile(normalizedUrl);
      }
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
    return jsonResponse(
      req,
      { success: false, error: safeMessage },
      isClientErr ? 400 : 502
    );
  }
});
