import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { downloadSpreadsheetFromServer } from './server/spreadsheetDownloader';
import { sendTeamsWebhookNotification } from './server/teamsWebhook';
import {
  AuthenticatedRequest,
  handleLoginRequest,
  handleLogoutRequest,
  handleSessionCheckRequest,
  handleUsersManagementRequest,
  requireAuthenticatedSession,
} from './server/auth';
import {
  readLocalUserTeamsConfig,
  readLocalUserWorkspace,
  writeLocalUserTeamsConfig,
  writeLocalUserWorkspace,
} from './server/workspaceStore';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function createApiRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, RateLimitBucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-for'];
    const rawIp =
      (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') ||
      req.ip ||
      req.socket.remoteAddress ||
      'unknown';

    const now = Date.now();
    const existing = buckets.get(rawIp);

    if (!existing || now >= existing.resetAt) {
      // Limpieza preventiva si el mapa crece demasiado
      if (buckets.size > 5000) {
        for (const [key, val] of buckets.entries()) {
          if (now >= val.resetAt) buckets.delete(key);
        }
      }
      buckets.set(rawIp, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: 'Demasiadas solicitudes en poco tiempo. Espera unos segundos e intenta nuevamente.',
      });
    }

    existing.count += 1;
    return next();
  };
}

function enforceSameOriginRequest(req: Request, res: Response, next: NextFunction) {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return res.status(403).json({
      success: false,
      error: 'Solicitud rechazada por política de mismo origen.',
    });
  }

  const originHeader = req.headers.origin;
  if (originHeader) {
    try {
      const parsedOrigin = new URL(originHeader);
      const forwardedHost = req.get('x-forwarded-host')?.split(',')[0].trim();
      const expectedHost = (forwardedHost || req.get('host') || '').toLowerCase();
      if (expectedHost && parsedOrigin.host.toLowerCase() !== expectedHost) {
        return res.status(403).json({
          success: false,
          error: 'Origen de solicitud no autorizado.',
        });
      }
    } catch {
      return res.status(403).json({
        success: false,
        error: 'Cabecera de origen inválida.',
      });
    }
  }

  return next();
}

