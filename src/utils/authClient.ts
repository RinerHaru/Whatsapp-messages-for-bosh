export interface LoginResult {
  success: boolean;
  token?: string;
  expiresAt?: number;
  idleTimeoutMs?: number;
  locked?: boolean;
  retryAfterSeconds?: number;
  lockedUntil?: number;
  remainingAttempts?: number;
  error?: string;
}

// Token de sesión almacenado exclusivamente en memoria JS (nunca en localStorage ni sessionStorage)
let inMemoryAuthToken: string | null = null;
let unauthorizedListener: ((reason?: string) => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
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
  if (unauthorizedListener) {
    unauthorizedListener(reason);
  }
}

export async function loginWithCredentials(
  username: string,
  password: string
): Promise<LoginResult> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username, password }),
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return {
      success: false,
      error: `El servidor de autenticación no está disponible (HTTP ${res.status}).`,
    };
  }

  const data: LoginResult = await res.json();
  if (res.ok && data.success && data.token) {
    inMemoryAuthToken = data.token;
  }
  return data;
}

export async function logoutSession(): Promise<void> {
  const token = inMemoryAuthToken;
  inMemoryAuthToken = null;
  if (!token) return;

  try {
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
