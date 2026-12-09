import {
  ColumnMapping,
  Contact,
  TeamsDispatchInfo,
  TemplateConfig,
} from '../types';
import { getAuthHeaders, getAuthToken, notifyUnauthorized } from './authClient';
import { hasSupabaseConnection, invokeSupabaseEdgeFunction } from './supabaseConfig';

export interface UserWorkspaceData {
  contacts: Contact[];
  headers: string[];
  columnMapping: ColumnMapping;
  templateConfig: TemplateConfig;
  teamsStatuses: Record<string, TeamsDispatchInfo>;
  importMode: 'append' | 'replace';
  selectedContactId: string | null;
  isSampleData: boolean;
  rawCsvText: string;
  updatedAt?: string | null;
}

export interface LoadWorkspaceResult {
  found: boolean;
  workspace: UserWorkspaceData | null;
}

export async function loadUserWorkspace(): Promise<LoadWorkspaceResult> {
  if (hasSupabaseConnection()) {
    const res = await invokeSupabaseEdgeFunction<{
      success?: boolean;
      found?: boolean;
      workspace?: UserWorkspaceData | null;
      error?: string;
    }>(
      'workspace-data',
      { action: 'get' },
      { sessionToken: getAuthToken(), timeoutMs: 20000 }
    );

    if (res.status === 401) {
      notifyUnauthorized();
      throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
    }

    if (res.status === 404) {
      throw new Error(
        'La función workspace-data no está desplegada aún en tu proyecto Supabase (HTTP 404).'
      );
    }

    if (!res.ok || !res.data?.success) {
      throw new Error(
        res.data?.error ||
          `No se pudieron cargar tus contactos desde Supabase (HTTP ${res.status}).`
      );
    }

    return {
      found: Boolean(res.data.found),
      workspace: res.data.workspace || null,
    };
  }

  const res = await fetch('/api/workspace', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ action: 'get' }),
  });

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
  }

  if (res.status === 404) {
    return { found: false, workspace: null };
  }

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(
      data?.error || `No se pudieron cargar los contactos guardados (HTTP ${res.status}).`
    );
  }

  return {
    found: Boolean(data.found),
    workspace: data.workspace || null,
  };
}

export async function saveUserWorkspace(
  workspace: UserWorkspaceData
): Promise<{ updatedAt?: string }> {
  if (hasSupabaseConnection()) {
    const res = await invokeSupabaseEdgeFunction<{
      success?: boolean;
      updatedAt?: string;
      error?: string;
    }>(
      'workspace-data',
      { action: 'save', workspace },
      { sessionToken: getAuthToken(), timeoutMs: 25000 }
    );

    if (res.status === 401) {
      notifyUnauthorized();
      throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
    }

    if (res.status === 404) {
      throw new Error(
        'La función workspace-data no está desplegada aún en Supabase (HTTP 404).'
      );
    }

    if (!res.ok || !res.data?.success) {
      throw new Error(
        res.data?.error ||
          `No se pudieron guardar tus contactos en Supabase (HTTP ${res.status}).`
      );
    }

    return { updatedAt: res.data.updatedAt };
  }

  const res = await fetch('/api/workspace', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ action: 'save', workspace }),
  });

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
  }

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(
      data?.error || `No se pudieron guardar los contactos (HTTP ${res.status}).`
    );
  }

  return { updatedAt: data.updatedAt };
}
