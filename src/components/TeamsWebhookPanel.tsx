import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { Contact, TeamsCompatibilityMode, TeamsWebhookConfig } from '../types';
import {
  detectTeamsUrlType,
  extractFacturaFromContact,
  extractRemitoFromContact,
  extractVendedorFromContact,
  formatTeamsTimestamp,
  hasAnyTeamsWebhookConfigured,
  maskWebhookUrl,
  postToTeamsWebhook,
  resolveTeamsTargetForContact,
} from '../utils/teamsWebhookClient';
import { hasSupabaseConnection } from '../utils/supabaseConfig';

interface TeamsWebhookPanelProps {
  id?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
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
  id,
  isExpanded: controlledExpanded,
  onToggleExpand,
  config,
  onChangeConfig,
  selectedContact,
  defaultEmpresa,
}) => {
  const [internalExpanded, setInternalExpanded] = useState<boolean>(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const toggleExpanded = onToggleExpand || (() => setInternalExpanded((prev) => !prev));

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
  }, [config]);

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
        text: 'Ingresa al menos una URL de webhook antes de activar.',
      });
      return;
    }

    if (next.webhookUrlJuan && juanInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Juan Construye: ${juanInspection.reason}`,
      });
      return;
    }
    if (next.webhookUrlBosch && boschInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `Bosch & Cia: ${boschInspection.reason}`,
      });
      return;
    }
    if (next.webhookUrl && generalInspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `General: ${generalInspection.reason}`,
      });
      return;
    }

    setIsSavingConfig(true);
    try {
      await onChangeConfig(next);
      setSaveFeedback(
        hasSupabaseConnection() ? 'Canales guardados.' : 'Canales guardados en este navegador.'
      );
      setTimeout(() => setSaveFeedback(null), 3000);
    } catch (err) {
      setTestFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo guardar la configuración.',
      });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleToggleQuickEnabled = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextEnabled = !draftEnabled;
    if (nextEnabled && !hasAnyDraftUrl) {
      if (!isExpanded) toggleExpanded();
      setTestFeedback({
        type: 'error',
        text: 'Ingresa al menos un webhook para activar.',
      });
      return;
    }
    setDraftEnabled(nextEnabled);
    try {
      await onChangeConfig(buildCleanedConfig(nextEnabled));
    } catch (err) {
      setDraftEnabled(!nextEnabled);
      if (!isExpanded) toggleExpanded();
      setTestFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo actualizar el estado.',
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
        text: `Ingresa la URL del webhook para ${channelLabel}.`,
      });
      return;
    }

    if (inspection.kind === 'invalid') {
      setTestFeedback({
        type: 'error',
        text: `${channelLabel}: ${inspection.reason}`,
      });
      return;
    }

    if (hasPendingChanges) {
      try {
        await onChangeConfig(buildCleanedConfig());
      } catch (err) {
        setTestFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'No se pudo guardar antes de probar.',
        });
        return;
      }
    }

    setTestingTarget(channel);
    try {
      const sampleCliente =
        channel === 'bosch'
          ? 'Mariana Benítez (Prueba)'
          : channel === 'juan'
          ? 'Alejandro Cetani (Prueba)'
          : selectedContact?.nombre || 'Cliente de Prueba';

      const sampleVendedor = selectedContact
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
        channel === 'general' ? defaultEmpresa || 'General' : channelLabel;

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
        setTestFeedback({
          type: 'success',
          text: `Prueba enviada al canal ${channelLabel}.`,
        });
      } else {
        setTestFeedback({
          type: 'error',
          text: `${channelLabel}: ${result.error || 'Teams rechazó la prueba.'}`,
        });
      }
    } catch {
      setTestFeedback({
        type: 'error',
        text: 'No se pudo conectar con el servidor.',
      });
    } finally {
      setTestingTarget(null);
    }
  };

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
  const previewRemito = selectedContact
    ? extractRemitoFromContact(selectedContact)
    : '18178573';
  const previewTimestamp = formatTeamsTimestamp(new Date());

  const hasSavedAny = hasAnyTeamsWebhookConfigured(config);
  const summaryParts: string[] = [];
  if (config.webhookUrlJuan.trim()) summaryParts.push(`JC (${maskWebhookUrl(config.webhookUrlJuan)})`);
  if (config.webhookUrlBosch.trim()) summaryParts.push(`Bosch (${maskWebhookUrl(config.webhookUrlBosch)})`);
  if (config.webhookUrl.trim()) summaryParts.push('General');

  return (
    <section
      id={id}
      className="bg-white border border-neutral-200 rounded-lg overflow-hidden"
    >
      <div
        onClick={toggleExpanded}
        className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-neutral-50/70 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900 whitespace-nowrap">
            Microsoft Teams
          </h2>
          <span className="text-xs text-neutral-500 truncate">
            {hasSavedAny
              ? `${config.enabled ? 'Activo' : 'Pausado'} · ${summaryParts.join(' / ')}`
              : 'Sin configurar'}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleToggleQuickEnabled}
            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              draftEnabled
                ? 'bg-[#111827] text-white border-[#111827]'
                : 'bg-white hover:bg-neutral-100 text-neutral-700 border-neutral-200'
            }`}
          >
            {draftEnabled ? 'Activo' : 'Activar'}
          </button>
          <span className="text-neutral-400">
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </div>
      </div>

      {isExpanded && (
        <form
          onSubmit={handleSave}
          className="px-5 pb-5 pt-4 border-t border-neutral-200 grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs"
        >
          <div className="lg:col-span-7 space-y-4">
            {/* Canal Juan Construye */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-[#0057D9]">
                  Juan Construye
                </label>
                {juanInspection.kind === 'invalid' && (
                  <span className="text-[11px] text-[#E20015]">{juanInspection.label}</span>
                )}
              </div>
              <div className="flex gap-2">
                <div className="relative flex items-center flex-1">
                  <input
                    type={showUrlJuan ? 'text' : 'password'}
                    value={draftUrlJuan}
                    onChange={(e) => {
                      setDraftUrlJuan(e.target.value);
                      setTestFeedback(null);
                    }}
                    placeholder="https://..."
                    className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] text-neutral-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUrlJuan((prev) => !prev)}
                    className="absolute right-2 p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  >
                    {showUrlJuan ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleSendTestForChannel('juan')}
                  disabled={testingTarget !== null}
                  className="px-3 py-2 rounded-md text-xs font-medium text-neutral-700 bg-white hover:bg-neutral-100 border border-neutral-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {testingTarget === 'juan' ? 'Probando...' : 'Probar'}
                </button>
              </div>
            </div>

            {/* Canal Bosch & Cia */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-[#E20015]">
                  Bosch & Cia
                </label>
                {boschInspection.kind === 'invalid' && (
                  <span className="text-[11px] text-[#E20015]">{boschInspection.label}</span>
                )}
              </div>
              <div className="flex gap-2">
                <div className="relative flex items-center flex-1">
                  <input
                    type={showUrlBosch ? 'text' : 'password'}
                    value={draftUrlBosch}
                    onChange={(e) => {
                      setDraftUrlBosch(e.target.value);
                      setTestFeedback(null);
                    }}
                    placeholder="https://..."
                    className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#E20015]/25 focus:border-[#E20015] text-neutral-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUrlBosch((prev) => !prev)}
                    className="absolute right-2 p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  >
                    {showUrlBosch ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleSendTestForChannel('bosch')}
                  disabled={testingTarget !== null}
                  className="px-3 py-2 rounded-md text-xs font-medium text-neutral-700 bg-white hover:bg-neutral-100 border border-neutral-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {testingTarget === 'bosch' ? 'Probando...' : 'Probar'}
                </button>
              </div>
            </div>

            {/* Webhook general opcional */}
            <div>
              <button
                type="button"
                onClick={() => setShowGeneralField((prev) => !prev)}
                className="text-xs font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer"
              >
                {showGeneralField ? 'Ocultar canal general' : '+ Canal general de respaldo'}
              </button>

              {showGeneralField && (
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-medium text-neutral-700">General</label>
                    {generalInspection.kind === 'invalid' && (
                      <span className="text-[11px] text-[#E20015]">{generalInspection.label}</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <div className="relative flex items-center flex-1">
                      <input
                        type={showUrlGeneral ? 'text' : 'password'}
                        value={draftUrlGeneral}
                        onChange={(e) => {
                          setDraftUrlGeneral(e.target.value);
                          setTestFeedback(null);
                        }}
                        placeholder="https://..."
                        className="w-full text-xs font-mono pl-3 pr-9 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 text-neutral-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUrlGeneral((prev) => !prev)}
                        className="absolute right-2 p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                      >
                        {showUrlGeneral ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSendTestForChannel('general')}
                      disabled={testingTarget !== null}
                      className="px-3 py-2 rounded-md text-xs font-medium text-neutral-700 bg-white hover:bg-neutral-100 border border-neutral-300 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {testingTarget === 'general' ? 'Probando...' : 'Probar'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Formato
                </label>
                <select
                  value={draftMode}
                  onChange={(e) => setDraftMode(e.target.value as TeamsCompatibilityMode)}
                  className="w-full text-xs px-2.5 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 text-neutral-900"
                >
                  <option value="auto">Automático</option>
                  <option value="workflows">Workflows (Adaptive Card)</option>
                  <option value="legacy">Conector clásico (MessageCard)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Vendedor predeterminado
                </label>
                <input
                  type="text"
                  value={draftDefaultVendedor}
                  onChange={(e) => setDraftDefaultVendedor(e.target.value)}
                  placeholder="Laura Ravera"
                  className="w-full text-xs px-2.5 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 text-neutral-900"
                />
              </div>
            </div>

            {testFeedback && (
              <div
                className={`px-3.5 py-2.5 rounded-md border flex items-start gap-2 text-xs ${
                  testFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {testFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-[#E20015] shrink-0 mt-0.5" />
                )}
                <span>{testFeedback.text}</span>
              </div>
            )}

            {saveFeedback && (
              <div className="px-3.5 py-2 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center gap-2 text-xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{saveFeedback}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draftEnabled}
                  onChange={(e) => setDraftEnabled(e.target.checked)}
                  className="rounded text-[#111827] focus:ring-[#0057D9] w-4 h-4 cursor-pointer"
                />
                <span className="text-neutral-700 font-medium">
                  Notificar a Teams al enviar por WhatsApp
                </span>
              </label>

              <button
                type="submit"
                disabled={isSavingConfig}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium text-white bg-[#111827] hover:bg-neutral-800 transition-colors whitespace-nowrap ml-auto disabled:opacity-60 cursor-pointer"
              >
                {isSavingConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSavingConfig ? 'Guardando...' : 'Guardar canales'}</span>
              </button>
            </div>
          </div>

          {/* Vista previa */}
          <div className="lg:col-span-5">
            <div className="h-full rounded-md border border-neutral-200 bg-neutral-50/70 p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-600">Vista previa Teams</span>
                <span
                  className={`font-semibold ${
                    previewTarget.targetChannel === 'Bosch & Cia'
                      ? 'text-[#E20015]'
                      : previewTarget.targetChannel === 'Juan Construye'
                      ? 'text-[#0057D9]'
                      : 'text-neutral-700'
                  }`}
                >
                  {previewTarget.targetChannel}
                </span>
              </div>

              <div className="bg-white rounded-md border border-neutral-200 p-4 space-y-3">
                <div className="border-b border-neutral-100 pb-2">
                  <p className="text-xs font-semibold text-neutral-900">
                    Aviso enviado por WhatsApp
                    {previewTarget.empresa ? ` — ${previewTarget.empresa}` : ''}
                  </p>
                </div>

                <dl className="grid grid-cols-1 gap-2 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-neutral-500">Cliente</dt>
                    <dd className="font-medium text-neutral-900 text-right truncate">
                      {previewCliente}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-neutral-500">Vendedor</dt>
                    <dd className="font-medium text-neutral-900 text-right truncate">
                      {previewVendedor}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-neutral-500 shrink-0">
                      {previewFactura.includes(',') ? 'Facturas' : 'Factura'}
                    </dt>
                    <dd className="font-mono tabular-nums font-medium text-neutral-900 text-right break-words">
                      {previewFactura}
                    </dd>
                  </div>
                  {previewRemito && previewRemito !== previewFactura && (
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-neutral-500 shrink-0">
                        {previewRemito.includes(',') ? 'Remitos' : 'Remito'}
                      </dt>
                      <dd className="font-mono tabular-nums font-medium text-neutral-900 text-right break-words">
                        {previewRemito}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-neutral-100">
                    <dt className="text-neutral-500">Fecha</dt>
                    <dd className="font-mono tabular-nums text-[11px] text-neutral-700 text-right">
                      {previewTimestamp}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </form>
      )}
    </section>
  );
};
