import React, { useEffect, useState } from 'react';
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
  Building2,
  Building,
  Globe,
} from 'lucide-react';
import { Contact, TeamsCompatibilityMode, TeamsWebhookConfig } from '../types';
import {
  detectTeamsUrlType,
  extractFacturaFromContact,
  extractVendedorFromContact,
  formatTeamsTimestamp,
  hasAnyTeamsWebhookConfigured,
  maskWebhookUrl,
  postToTeamsWebhook,
  resolveTeamsTargetForContact,
} from '../utils/teamsWebhookClient';
import { hasSupabaseConnection } from '../utils/supabaseConfig';

interface TeamsWebhookPanelProps {
  config: TeamsWebhookConfig;
  onChangeConfig: (newConfig: TeamsWebhookConfig) => Promise<void> | void;
  selectedContact?: Contact;
  defaultEmpresa?: string;
}

type TestingTargetKey = 'juan' | 'bosch' | 'general' | null;

function cleanWebhookInput(raw: string): string {
  return raw.trim().replace(/^["'<]+|[>"']+$/g, '').trim();
}

export const TeamsWebhookPanel: React.FC<TeamsWebhookPanelProps> = ({
  config,
  onChangeConfig,
  selectedContact,
  defaultEmpresa,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(
    () => !hasAnyTeamsWebhookConfigured(config)
  );
  const [draftUrlJuan, setDraftUrlJuan] = useState<string>(config.webhookUrlJuan);
  const [draftUrlBosch, setDraftUrlBosch] = useState<string>(config.webhookUrlBosch);
  const [draftUrlGeneral, setDraftUrlGeneral] = useState<string>(config.webhookUrl);
  const [draftEnabled, setDraftEnabled] = useState<boolean>(config.enabled);
  const [draftMode, setDraftMode] = useState<TeamsCompatibilityMode>(config.compatibilityMode);
  const [draftDefaultVendedor, setDraftDefaultVendedor] = useState<string>(config.defaultVendedor);

  const [showUrlJuan, setShowUrlJuan] = useState<boolean>(false);
  const [showUrlBosch, setShowUrlBosch] = useState<boolean>(false);
  const [showUrlGeneral, setShowUrlGeneral] = useState<boolean>(false);
  const [showGeneralField, setShowGeneralField] = useState<boolean>(() =>
    Boolean(config.webhookUrl.trim())
  );

  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [testingTarget, setTestingTarget] = useState<TestingTargetKey>(null);
  const [testFeedback, setTestFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const hadConfiguredRef = React.useRef<boolean>(hasAnyTeamsWebhookConfigured(config));

  useEffect(() => {
    setDraftUrlJuan(config.webhookUrlJuan);
    setDraftUrlBosch(config.webhookUrlBosch);
    setDraftUrlGeneral(config.webhookUrl);
    setDraftEnabled(config.enabled);
    setDraftMode(config.compatibilityMode);
    setDraftDefaultVendedor(config.defaultVendedor);
    if (config.webhookUrl.trim()) {
      setShowGeneralField(true);
    }
    const isNowConfigured = hasAnyTeamsWebhookConfigured(config);
    if (!hadConfiguredRef.current && isNowConfigured && !isSavingConfig && testingTarget === null) {
      setIsExpanded(false);
    }
    hadConfiguredRef.current = isNowConfigured;
  }, [config, isSavingConfig, testingTarget]);

  const juanInspection = detectTeamsUrlType(draftUrlJuan);
  const boschInspection = detectTeamsUrlType(draftUrlBosch);
  const generalInspection = detectTeamsUrlType(draftUrlGeneral);

  const hasAnyDraftUrl = Boolean(
    cleanWebhookInput(draftUrlJuan) ||
      cleanWebhookInput(draftUrlBosch) ||
      cleanWebhookInput(draftUrlGeneral)
  );

  const hasPendingChanges =
    cleanWebhookInput(draftUrlJuan) !== config.webhookUrlJuan.trim() ||
    cleanWebhookInput(draftUrlBosch) !== config.webhookUrlBosch.trim() ||
    cleanWebhookInput(draftUrlGeneral) !== config.webhookUrl.trim() ||
    draftEnabled !== config.enabled ||
    draftMode !== config.compatibilityMode ||
    draftDefaultVendedor.trim() !== config.defaultVendedor.trim();

  const buildCleanedConfig = (enabledOverride?: boolean): TeamsWebhookConfig => ({
    enabled: enabledOverride !== undefined ? enabledOverride : draftEnabled,
    webhookUrlJuan: cleanWebhookInput(draftUrlJuan),
    webhookUrlBosch: cleanWebhookInput(draftUrlBosch),
    webhookUrl: cleanWebhookInput(draftUrlGeneral),
    compatibilityMode: draftMode,
    defaultVendedor: draftDefaultVendedor.trim(),
  });

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTestFeedback(null);

    const next = buildCleanedConfig();
    if (
      next.enabled &&
      !next.webhookUrlJuan &&
      !next.webhookUrlBosch &&
      !next.webhookUrl
    ) {
      setTestFeedback({
        type: 'error',
        text: 'Ingresa al menos una URL de webhook (Juan Construye o Bosch & Cia) antes de activar los avisos.',
      });
      return;
    }

    if (next.webhookUrlJuan && juanInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Webhook Juan Construye: ${juanInspection.reason}`,
      });
      return;
    }
    if (next.webhookUrlBosch && boschInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Webhook Bosch & Cia: ${boschInspection.reason}`,
      });
      return;
    }
    if (next.webhookUrl && generalInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Webhook general: ${generalInspection.reason}`,
      });
      return;
    }

    setIsSavingConfig(true);
    try {
      await onChangeConfig(next);
      setSaveFeedback(
        hasSupabaseConnection()
          ? 'Configuración de canales guardada de forma protegida en Supabase'
          : 'Configuración de canales guardada en este navegador'
      );
      setTimeout(() => setSaveFeedback(null), 3500);
    } catch (err) {
      setTestFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo guardar la configuración de Microsoft Teams.',
      });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleToggleQuickEnabled = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextEnabled = !draftEnabled;
    if (nextEnabled && !hasAnyDraftUrl) {
      setIsExpanded(true);
      setTestFeedback({
        type: 'error',
        text: 'Pega al menos un webhook (Juan Construye o Bosch & Cia) para activar los avisos.',
      });
      return;
    }
    setDraftEnabled(nextEnabled);
    try {
      await onChangeConfig(buildCleanedConfig(nextEnabled));
    } catch (err) {
      setDraftEnabled(!nextEnabled);
      setIsExpanded(true);
      setTestFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo actualizar el estado de los webhooks.',
      });
    }
  };

  const handleSendTestForChannel = async (channel: 'juan' | 'bosch' | 'general') => {
    setTestFeedback(null);

    const rawUrl =
      channel === 'juan'
        ? draftUrlJuan
        : channel === 'bosch'
        ? draftUrlBosch
        : draftUrlGeneral;
    const cleanedUrl = cleanWebhookInput(rawUrl);
    const inspection =
      channel === 'juan'
        ? juanInspection
        : channel === 'bosch'
        ? boschInspection
        : generalInspection;
    const channelLabel =
      channel === 'juan'
        ? 'Juan Construye'
        : channel === 'bosch'
        ? 'Bosch & Cia'
        : 'General';

    if (!cleanedUrl) {
      setTestFeedback({
        type: 'error',
        text: `Pega primero la URL del webhook para el canal ${channelLabel}.`,
      });
      return;
    }

    if (inspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Webhook ${channelLabel}: ${inspection.reason}`,
      });
      return;
    }

    if (hasPendingChanges) {
      try {
        await onChangeConfig(buildCleanedConfig());
      } catch (err) {
        setTestFeedback({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'No se pudo guardar los canales antes de probar.',
        });
        return;
      }
    }

    setTestingTarget(channel);
    try {
      const sampleCliente =
        channel === 'bosch'
          ? 'Mariana Benítez (Prueba Bosch)'
          : channel === 'juan'
          ? 'Alejandro Cetani (Prueba Juan Construye)'
          : selectedContact?.nombre || 'Cliente de Prueba';

      const sampleVendedor =
        selectedContact
          ? extractVendedorFromContact(selectedContact, draftDefaultVendedor)
          : draftDefaultVendedor.trim() || '114 Laura Ravera';

      const sampleFactura =
        channel === 'bosch'
          ? '304033377'
          : channel === 'juan'
          ? '131059983'
          : selectedContact
          ? extractFacturaFromContact(selectedContact)
          : '131059983';

      const sampleRemito =
        channel === 'bosch' ? '950357776' : channel === 'juan' ? '18178573' : '18178573';

      const sampleEmpresa =
        channel === 'general'
          ? defaultEmpresa || 'General'
          : channelLabel;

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
          text: `Prueba enviada al canal ${channelLabel} (${formatLabel}). Revisa ese canal en Teams.`,
        });
      } else {
        setTestFeedback({
          type: 'error',
          text: `Canal ${channelLabel}: ${result.error || 'Teams no aceptó la prueba.'}`,
        });
      }
    } catch {
      setTestFeedback({
        type: 'error',
        text: 'No se pudo conectar con el servidor para enviar la prueba.',
      });
    } finally {
      setTestingTarget(null);
    }
  };

  // Previsualización dinámica según contacto seleccionado
  const draftConfigObj = buildCleanedConfig();
  const previewTarget = selectedContact
    ? resolveTeamsTargetForContact(selectedContact, draftConfigObj, defaultEmpresa)
    : {
        empresa: defaultEmpresa || 'Juan Construye',
        targetChannel: 'Juan Construye' as const,
        webhookUrl: draftConfigObj.webhookUrlJuan,
      };

  const previewCliente = selectedContact?.nombre || 'Alejandro Cetani';
  const previewVendedor = selectedContact
    ? extractVendedorFromContact(selectedContact, draftDefaultVendedor)
    : draftDefaultVendedor.trim() || '114 Laura Ravera';
  const previewFactura = selectedContact
    ? extractFacturaFromContact(selectedContact)
    : '131059983';
  const previewTimestamp = formatTeamsTimestamp(new Date());

  const hasSavedAny = hasAnyTeamsWebhookConfigured(config);
  const isConfiguredAndReady = config.enabled && hasSavedAny;
  const activeChannelsSummary = [
    config.webhookUrlJuan.trim() ? 'Juan Construye' : null,
    config.webhookUrlBosch.trim() ? 'Bosch & Cia' : null,
    config.webhookUrl.trim() ? 'General' : null,
  ].filter(Boolean);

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
                Notificaciones a Microsoft Teams por Empresa
              </h2>
              {isConfiguredAndReady ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  <CheckCircle2 className="w-3 h-3" />
                  Activo · {activeChannelsSummary.join(' + ')}
                </span>
              ) : hasSavedAny ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  Pausado ({activeChannelsSummary.join(' + ')})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                  Sin configurar
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {hasSavedAny
                ? `Enrutamiento automático: Juan Construye (${
                    config.webhookUrlJuan.trim()
                      ? maskWebhookUrl(config.webhookUrlJuan)
                      : 'sin webhook'
                  }) · Bosch & Cia (${
                    config.webhookUrlBosch.trim()
                      ? maskWebhookUrl(config.webhookUrlBosch)
                      : 'sin webhook'
                  })`
                : 'Configura un webhook de Teams para Bosch & Cia y otro para Juan Construye para enviar cada aviso a su canal correspondiente'}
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
            {draftEnabled ? 'Webhooks Activos' : 'Activar Webhooks'}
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
          {/* Columna izquierda: Configuración de canales */}
          <div className="lg:col-span-7 space-y-4 text-xs">
            {/* Canal Juan Construye */}
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-amber-950 flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-amber-600" />
                  <span>Webhook Canal — Juan Construye</span>
                </label>
                {juanInspection.kind === 'workflows' && (
                  <span className="text-[11px] font-medium text-indigo-700">
                    ✓ {juanInspection.label}
                  </span>
                )}
                {juanInspection.kind === 'legacy' && (
                  <span className="text-[11px] font-medium text-emerald-700">
                    ✓ {juanInspection.label}
                  </span>
                )}
                {juanInspection.kind === 'invalid' && (
                  <span className="text-[11px] font-medium text-rose-600">
                    {juanInspection.label}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex items-center flex-1">
                  <input
                    type={showUrlJuan ? 'text' : 'password'}
                    value={draftUrlJuan}
                    onChange={(e) => {
                      setDraftUrlJuan(e.target.value);
                      setTestFeedback(null);
                    }}
                    placeholder="URL del webhook del canal de Juan Construye (https://...)"
                    className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-amber-300/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUrlJuan((prev) => !prev)}
                    className="absolute right-2 p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                    title={showUrlJuan ? 'Ocultar URL' : 'Mostrar URL completa'}
                  >
                    {showUrlJuan ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleSendTestForChannel('juan')}
                  disabled={testingTarget !== null}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {testingTarget === 'juan' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-amber-700" />
                  )}
                  <span>{testingTarget === 'juan' ? 'Probando…' : 'Probar Juan'}</span>
                </button>
              </div>
              <p className="text-[11px] text-amber-900/75">
                Recibe avisos de clientes detectados como <strong>Juan Construye</strong> (prefijos 181, 417, 135, 136, 170, 151).
              </p>
            </div>

            {/* Canal Bosch & Cia */}
            <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/40 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-blue-950 flex items-center gap-1.5">
                  <Building className="w-4 h-4 text-blue-600" />
                  <span>Webhook Canal — Bosch & Cia</span>
                </label>
                {boschInspection.kind === 'workflows' && (
                  <span className="text-[11px] font-medium text-indigo-700">
                    ✓ {boschInspection.label}
                  </span>
                )}
                {boschInspection.kind === 'legacy' && (
                  <span className="text-[11px] font-medium text-emerald-700">
                    ✓ {boschInspection.label}
                  </span>
                )}
                {boschInspection.kind === 'invalid' && (
                  <span className="text-[11px] font-medium text-rose-600">
                    {boschInspection.label}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex items-center flex-1">
                  <input
                    type={showUrlBosch ? 'text' : 'password'}
                    value={draftUrlBosch}
                    onChange={(e) => {
                      setDraftUrlBosch(e.target.value);
                      setTestFeedback(null);
                    }}
                    placeholder="URL del webhook del canal de Bosch & Cia (https://...)"
                    className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-blue-300/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUrlBosch((prev) => !prev)}
                    className="absolute right-2 p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                    title={showUrlBosch ? 'Ocultar URL' : 'Mostrar URL completa'}
                  >
                    {showUrlBosch ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleSendTestForChannel('bosch')}
                  disabled={testingTarget !== null}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-blue-900 bg-white hover:bg-blue-100 border border-blue-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {testingTarget === 'bosch' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-blue-700" />
                  )}
                  <span>{testingTarget === 'bosch' ? 'Probando…' : 'Probar Bosch'}</span>
                </button>
              </div>
              <p className="text-[11px] text-blue-900/75">
                Recibe avisos de clientes detectados como <strong>Bosch & Cia</strong> (prefijos 950, 960, 301, 304, 302, 171, 75).
              </p>
            </div>

            {/* Opción de respaldo / otras empresas */}
            <div>
              <button
                type="button"
                onClick={() => setShowGeneralField((prev) => !prev)}
                className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  {showGeneralField
                    ? 'Ocultar webhook general / de respaldo'
                    : '+ Configurar webhook general / de respaldo (opcional)'}
                </span>
              </button>

              {showGeneralField && (
                <div className="mt-2 p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-700">
                      Webhook de respaldo / otras empresas (Opcional):
                    </label>
                    {generalInspection.kind === 'invalid' && (
                      <span className="text-[11px] font-medium text-rose-600">
                        {generalInspection.label}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex items-center flex-1">
                      <input
                        type={showUrlGeneral ? 'text' : 'password'}
                        value={draftUrlGeneral}
                        onChange={(e) => {
                          setDraftUrlGeneral(e.target.value);
                          setTestFeedback(null);
                        }}
                        placeholder="https://... (se usa si un cliente no pertenece a Bosch ni a Juan)"
                        className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUrlGeneral((prev) => !prev)}
                        className="absolute right-2 p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                        title={showUrlGeneral ? 'Ocultar URL' : 'Mostrar URL completa'}
                      >
                        {showUrlGeneral ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSendTestForChannel('general')}
                      disabled={testingTarget !== null}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {testingTarget === 'general' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      <span>{testingTarget === 'general' ? 'Probando…' : 'Probar General'}</span>
                    </button>
                  </div>
                </div>
              )}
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
                  En Teams: menú <strong>...</strong> del canal → <strong>Workflows</strong> → <em>"Publicar en un canal cuando se recibe una solicitud de webhook"</em>. Cada aviso se envía solo al presionar <strong>Enviar por WhatsApp</strong>, <strong>Reenviar</strong> o <strong>Enviar Siguiente</strong>.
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

              <button
                type="submit"
                disabled={isSavingConfig}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors whitespace-nowrap ml-auto disabled:opacity-60 cursor-pointer"
              >
                {isSavingConfig ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Guardar canales</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Columna derecha: Previsualización de tarjeta en Teams */}
          <div className="lg:col-span-5">
            <div className="h-full rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span>Vista previa de la tarjeta en Teams</span>
                <span
                  className={`px-2 py-0.5 rounded font-semibold ${
                    previewTarget.targetChannel === 'Bosch & Cia'
                      ? 'bg-blue-100 text-blue-800'
                      : previewTarget.targetChannel === 'Juan Construye'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Canal: {previewTarget.targetChannel}
                </span>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="border-b border-slate-100 pb-2.5">
                  <p
                    className={`text-xs font-bold ${
                      previewTarget.targetChannel === 'Bosch & Cia'
                        ? 'text-blue-700'
                        : previewTarget.targetChannel === 'Juan Construye'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    Aviso enviado por WhatsApp
                    {previewTarget.empresa ? ` — ${previewTarget.empresa}` : ''}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Canal asignado: {previewTarget.empresa || 'General'}
                  </p>
                </div>

                <dl className="grid grid-cols-1 gap-2 text-xs">
                  {previewTarget.empresa && (
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-slate-500 font-medium">Empresa:</dt>
                      <dd className="font-bold text-slate-900 text-right truncate">
                        {previewTarget.empresa}
                      </dd>
                    </div>
                  )}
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
                Cada cliente se dirige automáticamente al canal de <strong>Juan Construye</strong> o <strong>Bosch & Cia</strong> según su empresa detectada.
              </p>
            </div>
          </div>
        </form>
      )}
    </section>
  );
};
