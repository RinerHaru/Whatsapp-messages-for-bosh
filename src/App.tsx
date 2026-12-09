import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Database,
  Loader2,
  LogOut,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { StatsCards } from './components/StatsCards';
import { DataImporter } from './components/DataImporter';
import { TemplateEditor } from './components/TemplateEditor';
import { ContactsTable } from './components/ContactsTable';
import { StandaloneExportModal } from './components/StandaloneExportModal';
import { AddContactModal } from './components/AddContactModal';
import { TeamsWebhookPanel } from './components/TeamsWebhookPanel';
import { LoginScreen } from './components/LoginScreen';
import { SupabaseSetupModal } from './components/SupabaseSetupModal';
import { UsersManagementModal } from './components/UsersManagementModal';
import {
  Contact,
  ColumnMapping,
  TemplateConfig,
  ImportStats,
  TeamsWebhookConfig,
  TeamsDispatchInfo,
} from './types';
import { getSampleContacts, SAMPLE_CSV_CONTENT } from './data/sampleContacts';
import { DEFAULT_TEMPLATE } from './utils/messageFormatter';
import { sanitizeAndFormatPhone } from './utils/phoneFormatter';
import { detectEmpresaFromRemito } from './utils/empresaDetector';
import {
  DEFAULT_TEAMS_CONFIG,
  loadProtectedTeamsConfig,
  loadTeamsConfig,
  saveProtectedTeamsConfig,
  sendContactNotificationToTeams,
  hasAnyTeamsWebhookConfigured,
} from './utils/teamsWebhookClient';
import {
  AuthenticatedUser,
  getCurrentUser,
  logoutSession,
  registerUnauthorizedHandler,
} from './utils/authClient';
import { hasSupabaseConnection } from './utils/supabaseConfig';
import {
  loadUserWorkspace,
  saveUserWorkspace,
  UserWorkspaceData,
} from './utils/workspaceClient';

