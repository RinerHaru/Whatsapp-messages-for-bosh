import React, { useState } from 'react';
import {
  X,
  Database,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Loader2,
  Eye,
  EyeOff,
  Trash2,
  Terminal,
  ShieldCheck,
  Code2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  clearSupabaseConnection,
  getSupabaseConnection,
  saveSupabaseConnection,
  testSupabaseEdgeConnection,
} from '../utils/supabaseConfig';
import appAuthCode from '../../supabase/functions/app-auth/index.ts?raw';
import teamsConfigCode from '../../supabase/functions/teams-config/index.ts?raw';
import teamsWebhookCode from '../../supabase/functions/teams-webhook/index.ts?raw';
import fetchSpreadsheetCode from '../../supabase/functions/fetch-spreadsheet/index.ts?raw';

interface SupabaseSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnectionChanged?: () => void;
}

const SUPABASE_SQL_SNIPPET = `create table if not exists public.auth_attempts (
  key text primary key,
  failures integer not null default 0,
  lockout_strikes integer not null default 0,
  locked_until timestamptz null,
  last_failure_at timestamptz not null default now(),
  window_start timestamptz not null default now()
);

create table if not exists public.app_sessions (
  id text primary key,
  ua_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_activity_at timestamptz not null default now()
);

create index if not exists idx_app_sessions_expires_at
  on public.app_sessions (expires_at);

create table if not exists public.teams_settings (
  id text primary key default 'default',
  enabled boolean not null default false,
  webhook_url_juan text not null default '',
  webhook_url_bosch text not null default '',
  webhook_url_general text not null default '',
  compatibility_mode text not null default 'auto',
  default_vendedor text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.auth_attempts enable row level security;
alter table public.app_sessions enable row level security;
alter table public.teams_settings enable row level security;

revoke all on table public.auth_attempts from anon, authenticated;
revoke all on table public.app_sessions from anon, authenticated;
revoke all on table public.teams_settings from anon, authenticated;`;

const SUPABASE_DEPLOY_SNIPPET = `npx supabase login
npx supabase link --project-ref TU_PROJECT_REF
npx supabase functions deploy app-auth teams-config teams-webhook fetch-spreadsheet`;

const SELF_CONTAINED_FUNCTIONS: Array<{
  name: string;
  title: string;
  description: string;
  code: string;
}> = [
  {
    name: 'app-auth',
    title: '1. app-auth',
    description: 'Inicio de sesión seguro, límite de 5 intentos y sesiones en Supabase.',
    code: appAuthCode,
  },
  {
    name: 'teams-config',
    title: '2. teams-config',
    description: 'Guarda y lee los webhooks de Bosch y Juan Construye protegidos en Postgres.',
    code: teamsConfigCode,
  },
  {
    name: 'teams-webhook',
    title: '3. teams-webhook',
    description: 'Envía tarjetas de aviso a Microsoft Teams sin bloqueos CORS.',
    code: teamsWebhookCode,
  },
  {
    name: 'fetch-spreadsheet',
    title: '4. fetch-spreadsheet',
    description: 'Descarga planillas desde Google Sheets, OneDrive, SharePoint y Dropbox.',
    code: fetchSpreadsheetCode,
  },
];

