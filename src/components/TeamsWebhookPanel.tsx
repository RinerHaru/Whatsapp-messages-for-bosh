import React, { useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Send,
  Save,
  Loader2,
  ShieldCheck,
  UserCheck,
  FileText,
  Clock,
  SlidersHorizontal,
} from 'lucide-react';
import { Contact, TeamsCompatibilityMode, TeamsWebhookConfig } from '../types';
import {
  detectTeamsUrlType,
  extractFacturaFromContact,
  extractVendedorFromContact,
  formatTeamsTimestamp,
  maskWebhookUrl,
  postToTeamsWebhook,
} from '../utils/teamsWebhookClient';

interface TeamsWebhookPanelProps {
  config: TeamsWebhookConfig;
  onChangeConfig: (newConfig: TeamsWebhookConfig) => void;
  selectedContact?: Contact;
  defaultEmpresa?: string;
}

export const TeamsWebhookPanel: React.FC<TeamsWebhookPanelProps> = ({
  config,
  onChangeConfig,
  selectedContact,
  defaultEmpresa,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(() => !config.webhookUrl.trim());
  const [draftUrl, setDraftUrl] = useState<string>(config.webhookUrl);
  const [draftEnabled, setDraftEnabled] = useState<boolean>(config.enabled);
  const [draftMode, setDraftMode] = useState<TeamsCompatibilityMode>(config.compatibilityMode);
  const [draftDefaultVendedor, setDraftDefaultVendedor] = useState<string>(config.defaultVendedor);
  const [showUrl, setShowUrl] = useState<boolean>(false);

  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [testFeedback, setTestFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const urlInspection = detectTeamsUrlType(draftUrl);
  const hasPendingChanges =
    draftUrl.trim() !== config.webhookUrl.trim() ||
    draftEnabled !== config.enabled ||
    draftMode !== config.compatibilityMode ||
    draftDefaultVendedor.trim() !== config.defaultVendedor.trim();

  const handleSave = (e?: React.FormEvent) => {
    e?.preventDefault();
    setTestFeedback(null);

    const cleanedUrl = draftUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
    if (draftEnabled && !cleanedUrl) {
      setTestFeedback({
        type: 'error',
        text: 'Ingresa la URL del webhook antes de activar los avisos a Teams.',
      });
      return;
    }

    if (cleanedUrl && urlInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: urlInspection.reason,
      });
      return;
    }

    const updated: TeamsWebhookConfig = {
      enabled: draftEnabled,
      webhookUrl: cleanedUrl,
      compatibilityMode: draftMode,
      defaultVendedor: draftDefaultVendedor.trim(),
    };

    onChangeConfig(updated);
    setSaveFeedback('Configuración guardada en este navegador');
    setTimeout(() => setSaveFeedback(null), 3000);
  };

  const handleToggleQuickEnabled = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextEnabled = !draftEnabled;
    if (nextEnabled && !draftUrl.trim()) {
      setIsExpanded(true);
      setTestFeedback({
        type: 'error',
        text: 'Pega primero la URL de tu webhook de Microsoft Teams para activarlo.',
      });
      return;
    }
    setDraftEnabled(nextEnabled);
    onChangeConfig({
      enabled: nextEnabled,
      webhookUrl: draftUrl.trim(),
      compatibilityMode: draftMode,
      defaultVendedor: draftDefaultVendedor.trim(),
    });
  };

  const handleSendTest = async () => {
    setTestFeedback(null);

    const cleanedUrl = draftUrl.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
    if (!cleanedUrl) {
      setTestFeedback({
        type: 'error',
        text: 'Pega la URL del webhook de Microsoft Teams antes de enviar una prueba.',
      });
      return;
    }

    if (urlInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: urlInspection.reason,
      });
      return;
    }

    // Guardar automáticamente si hubo cambios al probar
    if (hasPendingChanges) {
      onChangeConfig({
        enabled: draftEnabled,
        webhookUrl: cleanedUrl,
        compatibilityMode: draftMode,
        defaultVendedor: draftDefaultVendedor.trim(),
      });
    }

    setIsTesting(true);
    try {
      const sampleCliente = selectedContact?.nombre || 'Alejandro Cetani (Prueba)';
      const sampleVendedor = selectedContact
        ? extractVendedorFromContact(selectedContact, draftDefaultVendedor)
        : draftDefaultVendedor.trim() || 'Laura Ravera';
      const sampleFactura = selectedContact
        ? extractFacturaFromContact(selectedContact)
        : '131059983';
      const sampleRemito =
        selectedContact?.pedido && selectedContact.pedido !== 'Sin número'
          ? selectedContact.pedido
          : '18178573';
      const sampleEmpresa =
        selectedContact?.empresa || defaultEmpresa || 'Juan Construye';

      const result = await postToTeamsWebhook({
        webhookUrl: cleanedUrl,
        compatibilityMode: draftMode,
        cliente: sampleCliente,
        vendedor: sampleVendedor,
        factura: sampleFactura,
        remito: sampleRemito,
        empresa: sampleEmpresa,
        fechaHora: formatTeamsTimestamp(new Date()),
        isTest: true,
      });

      if (result.success) {
        const formatLabel =
          result.formatUsed === 'workflows'
            ? 'Workflows / Adaptive Card'
            : 'Conector Clásico / MessageCard';
        setTestFeedback({
          type: 'success',
          text: `Prueba enviada correctamente a Teams (${formatLabel}). Revisa tu canal.`,
        });
      } else {
        setTestFeedback({
          type: 'error',
          text: result.error || 'Teams no aceptó la prueba.',
        });
      }
    } catch {
      setTestFeedback({
        type: 'error',
        text: 'No se pudo conectar con el servidor para enviar la prueba.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  // Datos para previsualización en vivo de la tarjeta
  const previewCliente = selectedContact?.nombre || 'Alejandro Cetani';
  const previewVendedor = selectedContact
    ? extractVendedorFromContact(selectedContact, draftDefaultVendedor)
    : draftDefaultVendedor.trim() || 'No especificado';
  const previewFactura = selectedContact
    ? extractFacturaFromContact(selectedContact)
    : '131059983';
  const previewTimestamp = formatTeamsTimestamp(new Date());

  const isConfiguredAndReady = config.enabled && Boolean(config.webhookUrl.trim());
  const savedInspection = detectTeamsUrlType(config.webhookUrl);

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Cabecera compacta */}
      <div
        onClick={() => setIsExpanded((prev) => !prev)}
        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              isConfiguredAndReady
                ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                : 'bg-slate-100 border-slate-200 text-slate-600'
            }`}
          >
            <BellRing className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Notificaciones a Microsoft Teams (Webhook)
              </h2>
              {isConfiguredAndReady ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  <CheckCircle2 className="w-3 h-3" />
                  Activo
                  {config.compatibilityMode === 'auto' && savedInspection.kind !== 'invalid' && savedInspection.kind !== 'empty'
                    ? ` · ${savedInspection.kind === 'workflows' ? 'Workflows' : 'Clásico'}`
                    : ''}
                </span>
              ) : config.webhookUrl.trim() ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  Pausado
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  Sin configurar
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {config.webhookUrl.trim()
                ? `Destino: ${maskWebhookUrl(config.webhookUrl)} · Se envía solo al presionar "Enviar por WhatsApp"`
                : 'Envía una tarjeta automática a tu canal de Teams con cliente, vendedor, factura y hora al despachar por WhatsApp'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <button
            type="button"
            onClick={handleToggleQuickEnabled}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
              draftEnabled
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
            }`}
          >
            {draftEnabled ? 'Webhook Activo' : 'Activar Webhook'}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded((prev) => !prev);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{isExpanded ? 'Ocultar' : 'Configurar'}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Cuerpo expandido */}
      {isExpanded && (
        <form
          onSubmit={handleSave}
          className="px-5 pb-5 pt-4 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-12 gap-5"
        >
          {/* Columna izquierda: Configuración */}
          <div className="lg:col-span-7 space-y-4 text-xs">
            {/* URL del Webhook */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-semibold text-slate-800">
                  URL del Webhook de Microsoft Teams:
                </label>
                {urlInspection.kind === 'workflows' && (
                  <span className="text-[11px] font-medium text-indigo-700">
                    ✓ {urlInspection.label}
                  </span>
                )}
                {urlInspection.kind === 'legacy' && (
                  <span className="text-[11px] font-medium text-emerald-700">
                    ✓ {urlInspection.label}
                  </span>
                )}
                {urlInspection.kind === 'invalid' && (
                  <span className="text-[11px] font-medium text-rose-600">
                    {urlInspection.label}
                  </span>
                )}
              </div>

              <div className="relative flex items-center">
                <input
                  type={showUrl ? 'text' : 'password'}
                  value={draftUrl}
                  onChange={(e) => {
                    setDraftUrl(e.target.value);
                    setTestFeedback(null);
                  }}
                  placeholder="https://...environment.api.powerplatform.com/powerautomate/automations/direct/workflows/..."
                  className="w-full text-xs font-mono pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => setShowUrl((prev) => !prev)}
                  className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                  title={showUrl ? 'Ocultar URL' : 'Mostrar URL completa'}
                >
                  {showUrl ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                En Teams: menú <strong>...</strong> del canal → <strong>Workflows</strong> → <em>"Publicar en un canal cuando se recibe una solicitud de webhook"</em>. Se guarda localmente en este navegador.
              </p>
            </div>

            {/* Compatibilidad y Vendedor por defecto */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Modo de compatibilidad:
                </label>
                <select
                  value={draftMode}
                  onChange={(e) => setDraftMode(e.target.value as TeamsCompatibilityMode)}
                  className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 font-medium"
                >
                  <option value="auto">Automático (Detectar por URL)</option>
                  <option value="workflows">Workflows / Power Automate (Adaptive Card)</option>
                  <option value="legacy">Conector Clásico Office 365 (MessageCard)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Vendedor predeterminado (respaldo):
                </label>
                <input
                  type="text"
                  value={draftDefaultVendedor}
                  onChange={(e) => setDraftDefaultVendedor(e.target.value)}
                  placeholder="Ej: Laura Ravera (si falta en la planilla)"
                  className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800"
                />
              </div>
            </div>

            {/* Regla de disparo */}
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-slate-800">
                  Disparo exclusivo al enviar por WhatsApp
                </p>
                <p>
                  La tarjeta se enviará a Teams únicamente al presionar <strong>Enviar por WhatsApp</strong>, <strong>Reenviar</strong> o <strong>Enviar Siguiente</strong>. Cambiar estados manualmente no dispara avisos.
                </p>
              </div>
            </div>

            {/* Mensajes de estado/prueba */}
            {testFeedback && (
              <div
                className={`p-3 rounded-xl border flex items-start gap-2 text-xs ${
                  testFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {testFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <span>{testFeedback.text}</span>
              </div>
            )}

            {saveFeedback && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-2 text-xs font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{saveFeedback}</span>
              </div>
            )}

            {/* Botones de acción */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draftEnabled}
                  onChange={(e) => setDraftEnabled(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                />
                <span className="font-semibold text-slate-700">
                  Enviar aviso a Teams automáticamente al abrir WhatsApp
                </span>
              </label>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={handleSendTest}
                  disabled={isTesting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {isTesting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isTesting ? 'Enviando prueba...' : 'Enviar prueba a Teams'}</span>
                </button>

                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Guardar</span>
                </button>
              </div>
            </div>
          </div>

          {/* Columna derecha: Previsualización de tarjeta en Teams */}
          <div className="lg:col-span-5">
            <div className="h-full rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span>Vista previa de la tarjeta en Teams</span>
                <span className="text-slate-400 font-normal">
                  {draftMode === 'legacy' || (draftMode === 'auto' && urlInspection.kind === 'legacy')
                    ? 'MessageCard'
                    : 'Adaptive Card'}
                </span>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="border-b border-slate-100 pb-2.5">
                  <p className="text-xs font-bold text-emerald-700">
                    Aviso enviado por WhatsApp
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {selectedContact?.empresa || defaultEmpresa || 'Juan Construye'}
                  </p>
                </div>

                <dl className="grid grid-cols-1 gap-2 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-slate-500 font-medium">Cliente:</dt>
                    <dd className="font-semibold text-slate-900 text-right truncate">
                      {previewCliente}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                      <UserCheck className="w-3 h-3 text-slate-400" />
                      <span>Vendedor:</span>
                    </dt>
                    <dd className="font-semibold text-slate-900 text-right truncate">
                      {previewVendedor}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                      <FileText className="w-3 h-3 text-slate-400" />
                      <span>N° de Factura:</span>
                    </dt>
                    <dd className="font-mono tabular-nums font-semibold text-slate-900 text-right">
                      {previewFactura}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-100">
                    <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      <span>Fecha y hora:</span>
                    </dt>
                    <dd className="font-mono tabular-nums text-[11px] font-medium text-slate-700 text-right">
                      {previewTimestamp}
                    </dd>
                  </div>
                </dl>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Los campos <strong>Vendedor</strong> y <strong>N° de Factura</strong> se leen automáticamente de las columnas de tu planilla o del alta manual.
              </p>
            </div>
          </div>
        </form>
      )}
    </section>
  );
};