const DEFAULT_HEADERS = ['Nombre', 'Telefono', 'Pedido', 'Fecha', 'Detalle'];
const DEFAULT_MAPPING: ColumnMapping = {
  nombreCol: 'Nombre',
  telefonoCol: 'Telefono',
  pedidoCol: 'Pedido',
};
const DEFAULT_TEMPLATE_CONFIG: TemplateConfig = {
  template: DEFAULT_TEMPLATE,
  defaultCountryCode: 'auto',
  empresa: 'Juan Construye',
  horario: 'Lunes a Viernes de 09:00 a 19:00 hs',
  tienda: 'Local Central (Av. Corrientes 1234)',
};

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(30 * 60 * 1000);
  const [isUsersModalOpen, setIsUsersModalOpen] = useState(false);
  const [workspaceSyncStatus, setWorkspaceSyncStatus] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [workspaceSyncError, setWorkspaceSyncError] = useState<string | null>(null);

  // Contactos mantenidos vacíos hasta iniciar sesión correctamente
  const [contacts, setContacts] = useState<Contact[]>([]);

  // Modal para agregar contacto manual
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);

  // Indica si la lista actual contiene únicamente los datos de muestra iniciales
  const [isSampleData, setIsSampleData] = useState<boolean>(true);

  // Modo de importación: 'append' (añadir/acumular, por defecto) o 'replace' (reemplazar)
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');

  const [headers, setHeaders] = useState<string[]>([
    'Nombre',
    'Telefono',
    'Pedido',
    'Fecha',
    'Detalle',
  ]);

  const [currentMapping, setCurrentMapping] = useState<ColumnMapping>({
    nombreCol: 'Nombre',
    telefonoCol: 'Telefono',
    pedidoCol: 'Pedido',
  });

  const [rawCsvText, setRawCsvText] = useState<string>('');

  const [templateConfig, setTemplateConfig] = useState<TemplateConfig>({
    template: DEFAULT_TEMPLATE,
    defaultCountryCode: 'auto',
    empresa: 'Juan Construye',
    horario: 'Lunes a Viernes de 09:00 a 19:00 hs',
    tienda: 'Local Central (Av. Corrientes 1234)',
  });

  const [currentFilter, setCurrentFilter] = useState<'all' | 'Pendiente' | 'Enviado' | 'invalid'>('all');
  const [selectedContactId, setSelectedContactId] = useState<string | undefined>(undefined);

  // Modal de exportación y conexión Supabase
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState(false);
  const [supabaseConnected, setSupabaseConnected] = useState<boolean>(() =>
    hasSupabaseConnection()
  );

  // Configuración y estado de envíos a Microsoft Teams Webhook (solo cargados tras autenticación)
  const [teamsConfig, setTeamsConfig] = useState<TeamsWebhookConfig>(DEFAULT_TEAMS_CONFIG);
  const [teamsStatuses, setTeamsStatuses] = useState<Record<string, TeamsDispatchInfo>>({});

  // Control de sincronización automática por usuario
  const isWorkspaceHydratedRef = useRef<boolean>(false);
  const skipNextSaveEffectRef = useRef<boolean>(false);
  const isDirtyRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);
  const latestWorkspaceRef = useRef<UserWorkspaceData>({
    contacts: [],
    headers: DEFAULT_HEADERS,
    columnMapping: DEFAULT_MAPPING,
    templateConfig: DEFAULT_TEMPLATE_CONFIG,
    teamsStatuses: {},
    importMode: 'append',
    selectedContactId: null,
    isSampleData: true,
    rawCsvText: '',
  });

  latestWorkspaceRef.current = {
    contacts,
    headers,
    columnMapping: currentMapping,
    templateConfig,
    teamsStatuses,
    importMode,
    selectedContactId: selectedContactId || null,
    isSampleData,
    rawCsvText,
  };

  const clearSensitiveWorkspaceState = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    isWorkspaceHydratedRef.current = false;
    skipNextSaveEffectRef.current = false;
    isDirtyRef.current = false;

    setCurrentUser(null);
    setContacts([]);
    setHeaders(DEFAULT_HEADERS);
    setCurrentMapping(DEFAULT_MAPPING);
    setTemplateConfig(DEFAULT_TEMPLATE_CONFIG);
    setImportMode('append');
    setIsSampleData(true);
    setRawCsvText('');
    setSelectedContactId(undefined);
    setTeamsConfig(DEFAULT_TEAMS_CONFIG);
    setTeamsStatuses({});
    setWorkspaceSyncStatus('idle');
    setWorkspaceSyncError(null);
    setIsAddContactOpen(false);
    setIsExportOpen(false);
    setIsUsersModalOpen(false);
  }, []);

  const flushWorkspaceSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!isDirtyRef.current) return;

    isDirtyRef.current = false;
    setWorkspaceSyncStatus('saving');
    setWorkspaceSyncError(null);
    try {
      await saveUserWorkspace(latestWorkspaceRef.current);
      setWorkspaceSyncStatus('saved');
    } catch (err) {
      isDirtyRef.current = true;
      setWorkspaceSyncStatus('error');
      setWorkspaceSyncError(
        err instanceof Error
          ? err.message
          : 'No se pudieron guardar los contactos.'
      );
    }
  }, []);

  const handleLogout = useCallback(
    async (reason?: string) => {
      await flushWorkspaceSave();
      void logoutSession();
      clearSensitiveWorkspaceState();
      setIsAuthenticated(false);
      setLoginNotice(reason || null);
    },
    [clearSensitiveWorkspaceState, flushWorkspaceSave]
  );

  const hydrateWorkspaceForCurrentUser = useCallback(async () => {
    isWorkspaceHydratedRef.current = false;
    isDirtyRef.current = false;
    skipNextSaveEffectRef.current = true;

    const [wsOutcome, teamsOutcome] = await Promise.allSettled([
      loadUserWorkspace(),
      loadProtectedTeamsConfig(),
    ]);

    if (teamsOutcome.status === 'fulfilled') {
      setTeamsConfig(teamsOutcome.value.config);
    } else {
      setTeamsConfig(loadTeamsConfig());
    }

    if (wsOutcome.status === 'fulfilled') {
      const { found, workspace } = wsOutcome.value;
      if (found && workspace) {
        const loadedContacts = Array.isArray(workspace.contacts) ? workspace.contacts : [];
        const loadedHeaders =
          Array.isArray(workspace.headers) && workspace.headers.length > 0
            ? workspace.headers
            : DEFAULT_HEADERS;
        const loadedMapping: ColumnMapping = {
          ...DEFAULT_MAPPING,
          ...(workspace.columnMapping || {}),
        };
        const loadedTemplate: TemplateConfig = {
          ...DEFAULT_TEMPLATE_CONFIG,
          ...(workspace.templateConfig || {}),
        };

        setContacts(loadedContacts);
        setHeaders(loadedHeaders);
        setCurrentMapping(loadedMapping);
        setTemplateConfig(loadedTemplate);
        setTeamsStatuses(workspace.teamsStatuses || {});
        setImportMode(workspace.importMode === 'replace' ? 'replace' : 'append');
        setIsSampleData(Boolean(workspace.isSampleData));
        setRawCsvText(typeof workspace.rawCsvText === 'string' ? workspace.rawCsvText : '');
        setSelectedContactId(workspace.selectedContactId || loadedContacts[0]?.id);
        setWorkspaceSyncStatus('saved');
        setWorkspaceSyncError(null);
      } else {
        const samples = getSampleContacts();
        setContacts(samples);
        setHeaders(DEFAULT_HEADERS);
        setCurrentMapping(DEFAULT_MAPPING);
        setTemplateConfig(DEFAULT_TEMPLATE_CONFIG);
        setTeamsStatuses({});
        setImportMode('append');
        setIsSampleData(true);
        setRawCsvText(SAMPLE_CSV_CONTENT);
        setSelectedContactId(samples[0]?.id);
        setWorkspaceSyncStatus('idle');
        setWorkspaceSyncError(null);
      }
    } else {
      const samples = getSampleContacts();
      setContacts(samples);
      setHeaders(DEFAULT_HEADERS);
      setCurrentMapping(DEFAULT_MAPPING);
      setTemplateConfig(DEFAULT_TEMPLATE_CONFIG);
      setTeamsStatuses({});
      setImportMode('append');
      setIsSampleData(true);
      setRawCsvText(SAMPLE_CSV_CONTENT);
      setSelectedContactId(samples[0]?.id);
      setWorkspaceSyncStatus('error');
      setWorkspaceSyncError(
        wsOutcome.reason instanceof Error
          ? wsOutcome.reason.message
          : 'No se pudo cargar la lista guardada.'
      );
    }

    isWorkspaceHydratedRef.current = true;
  }, []);

  const handleLoginSuccess = useCallback(
    async (meta: {
      expiresAt?: number;
      idleTimeoutMs?: number;
      user?: AuthenticatedUser;
    }) => {
      setSupabaseConnected(hasSupabaseConnection());
      setCurrentUser(meta.user || getCurrentUser());
      await hydrateWorkspaceForCurrentUser();
      if (meta.idleTimeoutMs && meta.idleTimeoutMs > 60_000) {
        setIdleTimeoutMs(meta.idleTimeoutMs);
      }
      setLoginNotice(null);
      setIsAuthenticated(true);
    },
    [hydrateWorkspaceForCurrentUser]
  );

  useEffect(() => {
    registerUnauthorizedHandler((reason) => {
      clearSensitiveWorkspaceState();
      setIsAuthenticated(false);
      setLoginNotice(reason || 'Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
    });
    return () => registerUnauthorizedHandler(null);
  }, [clearSensitiveWorkspaceState]);

  // Guardado automático con debounce cada vez que cambia la lista, estado de envíos o configuración
  useEffect(() => {
    if (!isAuthenticated || !isWorkspaceHydratedRef.current) return;
    if (skipNextSaveEffectRef.current) {
      skipNextSaveEffectRef.current = false;
      return;
    }

    isDirtyRef.current = true;
    setWorkspaceSyncStatus('saving');

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushWorkspaceSave();
    }, 400);
  }, [
    isAuthenticated,
    contacts,
    headers,
    currentMapping,
    templateConfig,
    teamsStatuses,
    importMode,
    selectedContactId,
    isSampleData,
    rawCsvText,
    flushWorkspaceSave,
  ]);

  // Guardar inmediatamente si el usuario cambia de pestaña o minimiza la ventana
  useEffect(() => {
    if (!isAuthenticated) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && isDirtyRef.current) {
        void flushWorkspaceSave();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [isAuthenticated, flushWorkspaceSave]);

  // Cierre automático por inactividad cuando la sesión está activa
  useEffect(() => {
    if (!isAuthenticated) return;

    let idleTimer: number | undefined;
    const resetTimer = () => {
      if (idleTimer !== undefined) {
        window.clearTimeout(idleTimer);
      }
      idleTimer = window.setTimeout(() => {
        void handleLogout('Tu sesión se cerró automáticamente por inactividad.');
      }, idleTimeoutMs);
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'mousedown',
      'touchstart',
      'scroll',
    ];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (idleTimer !== undefined) {
        window.clearTimeout(idleTimer);
      }
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [isAuthenticated, idleTimeoutMs, handleLogout]);

  const handleChangeTeamsConfig = async (newConfig: TeamsWebhookConfig) => {
    const previous = teamsConfig;
    setTeamsConfig(newConfig);
    try {
      await saveProtectedTeamsConfig(newConfig);
    } catch (err) {
      setTeamsConfig(previous);
      throw err;
    }
  };

  const handleNotifyTeams = async (contact: Contact) => {
    if (!teamsConfig.enabled || !hasAnyTeamsWebhookConfigured(teamsConfig)) {
      return;
    }

    const now = new Date();
    setTeamsStatuses((prev) => ({
      ...prev,
      [contact.id]: { status: 'sending' },
    }));

    const result = await sendContactNotificationToTeams(
      contact,
      teamsConfig,
      now,
      templateConfig.empresa
    );

    if (result.success) {
      setTeamsStatuses((prev) => ({
        ...prev,
        [contact.id]: {
          status: 'sent',
          sentAt: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          formatUsed: result.formatUsed,
          targetChannel: result.targetChannel,
        },
      }));
    } else {
      setTeamsStatuses((prev) => ({
        ...prev,
        [contact.id]: {
          status: 'error',
          targetChannel: result.targetChannel,
          error: result.error || 'Error al enviar el aviso a Microsoft Teams.',
        },
      }));
    }
  };

  // Manejador de cambio de código de país por defecto
  const handleCountryCodeChange = (newCode: string) => {
    setTemplateConfig((prev) => ({ ...prev, defaultCountryCode: newCode }));

    // Recalcular el formateo de los teléfonos existentes
    setContacts((prev) =>
      prev.map((c) => {
        const res = sanitizeAndFormatPhone(c.telefono, newCode);
        return {
          ...c,
          telefonoFormateado: res.formatted,
          telefonoValido: res.isValid,
          telefonoError: res.error,
          paisDetectado: res.country,
        };
      })
    );
  };

  // Carga de nuevos contactos desde CSV, Excel o Google Sheets con opción de añadir (acumular) o reemplazar
  const handleImportSuccess = (
    newContacts: Contact[],
    newHeaders: string[],
    newMapping: ColumnMapping,
    rawText?: string,
    modeOverride?: 'append' | 'replace'
  ): ImportStats => {
    const effectiveMode = modeOverride || importMode;

    // Fusionar encabezados para mantener disponibles todas las etiquetas detectadas
    setHeaders((prev) => Array.from(new Set([...prev, ...newHeaders])));
    setCurrentMapping(newMapping);
    if (rawText) {
      setRawCsvText(rawText);
    }

    // Caso 1: Reemplazo explícito O reemplazo inicial si sólo había datos demo de muestra
    if (effectiveMode === 'replace' || (isSampleData && contacts.length <= 8)) {
      setContacts(newContacts);
      setIsSampleData(false);
      if (newContacts.length > 0) {
        setSelectedContactId(newContacts[0].id);
      }
      return {
        addedCount: newContacts.length,
        duplicateCount: 0,
        totalCount: newContacts.length,
        wasSampleReplaced: isSampleData,
      };
    }

    // Caso 2: MODO AÑADIR (Acumular planillas sin borrar lo anterior)
    let addedCount = 0;
    let duplicateCount = 0;

    // Conjunto de claves para evitar órdenes duplicadas exactas
    const existingOrderKeys = new Set<string>();
    const existingPhoneNameKeys = new Set<string>();

    for (const c of contacts) {
      const cleanP = (c.pedido || '').trim().toLowerCase();
      const cleanPh = (c.telefonoFormateado || c.telefono || '').replace(/\D/g, '');
      const cleanN = (c.nombre || '').trim().toLowerCase();

      if (cleanP && cleanPh) {
        existingOrderKeys.add(`${cleanP}|${cleanPh}`);
      }
      if (cleanPh && cleanN) {
        existingPhoneNameKeys.add(`${cleanPh}|${cleanN}`);
      }
    }

    const uniqueNew: Contact[] = [];
    for (const nc of newContacts) {
      const cleanP = (nc.pedido || '').trim().toLowerCase();
      const cleanPh = (nc.telefonoFormateado || nc.telefono || '').replace(/\D/g, '');
      const cleanN = (nc.nombre || '').trim().toLowerCase();

      const isDupByOrder = cleanP && cleanPh && existingOrderKeys.has(`${cleanP}|${cleanPh}`);
      const isDupByPhoneName = cleanPh && cleanN && existingPhoneNameKeys.has(`${cleanPh}|${cleanN}`);

      if (isDupByOrder || isDupByPhoneName) {
        duplicateCount++;
      } else {
        if (cleanP && cleanPh) existingOrderKeys.add(`${cleanP}|${cleanPh}`);
        if (cleanPh && cleanN) existingPhoneNameKeys.add(`${cleanPh}|${cleanN}`);
        uniqueNew.push(nc);
        addedCount++;
      }
    }

    setContacts((prev) => [...prev, ...uniqueNew]);
    setIsSampleData(false);

    if (!selectedContactId && uniqueNew.length > 0) {
      setSelectedContactId(uniqueNew[0].id);
    }

    return {
      addedCount,
      duplicateCount,
      totalCount: contacts.length + uniqueNew.length,
      wasSampleReplaced: false,
    };
  };

  // Actualizar mapeo de columnas y sincronizar datos en todos los contactos acumulados
  const handleMappingChange = (newMapping: ColumnMapping) => {
    setCurrentMapping(newMapping);

    setContacts((prev) =>
      prev.map((c) => {
        if (!c.datosExtra) return c;
        const newNombre =
          newMapping.nombreCol && c.datosExtra[newMapping.nombreCol] !== undefined
            ? c.datosExtra[newMapping.nombreCol]
            : c.nombre;
        const newTel =
          newMapping.telefonoCol && c.datosExtra[newMapping.telefonoCol] !== undefined
            ? c.datosExtra[newMapping.telefonoCol]
            : c.telefono;
        const newPed =
          newMapping.pedidoCol && c.datosExtra[newMapping.pedidoCol] !== undefined
            ? c.datosExtra[newMapping.pedidoCol]
            : c.pedido;

        const phoneRes = sanitizeAndFormatPhone(newTel, templateConfig.defaultCountryCode);
        const empRes = detectEmpresaFromRemito(newPed, c.datosExtra);

        return {
          ...c,
          nombre: String(newNombre).trim(),
          telefono: String(newTel).trim(),
          telefonoFormateado: phoneRes.formatted,
          telefonoValido: phoneRes.isValid,
          telefonoError: phoneRes.error,
          pedido: String(newPed).trim(),
          empresa: empRes.empresa || c.empresa,
          empresaPrefix: empRes.matchedPrefix || c.empresaPrefix,
        };
      })
    );
  };

  // Cambiar estado de contacto
  const handleUpdateStatus = (contactId: string, newStatus: 'Pendiente' | 'Enviado') => {
    setContacts((prev) =>
      prev.map((c) => {
        if (c.id === contactId) {
          return {
            ...c,
            estado: newStatus,
            enviadoAt:
              newStatus === 'Enviado'
                ? `Enviado ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : undefined,
          };
        }
        return c;
      })
    );
  };

  // Eliminar contacto
  const handleDeleteContact = (contactId: string) => {
    setContacts((prev) => prev.filter((c) => c.id !== contactId));
  };

  // Eliminar múltiples contactos (bulk)
  const handleBulkDeleteContacts = (contactIds: string[]) => {
    const idSet = new Set(contactIds);
    setContacts((prev) => prev.filter((c) => !idSet.has(c.id)));
  };

  // Cambiar estado masivo (bulk)
  const handleBulkUpdateStatus = (contactIds: string[], newStatus: 'Pendiente' | 'Enviado') => {
    const idSet = new Set(contactIds);
    const nowStr = `Enviado ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    setContacts((prev) =>
      prev.map((c) => {
        if (idSet.has(c.id)) {
          return {
            ...c,
            estado: newStatus,
            enviadoAt: newStatus === 'Enviado' ? (c.enviadoAt || nowStr) : undefined,
          };
        }
        return c;
      })
    );
  };

  // Modificar teléfono de un contacto cargado
  const handleUpdatePhone = (contactId: string, newPhone: string) => {
    const cleanPhone = newPhone.trim();
    setContacts((prev) =>
      prev.map((c) => {
        if (c.id === contactId) {
          const res = sanitizeAndFormatPhone(cleanPhone, templateConfig.defaultCountryCode);
          const updatedDatosExtra = c.datosExtra ? { ...c.datosExtra } : {};
          if (currentMapping.telefonoCol && updatedDatosExtra[currentMapping.telefonoCol] !== undefined) {
            updatedDatosExtra[currentMapping.telefonoCol] = cleanPhone;
          }
          updatedDatosExtra['Telefono'] = cleanPhone;

          return {
            ...c,
            telefono: cleanPhone,
            telefonoFormateado: res.formatted,
            telefonoValido: res.isValid,
            telefonoError: res.error,
            paisDetectado: res.country,
            datosExtra: updatedDatosExtra,
          };
        }
        return c;
      })
    );
  };

  // Agregar contacto manualmente
  const handleAddContact = (newContact: Contact) => {
    if (isSampleData && contacts.length <= 8) {
      setContacts([newContact]);
      setIsSampleData(false);
    } else {
      setContacts((prev) => [newContact, ...prev]);
      setIsSampleData(false);
    }
    if (newContact.datosExtra) {
      setHeaders((prev) => Array.from(new Set([...prev, ...Object.keys(newContact.datosExtra!)])));
    }
    setSelectedContactId(newContact.id);
  };

  // Cargar datos de muestra
  const handleLoadSample = () => {
    const samples = getSampleContacts();
    setContacts(samples);
    setIsSampleData(true);
    setHeaders(['Nombre', 'Telefono', 'Pedido', 'Fecha', 'Detalle']);
    setCurrentMapping({
      nombreCol: 'Nombre',
      telefonoCol: 'Telefono',
      pedidoCol: 'Pedido',
    });
    setRawCsvText(SAMPLE_CSV_CONTENT);
    setSelectedContactId(samples[0]?.id);
  };

  // Limpiar lista completa
  const handleClear = () => {
    if (window.confirm('¿Seguro que deseas vaciar todos los contactos de la lista actual?')) {
      setContacts([]);
      setSelectedContactId(undefined);
      setIsSampleData(false);
    }
  };

  const selectedContact = contacts.find((c) => c.id === selectedContactId) || contacts[0];

  // Columnas extras detectadas
  const extraColumns = headers.filter(
    (h) =>
      h !== currentMapping.nombreCol &&
      h !== currentMapping.telefonoCol &&
      h !== currentMapping.pedidoCol
  );

  if (!isAuthenticated) {
    return (
      <LoginScreen
        onLoginSuccess={handleLoginSuccess}
        noticeMessage={loginNotice}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans antialiased">
      {/* Contenido Principal */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2.5">
            {workspaceSyncStatus === 'saving' && (
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                <span>Guardando contactos y estados...</span>
              </span>
            )}
            {workspaceSyncStatus === 'saved' && (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Lista y estados guardados por usuario</span>
              </span>
            )}
            {workspaceSyncStatus === 'idle' && (
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                <Cloud className="w-3.5 h-3.5 text-slate-400" />
                <span>Espacio privado activo</span>
              </span>
            )}
            {workspaceSyncStatus === 'error' && (
              <button
                type="button"
                onClick={() => void flushWorkspaceSave()}
                title={workspaceSyncError || undefined}
                className="inline-flex items-center gap-1.5 text-rose-700 hover:text-rose-800 font-medium cursor-pointer"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {workspaceSyncError || 'Error al guardar'} · Reintentar
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 ml-auto">
            {currentUser?.role === 'admin' && (
              <>
                <button
                  type="button"
                  onClick={() => setIsUsersModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium transition-colors cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Usuarios</span>
                </button>
                <span aria-hidden="true">·</span>
              </>
            )}
            <button
              type="button"
              onClick={() => setIsSupabaseModalOpen(true)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${
                supabaseConnected
                  ? 'text-emerald-700 hover:text-emerald-800'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>{supabaseConnected ? 'Supabase activo' : 'Conectar Supabase'}</span>
            </button>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {currentUser?.username
                  ? `Usuario: ${currentUser.username}`
                  : 'Sesión protegida'}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 text-slate-600 hover:text-rose-700 font-medium transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>

        {/* Métricas y Resumen */}
        <StatsCards
          contacts={contacts}
          currentFilter={currentFilter}
          onFilterChange={setCurrentFilter}
        />

        {/* Paso 1: Importador de Datos (Con soporte para añadir múltiples planillas) */}
        <DataImporter
          onImportSuccess={handleImportSuccess}
          defaultCountryCode={templateConfig.defaultCountryCode}
          onCountryCodeChange={handleCountryCodeChange}
          headers={headers}
          currentMapping={currentMapping}
          onMappingChange={handleMappingChange}
          rawCsvText={rawCsvText}
          importMode={importMode}
          onImportModeChange={setImportMode}
          totalContactsCount={contacts.length}
          onClearContacts={handleClear}
          onOpenAddContact={() => setIsAddContactOpen(true)}
        />

        {/* Paso 2: Editor de Mensaje y Vista Previa */}
        <TemplateEditor
          config={templateConfig}
          onChangeConfig={setTemplateConfig}
          selectedContact={selectedContact}
          availableExtraColumns={extraColumns}
          headers={headers}
        />

        {/* Integración Microsoft Teams Webhook */}
        <TeamsWebhookPanel
          config={teamsConfig}
          onChangeConfig={handleChangeTeamsConfig}
          selectedContact={selectedContact}
          defaultEmpresa={templateConfig.empresa}
        />

        {/* Paso 3: Tabla Interactiva con Envío a WhatsApp */}
        <ContactsTable
          contacts={contacts}
          templateConfig={templateConfig}
          onCountryCodeChange={handleCountryCodeChange}
          onUpdateStatus={handleUpdateStatus}
          onBulkUpdateStatus={handleBulkUpdateStatus}
          onDeleteContact={handleDeleteContact}
          onBulkDeleteContacts={handleBulkDeleteContacts}
          onSelectContactForPreview={(c) => setSelectedContactId(c.id)}
          selectedContactId={selectedContactId}
          onClearContacts={handleClear}
          onAddContact={handleAddContact}
          onUpdatePhone={handleUpdatePhone}
          teamsConfig={teamsConfig}
          teamsStatuses={teamsStatuses}
          onNotifyTeams={handleNotifyTeams}
        />

      </main>

      {/* Modales */}
      <StandaloneExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
      />

      <AddContactModal
        isOpen={isAddContactOpen}
        onClose={() => setIsAddContactOpen(false)}
        onAddContact={handleAddContact}
        defaultCountryCode={templateConfig.defaultCountryCode}
      />

      <SupabaseSetupModal
        isOpen={isSupabaseModalOpen}
        onClose={() => setIsSupabaseModalOpen(false)}
        onConnectionChanged={async () => {
          const connected = hasSupabaseConnection();
          setSupabaseConnected(connected);
          if (connected) {
            try {
              const loaded = await loadProtectedTeamsConfig();
              setTeamsConfig(loaded.config);
            } catch {
              // Ignorar si aún falta desplegar teams-config o iniciar sesión en Supabase
            }
          }
        }}
      />

      <UsersManagementModal
        isOpen={isUsersModalOpen}
        onClose={() => setIsUsersModalOpen(false)}
        currentUsername={currentUser?.username}
      />
    </div>
  );
}
