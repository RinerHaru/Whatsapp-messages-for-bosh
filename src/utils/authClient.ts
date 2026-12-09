import {
  hasSupabaseConnection,
  invokeSupabaseEdgeFunction,
} from './supabaseConfig';

export interface AuthenticatedUser {
  id: string;
  username?: string;
  role: 'admin' | 'user';
}

export interface ManagedUser {
  id: string;
  username: string;
  role: 'admin' | 'user';
  active: boolean;
  created_at?: string;
}

export interface LoginResult {
  success: boolean;
  token?: string;
  expiresAt?: number;
  idleTimeoutMs?: number;
  user?: AuthenticatedUser;
  locked?: boolean;
  retryAfterSeconds?: number;
  lockedUntil?: number;
  remainingAttempts?: number;
  error?: string;
}

// Token y usuario actual almacenados exclusivamente en memoria JS (nunca en localStorage ni sessionStorage)
let inMemoryAuthToken: string | null = null;
let inMemoryCurrentUser: AuthenticatedUser | null = null;
let unauthorizedListener: ((reason?: string) => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function getCurrentUser(): AuthenticatedUser | null {
  return inMemoryCurrentUser;
}

export function getAuthHeaders(): Record<string, string> {
  if (!inMemoryAuthToken) return {};
  return {
    Authorization: `Bearer ${inMemoryAuthToken}`,
  };
}

export function registerUnauthorizedHandler(
  handler: ((reason?: string) => void) | null
): void {
  unauthorizedListener = handler;
}

export function notifyUnauthorized(
  reason = 'Tu sesión expiró por seguridad. Inicia sesión nuevamente.'
): void {
  inMemoryAuthToken = null;
  inMemoryCurrentUser = null;
  if (unauthorizedListener) {
    unauthorizedListener(reason);
  }
}

export async function loginWithCredentials(
  username: string,
  password: string
): Promise<LoginResult> {
  if (hasSupabaseConnection()) {
    try {
      const res = await invokeSupabaseEdgeFunction<LoginResult>('app-auth', {
        action: 'login',
        username,
        password,
      });

      if (res.status === 404) {
        return {
          success: false,
          error:
            'La función app-auth no está desplegada aún en tu proyecto Supabase (HTTP 404). Abre "Conectar proyecto Supabase" → "Guía SQL y Funciones Edge" para desplegarla.',
        };
      }

      if (res.status === 401 && !res.data) {
        return {
          success: false,
          error:
            'Supabase rechazó la clave pública (anon). Verifica la URL y la clave en "Conectar proyecto Supabase".',
        };
      }

      const data = res.data;
      if (!data) {
        return {
          success: false,
          error: `Respuesta inesperada de Supabase (HTTP ${res.status}).`,
        };
      }

      if (res.ok && data.success && data.token) {
        inMemoryAuthToken = data.token;
        inMemoryCurrentUser = data.user || { id: 'primary_admin', role: 'admin', username };
      }
      return data;
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo conectar con el servidor de Supabase.',
      };
    }
  }

  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username, password }),
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      const isSharedStaticPreview =
        typeof window !== 'undefined' && window.location.hostname.startsWith('ais-pre-');
      return {
        success: false,
        error: isSharedStaticPreview
          ? 'La URL compartida (ais-pre) no tiene el servidor local activo (/api/auth/login, HTTP 404). Conecta tu proyecto Supabase abajo para iniciar sesión desde cualquier dirección.'
          : 'El servidor interno de autenticación (/api/auth/login) no está activo en esta dirección (HTTP 404). Conecta tu proyecto Supabase abajo o recarga la vista de desarrollo.',
      };
    }
    return {
      success: false,
      error: `El servidor de autenticación no está disponible (HTTP ${res.status}).`,
    };
  }

  const data: LoginResult = await res.json();
  if (res.ok && data.success && data.token) {
    inMemoryAuthToken = data.token;
    inMemoryCurrentUser = data.user || { id: 'primary_admin', role: 'admin', username };
  }
  return data;
}

export async function logoutSession(): Promise<void> {
  const token = inMemoryAuthToken;
  inMemoryAuthToken = null;
  inMemoryCurrentUser = null;
  if (!token) return;

  try {
    if (hasSupabaseConnection()) {
      await invokeSupabaseEdgeFunction(
        'app-auth',
        { action: 'logout' },
        { sessionToken: token, timeoutMs: 5000 }
      );
      return;
    }

    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Ignorar error de red al cerrar sesión localmente
  }
}

async function callUserManagementAction<T>(
  payload: Record<string, unknown>
): Promise<T> {
  if (hasSupabaseConnection()) {
    const res = await invokeSupabaseEdgeFunction<{ success?: boolean; error?: string } & T>(
      'app-auth',
      payload,
      { sessionToken: getAuthToken(), timeoutMs: 15000 }
    );

    if (res.status === 401) {
      notifyUnauthorized();
      throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
    }
    if (!res.ok || !res.data?.success) {
      throw new Error(
        res.data?.error || `No se pudo completar la acción (HTTP ${res.status}).`
      );
    }
    return res.data;
  }

  const res = await fetch('/api/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Tu sesión expiró por seguridad. Inicia sesión nuevamente.');
  }

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || `Error del servidor (HTTP ${res.status}).`);
  }
  return data as T;
}

export async function listManagedUsers(): Promise<ManagedUser[]> {
  const res = await callUserManagementAction<{ users: ManagedUser[] }>({
    action: 'list_users',
  });
  return res.users || [];
}

export async function createManagedUser(
  username: string,
  password: string,
  role: 'admin' | 'user' = 'user'
): Promise<ManagedUser> {
  const res = await callUserManagementAction<{ user: ManagedUser }>({
    action: 'create_user',
    username,
    password,
    role,
  });
  return res.user;
}

export async function toggleManagedUser(userId: string, active: boolean): Promise<void> {
  await callUserManagementAction({
    action: 'toggle_user',
    userId,
    active,
  });
}

export async function updateManagedUserPassword(
  userId: string,
  password: string
): Promise<void> {
  await callUserManagementAction({
    action: 'update_password',
    userId,
    password,
  });
}

export async function deleteManagedUser(userId: string): Promise<void> {
  await callUserManagementAction({
    action: 'delete_user',
    userId,
  });
}
