-- Esquema de seguridad, usuarios, sesiones y espacios de trabajo por usuario (PostgreSQL)
-- Ejecutar en Supabase Dashboard > SQL Editor (idempotente: seguro si ya lo ejecutaste antes)

create table if not exists public.auth_attempts (
  key text primary key,
  failures integer not null default 0,
  lockout_strikes integer not null default 0,
  locked_until timestamptz null,
  last_failure_at timestamptz not null default now(),
  window_start timestamptz not null default now()
);

create table if not exists public.app_users (
  id text primary key,
  username text unique not null,
  password_hash text not null,
  role text not null default 'user',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.app_sessions (
  id text primary key,
  user_id text not null default 'primary_admin',
  user_role text not null default 'admin',
  ua_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_activity_at timestamptz not null default now()
);

alter table public.app_sessions
  add column if not exists user_id text not null default 'primary_admin';

alter table public.app_sessions
  add column if not exists user_role text not null default 'admin';

create index if not exists idx_app_sessions_expires_at
  on public.app_sessions (expires_at);

create index if not exists idx_app_sessions_user_id
  on public.app_sessions (user_id);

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

create table if not exists public.user_workspaces (
  user_id text primary key,
  contacts jsonb not null default '[]'::jsonb,
  headers jsonb not null default '[]'::jsonb,
  column_mapping jsonb not null default '{}'::jsonb,
  template_config jsonb not null default '{}'::jsonb,
  teams_statuses jsonb not null default '{}'::jsonb,
  import_mode text not null default 'append',
  selected_contact_id text null,
  is_sample_data boolean not null default false,
  raw_csv_text text not null default '',
  updated_at timestamptz not null default now()
);

-- Activar Row Level Security (RLS) sin políticas para anon/authenticated
-- Solo las Edge Functions con SUPABASE_SERVICE_ROLE_KEY pueden leer o escribir.
alter table public.auth_attempts enable row level security;
alter table public.app_users enable row level security;
alter table public.app_sessions enable row level security;
alter table public.teams_settings enable row level security;
alter table public.user_workspaces enable row level security;

revoke all on table public.auth_attempts from anon, authenticated;
revoke all on table public.app_users from anon, authenticated;
revoke all on table public.app_sessions from anon, authenticated;
revoke all on table public.teams_settings from anon, authenticated;
revoke all on table public.user_workspaces from anon, authenticated;
