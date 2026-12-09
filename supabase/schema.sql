-- Esquema de seguridad y configuración para Supabase (PostgreSQL)
-- Ejecutar una vez en Supabase Dashboard > SQL Editor

create table if not exists public.auth_attempts (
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

-- Activar Row Level Security (RLS) sin políticas para anon/authenticated
-- Solo las Edge Functions con SUPABASE_SERVICE_ROLE_KEY pueden leer o escribir.
alter table public.auth_attempts enable row level security;
alter table public.app_sessions enable row level security;
alter table public.teams_settings enable row level security;

revoke all on table public.auth_attempts from anon, authenticated;
revoke all on table public.app_sessions from anon, authenticated;
revoke all on table public.teams_settings from anon, authenticated;
