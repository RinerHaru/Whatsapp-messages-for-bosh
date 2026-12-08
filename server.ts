import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { downloadSpreadsheetFromServer } from './server/spreadsheetDownloader';
import { sendTeamsWebhookNotification } from './server/teamsWebhook';

async function startServer() {
  const app = express();
  const PORT =
    process.env.NODE_ENV === 'production'
      ? Number(process.env.PORT) || 3000
      : 3000;

  // Habilitar parsing de JSON para peticiones con URL
  app.use(express.json({ limit: '50mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Endpoint para descargar libros de Excel y Google Sheets de forma segura y sin problemas de CORS
  app.post('/api/fetch-spreadsheet', async (req, res) => {
    try {
      const { url } = req.body;
      if (!url || typeof url !== 'string') {
        return res.status(400).json({ success: false, error: 'Por favor ingresa una URL válida.' });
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
      console.error('Error al procesar la planilla desde la URL:', err);
      return res.status(500).json({
        success: false,
        error: err.message || 'Error al descargar la planilla desde la nube.',
      });
    }
  });

  // Endpoint seguro para enviar notificaciones a webhooks de Microsoft Teams sin CORS
  app.post('/api/teams-webhook', async (req, res) => {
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
        isTest: Boolean(isTest),
      });

      return res.json(result);
    } catch (err: any) {
      const safeMessage =
        err instanceof Error ? err.message : 'No se pudo enviar la notificación a Microsoft Teams.';
      const statusCode =
        safeMessage.includes('HTTPS') ||
        safeMessage.includes('formato válido') ||
        safeMessage.includes('oficial de Microsoft') ||
        safeMessage.includes('servidor válido') ||
        safeMessage.includes('incompleta') ||
        safeMessage.includes('Ingresa la URL') ||
        safeMessage.includes('credenciales')
          ? 400
          : 502;
      return res.status(statusCode).json({
        success: false,
        error: safeMessage,
      });
    }
  });

  // Vite middleware para entorno de desarrollo y archivos estáticos en producción
  if (process.env.NODE_ENV !== 'production') {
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