function isClientValidationError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('https') ||
    lower.includes('vacía') ||
    lower.includes('formato válido') ||
    lower.includes('credenciales') ||
    lower.includes('puerto') ||
    lower.includes('servidor externo') ||
    lower.includes('red privada') ||
    lower.includes('no está autorizado') ||
    lower.includes('no se pudo resolver') ||
    lower.includes('oficial de microsoft') ||
    lower.includes('servidor válido') ||
    lower.includes('incompleta') ||
    lower.includes('ingresa la url') ||
    lower.includes('longitud máxima')
  );
}

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = isProd ? Number(process.env.PORT) || 3000 : 3000;

  // Ocultar huella de Express
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Cabeceras globales de seguridad (compatibles con iframe de vista previa y popups de WhatsApp)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-DNS-Prefetch-Control', 'off');

    const forwardedProto = req.get('x-forwarded-proto');
    if (req.secure || forwardedProto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (isProd) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https:",
          "font-src 'self' data:",
          "connect-src 'self' https:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
        ].join('; ')
      );
    }

    next();
  });

  // Evitar cacheo de respuestas API con datos sensibles
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Límite amplio únicamente para guardar planillas del espacio de trabajo por usuario
  app.use('/api/workspace', express.json({ limit: '10mb' }));

  // Límite estricto de cuerpo JSON para el resto de endpoints
  app.use(express.json({ limit: '1mb' }));

  // Manejo limpio de JSON malformado sin exponer stack traces
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({
        success: false,
        error: 'El cuerpo de la solicitud JSON no es válido.',
      });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({
        success: false,
        error: 'La solicitud excede el tamaño máximo permitido.',
      });
    }
    return next(err);
  });

  const apiPostRateLimiter = createApiRateLimiter(60, 60_000);
  const loginRateLimiter = createApiRateLimiter(20, 60_000);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Autenticación estricta del servidor (límite de intentos + bloqueo progresivo)
  app.post('/api/auth/login', enforceSameOriginRequest, loginRateLimiter, async (req, res) => {
    try {
      return await handleLoginRequest(req, res);
    } catch {
      return res.status(500).json({
        success: false,
        error: 'Error interno al verificar las credenciales.',
      });
    }
  });

  app.get('/api/auth/session', (req, res) => {
    return handleSessionCheckRequest(req, res);
  });

  app.post('/api/auth/logout', enforceSameOriginRequest, (req, res) => {
    return handleLogoutRequest(req, res);
  });

  // Administración de usuarios (solo administrador autenticado)
  app.post(
    '/api/users',
    enforceSameOriginRequest,
    requireAuthenticatedSession,
    apiPostRateLimiter,
    async (req, res) => {
      try {
        return await handleUsersManagementRequest(req as AuthenticatedRequest, res);
      } catch {
        return res.status(500).json({
          success: false,
          error: 'Error interno al gestionar usuarios.',
        });
      }
    }
  );

  // Espacio de trabajo persistente e independiente por usuario
  app.post(
    '/api/workspace',
    enforceSameOriginRequest,
    requireAuthenticatedSession,
    apiPostRateLimiter,
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.sessionUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: 'Sesión inválida.' });
      }

      const body = req.body || {};
      const action = typeof body.action === 'string' ? body.action : 'get';

      if (action === 'get') {
        const ws = readLocalUserWorkspace(userId);
        return res.json({
          success: true,
          found: Boolean(ws),
          workspace: ws,
        });
      }

      if (action === 'save') {
        const ws = body.workspace;
        if (!ws || typeof ws !== 'object' || !Array.isArray(ws.contacts)) {
          return res.status(400).json({
            success: false,
            error: 'Datos de espacio de trabajo inválidos.',
          });
        }
        if (ws.contacts.length > 10000) {
          return res.status(400).json({
            success: false,
            error: 'Máximo 10000 contactos permitidos por cuenta.',
          });
        }
        const updatedAt = new Date().toISOString();
        writeLocalUserWorkspace(userId, {
          contacts: ws.contacts,
          headers: Array.isArray(ws.headers)
            ? ws.headers.filter((h: unknown): h is string => typeof h === 'string').slice(0, 100)
            : [],
          columnMapping:
            ws.columnMapping && typeof ws.columnMapping === 'object' ? ws.columnMapping : {},
          templateConfig:
            ws.templateConfig && typeof ws.templateConfig === 'object' ? ws.templateConfig : {},
          teamsStatuses:
            ws.teamsStatuses && typeof ws.teamsStatuses === 'object' ? ws.teamsStatuses : {},
          importMode: ws.importMode === 'replace' ? 'replace' : 'append',
          selectedContactId:
            typeof ws.selectedContactId === 'string' ? ws.selectedContactId.slice(0, 128) : null,
          isSampleData: Boolean(ws.isSampleData),
          rawCsvText:
            typeof ws.rawCsvText === 'string' ? ws.rawCsvText.slice(0, 2 * 1024 * 1024) : '',
          updatedAt,
        });
        return res.json({ success: true, updatedAt });
      }

      return res.status(400).json({ success: false, error: 'Acción inválida.' });
    }
  );

  // Configuración de webhooks de Teams por usuario en modo local
  app.post(
    '/api/teams-config',
    enforceSameOriginRequest,
    requireAuthenticatedSession,
    apiPostRateLimiter,
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.sessionUser?.id;
      if (!userId) {
        return res.status(401).json({ success: false, error: 'Sesión inválida.' });
      }

      const body = req.body || {};
      const action = typeof body.action === 'string' ? body.action : 'get';

      if (action === 'get') {
        const cfg = readLocalUserTeamsConfig(userId);
        return res.json({
          success: true,
          config: cfg || {
            enabled: false,
            webhookUrlJuan: '',
            webhookUrlBosch: '',
            webhookUrl: '',
            compatibilityMode: 'auto',
            defaultVendedor: '',
          },
        });
      }

      if (action === 'save') {
        const cfg = body.config && typeof body.config === 'object' ? body.config : {};
        writeLocalUserTeamsConfig(userId, cfg);
        return res.json({ success: true, config: cfg });
      }

      return res.status(400).json({ success: false, error: 'Acción inválida.' });
    }
  );

  // Endpoint para descargar libros de Excel y Google Sheets de forma segura y sin problemas de CORS
  app.post(
    '/api/fetch-spreadsheet',
    enforceSameOriginRequest,
    requireAuthenticatedSession,
    apiPostRateLimiter,
    async (req, res) => {
      try {
        const { url } = req.body || {};
        if (!url || typeof url !== 'string') {
          return res
            .status(400)
            .json({ success: false, error: 'Por favor ingresa una URL válida.' });
        }

        const result = await downloadSpreadsheetFromServer(url);

        if (result.isBinary && result.buffer) {
          return res.json({
            success: true,
            isBinary: true,
            filename: result.filename,
            contentType: result.contentType,
            base64: result.buffer.toString('base64'),
          });
        } else {
          return res.json({
            success: true,
            isBinary: false,
            filename: result.filename,
            contentType: result.contentType,
            text: result.text || '',
          });
        }
      } catch (err: any) {
        const safeMessage =
          err instanceof Error
            ? err.message
            : 'Error al descargar la planilla desde la nube.';
        const statusCode = isClientValidationError(safeMessage) ? 400 : 502;
        console.error(`[api/fetch-spreadsheet] Fallo (${statusCode}): ${safeMessage}`);
        return res.status(statusCode).json({
          success: false,
          error: safeMessage,
        });
      }
    }
  );

  // Endpoint seguro para enviar notificaciones a webhooks de Microsoft Teams sin CORS
  app.post(
    '/api/teams-webhook',
    enforceSameOriginRequest,
    requireAuthenticatedSession,
    apiPostRateLimiter,
    async (req, res) => {
      try {
        const {
          webhookUrl,
          compatibilityMode,
          cliente,
          vendedor,
          factura,
          fechaHora,
          empresa,
          remito,
          notSentReason,
          isTest,
        } = req.body || {};

        if (!webhookUrl || typeof webhookUrl !== 'string') {
          return res.status(400).json({
            success: false,
            error: 'Debes configurar la URL del webhook de Microsoft Teams.',
          });
        }

        const result = await sendTeamsWebhookNotification({
          webhookUrl,
          compatibilityMode,
          cliente: typeof cliente === 'string' ? cliente : '',
          vendedor: typeof vendedor === 'string' ? vendedor : '',
          factura: typeof factura === 'string' ? factura : '',
          fechaHora: typeof fechaHora === 'string' ? fechaHora : '',
          empresa: typeof empresa === 'string' ? empresa : undefined,
          remito: typeof remito === 'string' ? remito : undefined,
          notSentReason: typeof notSentReason === 'string' ? notSentReason : undefined,
          isTest: Boolean(isTest),
        });

        return res.json(result);
      } catch (err: any) {
        const safeMessage =
          err instanceof Error
            ? err.message
            : 'No se pudo enviar la notificación a Microsoft Teams.';
        const statusCode = isClientValidationError(safeMessage) ? 400 : 502;
        return res.status(statusCode).json({
          success: false,
          error: safeMessage,
        });
      }
    }
  );

  // Vite middleware para entorno de desarrollo y archivos estáticos en producción
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