export const SupabaseSetupModal: React.FC<SupabaseSetupModalProps> = ({
  isOpen,
  onClose,
  onConnectionChanged,
}) => {
  const existing = getSupabaseConnection();
  const [activeTab, setActiveTab] = useState<'connect' | 'guide'>('connect');
  const [urlInput, setUrlInput] = useState<string>(existing.url);
  const [anonKeyInput, setAnonKeyInput] = useState<string>(existing.anonKey);
  const [showKey, setShowKey] = useState<boolean>(false);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedFn, setExpandedFn] = useState<string | null>(null);

  if (!isOpen) return null;

  const isFromEnv = existing.source === 'env';

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignorar si portapapeles bloqueado
    }
  };

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsTesting(true);

    try {
      const testRes = await testSupabaseEdgeConnection(urlInput, anonKeyInput);

      // Si las tablas/URL son válidas y no es clave service_role, guardar aunque falte desplegar funciones
      if (testRes.ok || testRes.needsDeploy) {
        saveSupabaseConnection(urlInput, anonKeyInput);
        onConnectionChanged?.();
      }

      setFeedback({
        type: testRes.ok ? 'success' : 'error',
        text: testRes.message,
      });

      if (testRes.needsDeploy) {
        setActiveTab('guide');
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Datos de Supabase inválidos.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleDisconnect = () => {
    clearSupabaseConnection();
    setUrlInput('');
    setAnonKeyInput('');
    setFeedback({
      type: 'success',
      text: 'Conexión de Supabase eliminada de este navegador.',
    });
    onConnectionChanged?.();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden flex flex-col max-h-[90vh]">
        {/* Cabecera */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Conexión con Proyecto Supabase
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Conecta tu proyecto Supabase para autenticación, Teams y planillas desde cualquier URL
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-2 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setActiveTab('connect')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'connect'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            1. Conectar Proyecto
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'guide'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            2. Guía SQL y Funciones Edge
          </button>
        </div>

        {/* Contenido */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {activeTab === 'connect' ? (
            <form onSubmit={handleSaveAndTest} className="space-y-4">
              {isFromEnv && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    Supabase está configurado desde las variables de entorno del proyecto. Puedes probar la conexión aquí.
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-700">
                  Project URL de Supabase
                </label>
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  disabled={isFromEnv || isTesting}
                  placeholder="https://tuproyecto.supabase.co"
                  required
                  className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-700">
                  Clave pública (anon / publishable key)
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={anonKeyInput}
                    onChange={(e) => setAnonKeyInput(e.target.value)}
                    disabled={isFromEnv || isTesting}
                    placeholder="eyJhbGciOiJIUzI1NiIs..."
                    required
                    className="w-full pl-3.5 pr-10 py-2 bg-white border border-slate-300 rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Usa únicamente la clave pública <strong>anon</strong> de Supabase (Settings → API). Nunca ingreses la clave <code>service_role</code> en el navegador.
                </p>
              </div>

              {feedback && (
                <div
                  className={`p-3 rounded-xl border flex items-start gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {existing.source === 'browser' && (
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={isTesting}
                  className="ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isTesting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verificando...</span>
                    </>
                  ) : (
                    <span>Probar y Guardar Conexión</span>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900">
                    Paso 1: Crear tablas protegidas en SQL Editor
                  </h3>
                  <button
                    type="button"
                    onClick={() => handleCopy('sql', SUPABASE_SQL_SNIPPET)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                  >
                    {copiedId === 'sql' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar SQL</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-slate-600">
                  Abre tu proyecto en Supabase → <strong>SQL Editor</strong>, pega este script y ejecútalo para crear las tablas de bloqueos, sesiones y configuración de Teams con RLS cerrado al acceso público.
                </p>
                <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl font-mono text-[11px] overflow-x-auto max-h-48">
                  {SUPABASE_SQL_SNIPPET}
                </pre>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Code2 className="w-4 h-4 text-emerald-600" />
                    <span>Paso 2 (Sin terminal): Copiar y pegar en Supabase → Via Editor</span>
                  </h3>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  En tu panel de Supabase ve a <strong>Edge Functions</strong> →{' '}
                  <strong>Deploy a new function</strong> → <strong>Via Editor</strong>. Crea estas{' '}
                  <strong>4 funciones</strong> usando exactamente el nombre indicado y pega su código autocontenido (no necesitas crear carpetas adicionales):
                </p>

                <div className="space-y-2">
                  {SELF_CONTAINED_FUNCTIONS.map((fn) => {
                    const isOpen = expandedFn === fn.name;
                    const isCopied = copiedId === `fn-${fn.name}`;
                    return (
                      <div
                        key={fn.name}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden"
                      >
                        <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 font-mono text-xs">
                              {fn.title}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {fn.description}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedFn((prev) => (prev === fn.name ? null : fn.name))
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 font-medium cursor-pointer"
                            >
                              {isOpen ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" />
                                  <span>Ocultar</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" />
                                  <span>Ver código</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopy(`fn-${fn.name}`, fn.code)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>¡Copiado!</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copiar {fn.name}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <pre className="p-3 bg-slate-900 text-slate-100 font-mono text-[10px] overflow-x-auto max-h-56 border-t border-slate-200">
                            {fn.code}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>

                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  <strong>Importante en Via Editor:</strong> si tu clave pública comienza con{' '}
                  <code>sb_publishable_</code> (en lugar de <code>eyJ...</code>), desactiva la casilla{' '}
                  <strong>Verify JWT</strong> en la configuración de cada función al guardarla/desplegarla.
                </p>

                <details className="rounded-xl border border-slate-200 bg-white p-3">
                  <summary className="font-semibold text-slate-700 cursor-pointer flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-slate-500" />
                    <span>Opción alternativa por terminal (Supabase CLI)</span>
                  </summary>
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-600">
                        Si descargaste el proyecto en tu PC, también puedes desplegarlas con:
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('cli', SUPABASE_DEPLOY_SNIPPET)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                      >
                        {copiedId === 'cli' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copiar</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl font-mono text-[11px] overflow-x-auto">
                      {SUPABASE_DEPLOY_SNIPPET}
                    </pre>
                  </div>
                </details>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
