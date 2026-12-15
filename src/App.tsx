import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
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
  DEFAULT_DASHBOARD_PREFS,
  InteractiveDashboard,
} from './components/InteractiveDashboard';
import {
  Contact,
  ColumnMapping,
  TemplateConfig,
  ImportStats,
  TeamsWebhookConfig,
  TeamsDispatchInfo,
  DashboardPreferences,
} from './types';
import { getSampleContacts, SAMPLE_CSV_CONTENT } from './data/sampleContacts';
import { DEFAULT_TEMPLATE } from './utils/messageFormatter';
import { sanitizeAndFormatPhone } from './utils/phoneFormatter';
import { recomputeContactWithMapping } from './utils/csvParser';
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
  nonDeliveryReasons: [],
  dashboardPrefs: DEFAULT_DASHBOARD_PREFS,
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

  const [templateConfig, setTemplateConfig] = useState<TemplateConfig>(DEFAULT_TEMPLATE_CONFIG);

  const [currentFilter, setCurrentFilter] = useState<
    'all' | 'Pendiente' | 'Enviado' | 'No enviado' | 'invalid' | 'Juan Construye' | 'Bosch & Cia'
  >('all');
  const [selectedContactId, setSelectedContactId] = useState<string | undefined>(undefined);
  const [openSection, setOpenSection] = useState<{
    dashboard: boolean;
    importer: boolean;
    template: boolean;
    teams: boolean;
  }>({
    dashboard: false,
    importer: false,
    template: false,
    teams: false,
  });

  // Modal de exportación y conexión de base de datos (solo admin)
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState(false);
  const [, setSupabaseConnected] = useState<boolean>(() =>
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
        const rawReasons = Array.isArray(workspace.templateConfig?.nonDeliveryReasons)
          ? workspace.templateConfig.nonDeliveryReasons
              .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
              .map((r) => r.trim())
          : [];
        const rawDashboardPrefs = workspace.templateConfig?.dashboardPrefs;
        const loadedDashboardPrefs: DashboardPreferences = {
          ...DEFAULT_DASHBOARD_PREFS,
          ...(rawDashboardPrefs && typeof rawDashboardPrefs === 'object'
            ? rawDashboardPrefs
            : {}),
          sellerScope:
            typeof rawDashboardPrefs?.sellerScope === 'string' &&
            rawDashboardPrefs.sellerScope.trim()
              ? rawDashboardPrefs.sellerScope
              : 'all',
          visibleMetrics:
            Array.isArray(rawDashboardPrefs?.visibleMetrics) &&
            rawDashboardPrefs.visibleMetrics.length > 0
              ? rawDashboardPrefs.visibleMetrics
              : DEFAULT_DASHBOARD_PREFS.visibleMetrics,
        };
        const loadedTemplate: TemplateConfig = {
          ...DEFAULT_TEMPLATE_CONFIG,
          ...(workspace.templateConfig || {}),
          nonDeliveryReasons: Array.from(new Set(rawReasons)),
          dashboardPrefs: loadedDashboardPrefs,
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

  const handleNotifyTeams = async (contact: Contact, notSentReasonOverride?: string) => {
    const effectiveReason =
      notSentReasonOverride ??
      (contact.estado === 'No enviado' ? contact.motivoNoEnvio : undefined);
    const isExplicitNotSent = Boolean(effectiveReason);

    if (!hasAnyTeamsWebhookConfigured(teamsConfig)) {
      if (isExplicitNotSent) {
        setTeamsStatuses((prev) => ({
          ...prev,
          [contact.id]: {
            status: 'error',
            error: 'Configura un webhook de Teams para enviar el aviso de no envío.',
          },
        }));
      }
      return;
    }

    if (!isExplicitNotSent && !teamsConfig.enabled) {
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
      templateConfig.empresa,
      effectiveReason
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

    // Caso 2: MODO AÑADIR (Acumular planillas sin borrar lo anterior ni fusionar entre archivos)
    let addedCount = 0;
    let duplicateCount = 0;

    const normalizeText = (val: string) =>
      val
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    const extractDocTokens = (c: Contact): string[] => {
      const tokens = new Set<string>();
      const pushTokens = (raw?: string) => {
        if (!raw) return;
        for (const part of raw.split(',')) {
          const cleanPart = part.trim().toLowerCase();
          if (cleanPart) tokens.add(cleanPart);
        }
      };
      if (c.remitos && c.remitos.length > 0) {
        c.remitos.forEach((r) => pushTokens(r));
      } else {
        pushTokens(c.pedido);
      }
      if (c.facturas && c.facturas.length > 0) {
        c.facturas.forEach((f) => pushTokens(f));
      }
      return Array.from(tokens);
    };

    const existingDocKeys = new Set<string>();
    const existingPhoneNameEmpresaKeys = new Set<string>();

    for (const c of contacts) {
      const cleanPh = (c.telefonoFormateado || c.telefono || '').replace(/\D/g, '');
      const cleanN = normalizeText(c.nombre || '');
      const cleanEmp = normalizeText(c.empresa || '');
      const docs = extractDocTokens(c);

      if (docs.length > 0 && cleanPh) {
        for (const doc of docs) {
          existingDocKeys.add(`${doc}|${cleanPh}|${cleanEmp}`);
        }
      } else if (cleanPh && cleanN) {
        existingPhoneNameEmpresaKeys.add(`${cleanPh}|${cleanN}|${cleanEmp}`);
      }
    }

    const uniqueNew: Contact[] = [];
    for (const nc of newContacts) {
      const cleanPh = (nc.telefonoFormateado || nc.telefono || '').replace(/\D/g, '');
      const cleanN = normalizeText(nc.nombre || '');
      const cleanEmp = normalizeText(nc.empresa || '');
      const ncDocs = extractDocTokens(nc);

      const isDupByDocs =
        ncDocs.length > 0 &&
        Boolean(cleanPh) &&
        ncDocs.every((doc) => existingDocKeys.has(`${doc}|${cleanPh}|${cleanEmp}`));
      const isDupByPhoneNameEmpresa =
        ncDocs.length === 0 &&
        Boolean(cleanPh && cleanN) &&
        existingPhoneNameEmpresaKeys.has(`${cleanPh}|${cleanN}|${cleanEmp}`);

      if (isDupByDocs || isDupByPhoneNameEmpresa) {
        duplicateCount++;
      } else {
        if (ncDocs.length > 0 && cleanPh) {
          for (const doc of ncDocs) {
            existingDocKeys.add(`${doc}|${cleanPh}|${cleanEmp}`);
          }
        } else if (cleanPh && cleanN) {
          existingPhoneNameEmpresaKeys.add(`${cleanPh}|${cleanN}|${cleanEmp}`);
        }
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
      prev.map((c) =>
        recomputeContactWithMapping(c, newMapping, templateConfig.defaultCountryCode)
      )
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
            motivoNoEnvio: undefined,
            noEnviadoAt: undefined,
          };
        }
        return c;
      })
    );
  };

  // Marcar contacto como no enviado por un motivo y notificar a Teams
  const handleMarkNotSent = (contact: Contact, reason: string) => {
    const cleanReason = reason.trim();
    if (!cleanReason) return;

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const updatedContact: Contact = {
      ...contact,
      estado: 'No enviado',
      motivoNoEnvio: cleanReason,
      noEnviadoAt: timeStr,
      enviadoAt: undefined,
    };

    setContacts((prev) =>
      prev.map((c) => (c.id === contact.id ? updatedContact : c))
    );

    void handleNotifyTeams(updatedContact, cleanReason);
  };

  const handleAddNonDeliveryReason = (reason: string) => {
    const cleanReason = reason.trim();
    if (!cleanReason) return;

    setTemplateConfig((prev) => {
      const existing = prev.nonDeliveryReasons || [];
      const alreadyExists = existing.some(
        (r) => r.trim().toLowerCase() === cleanReason.toLowerCase()
      );
      if (alreadyExists) return prev;
      return {
        ...prev,
        nonDeliveryReasons: [...existing, cleanReason],
      };
    });
  };

  const handleRemoveNonDeliveryReason = (reasonToRemove: string) => {
    setTemplateConfig((prev) => ({
      ...prev,
      nonDeliveryReasons: (prev.nonDeliveryReasons || []).filter(
        (r) => r !== reasonToRemove
      ),
    }));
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
            motivoNoEnvio: undefined,
            noEnviadoAt: undefined,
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

  const navigateToSection = (section: 'panel' | 'importer' | 'template' | 'teams' | 'contacts') => {
    if (section === 'importer' || section === 'template' || section === 'teams') {
      setOpenSection((prev) => ({ ...prev, [section]: true }));
    }
    const targetId =
      section === 'panel'
        ? 'panel'
        : section === 'importer'
        ? 'importar'
        : section === 'template'
        ? 'plantilla'
        : section === 'teams'
        ? 'teams'
        : 'contactos';
    window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex flex-col">
      {/* Barra Superior (3 zonas limpias) */}
      <header className="bg-white border-b border-neutral-200">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zona 1: Logos corporativos */}
          <div className="flex items-center gap-3 shrink-0">
            <img
              src="/assets/aistudio/1642186059057_f9ad7533.jpeg"
              alt="Bosch & Cia"
              referrerPolicy="no-referrer"
              className="h-6 w-auto object-contain"
            />
            <span className="h-4 w-px bg-neutral-200" aria-hidden="true" />
            <img
              src="/assets/aistudio/images_a385c2dc.png"
              alt="Juan Construye"
              referrerPolicy="no-referrer"
              className="h-6 w-auto rounded-xs object-contain"
            />
          </div>

          {/* Zona 2: Navegación limpia */}
          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-neutral-600">
            <button
              type="button"
              onClick={() => navigateToSection('panel')}
              className="hover:text-neutral-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Panel
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('importer')}
              className="hover:text-neutral-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Importar
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('template')}
              className="hover:text-neutral-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Plantilla
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('teams')}
              className="hover:text-neutral-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Teams
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('contacts')}
              className="hover:text-neutral-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Contactos
            </button>
          </nav>

          {/* Zona 3: Cuenta y acciones */}
          <div className="flex items-center gap-4 text-xs shrink-0">
            {workspaceSyncStatus === 'error' && (
              <button
                type="button"
                onClick={() => void flushWorkspaceSave()}
                title={workspaceSyncError || undefined}
                className="inline-flex items-center gap-1 text-[#E20015] hover:underline font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Reintentar guardado</span>
              </button>
            )}

            {currentUser?.role === 'admin' && (
              <>
                <button
                  type="button"
                  onClick={() => setIsUsersModalOpen(true)}
                  className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Usuarios
                </button>
                <button
                  type="button"
                  onClick={() => setIsSupabaseModalOpen(true)}
                  className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Base de datos
                </button>
              </>
            )}

            {currentUser?.username && (
              <span className="hidden sm:inline text-neutral-500 font-mono text-[11px] whitespace-nowrap shrink-0">
                {currentUser.username}
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-3 py-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Salir
            </button>
          </div>
        </div>
      </header>

      {/* Contenido Principal */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Dashboard inicial */}
        <StatsCards
          contacts={contacts}
          currentFilter={currentFilter}
          onFilterChange={setCurrentFilter}
        />

        {/* Dashboard analítico interactivo plegable */}
        <InteractiveDashboard
          id="dashboard"
          isExpanded={openSection.dashboard}
          onToggleExpand={() =>
            setOpenSection((prev) => ({ ...prev, dashboard: !prev.dashboard }))
          }
          contacts={contacts}
          teamsStatuses={teamsStatuses}
          prefs={templateConfig.dashboardPrefs || DEFAULT_DASHBOARD_PREFS}
          onChangePrefs={(nextPrefs) =>
            setTemplateConfig((prev) => ({
              ...prev,
              dashboardPrefs: nextPrefs,
            }))
          }
          onFilterTable={setCurrentFilter}
        />

        {/* Herramientas operativas plegables */}
        <div className="space-y-3">
          <DataImporter
            id="importar"
            isExpanded={openSection.importer}
            onToggleExpand={() =>
              setOpenSection((prev) => ({ ...prev, importer: !prev.importer }))
            }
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

          <TemplateEditor
            id="plantilla"
            isExpanded={openSection.template}
            onToggleExpand={() =>
              setOpenSection((prev) => ({ ...prev, template: !prev.template }))
            }
            config={templateConfig}
            onChangeConfig={setTemplateConfig}
            selectedContact={selectedContact}
            availableExtraColumns={extraColumns}
            headers={headers}
          />

          <TeamsWebhookPanel
            id="teams"
            isExpanded={openSection.teams}
            onToggleExpand={() =>
              setOpenSection((prev) => ({ ...prev, teams: !prev.teams }))
            }
            config={teamsConfig}
            onChangeConfig={handleChangeTeamsConfig}
            selectedContact={selectedContact}
            defaultEmpresa={templateConfig.empresa}
          />
        </div>

        {/* Tabla de Contactos */}
        <ContactsTable
          id="contactos"
          contacts={contacts}
          templateConfig={templateConfig}
          statusFilter={currentFilter}
          onStatusFilterChange={setCurrentFilter}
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
          nonDeliveryReasons={templateConfig.nonDeliveryReasons || []}
          onAddNonDeliveryReason={handleAddNonDeliveryReason}
          onRemoveNonDeliveryReason={handleRemoveNonDeliveryReason}
          onMarkNotSent={handleMarkNotSent}
          columnMapping={currentMapping}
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
        columnMapping={currentMapping}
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
