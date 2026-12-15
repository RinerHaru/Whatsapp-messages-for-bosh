export type ContactStatus = 'Pendiente' | 'Mensaje Generado' | 'Enviado' | 'No enviado';
export type EmpresaTipo = 'Juan Construye' | 'Bosch & Cia';

export interface Contact {
  id: string;
  nombre: string;
  telefono: string;
  telefonoFormateado: string;
  telefonoValido: boolean;
  telefonoError?: string;
  pedido: string;
  remitos?: string[];
  facturas?: string[];
  groupedRowCount?: number;
  groupedRows?: Record<string, string>[];
  empresa?: EmpresaTipo;
  empresaPrefix?: string;
  estado: ContactStatus;
  enviadoAt?: string;
  motivoNoEnvio?: string;
  noEnviadoAt?: string;
  paisDetectado?: { name: string; flag: string; dialCode: string };
  datosExtra?: Record<string, string>;
  origenArchivo?: string;
}

export interface ImportStats {
  addedCount: number;
  duplicateCount: number;
  totalCount: number;
  wasSampleReplaced: boolean;
  sourceName?: string;
}

export interface ColumnMapping {
  nombreCol: string;
  telefonoCol: string;
  pedidoCol: string;
}

export type DashboardDatasetKey =
  | 'status'
  | 'reasons'
  | 'company'
  | 'sellers'
  | 'sellerNotSent'
  | 'timeline'
  | 'teams';
export type DashboardChartType = 'bar' | 'horizontalBar' | 'donut' | 'area';
export type DashboardCompanyScope = 'all' | 'Juan Construye' | 'Bosch & Cia';
export type DashboardMetricId =
  | 'total'
  | 'sent'
  | 'notSent'
  | 'pending'
  | 'invalid'
  | 'successRate'
  | 'topReason'
  | 'teamsSent'
  | 'sellersCount'
  | 'topSellerSent'
  | 'topSellerNotSent';

export interface DashboardPreferences {
  selectedDataset: DashboardDatasetKey;
  chartType: DashboardChartType;
  companyScope: DashboardCompanyScope;
  sellerScope?: string;
  visibleMetrics: DashboardMetricId[];
}

export interface TemplateConfig {
  template: string;
  defaultCountryCode: string; // e.g. '54', '52', '34', '57', etc.
  horario: string;
  tienda: string;
  empresa?: string;
  nonDeliveryReasons?: string[];
  dashboardPrefs?: DashboardPreferences;
}

export interface CountryCodeOption {
  name: string;
  code: string;
  dialCode: string;
  flag: string;
  example: string;
}

export type TeamsCompatibilityMode = 'auto' | 'workflows' | 'legacy';

export interface TeamsWebhookConfig {
  enabled: boolean;
  webhookUrlJuan: string;
  webhookUrlBosch: string;
  webhookUrl: string;
  compatibilityMode: TeamsCompatibilityMode;
  defaultVendedor: string;
}

export type TeamsDispatchStatus = 'idle' | 'sending' | 'sent' | 'error';

export interface TeamsDispatchInfo {
  status: TeamsDispatchStatus;
  sentAt?: string;
  error?: string;
  formatUsed?: 'workflows' | 'legacy';
  targetChannel?: 'Juan Construye' | 'Bosch & Cia' | 'General';
}


