import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { AuthenticatedUser, loginWithCredentials, LoginResult } from '../utils/authClient';

interface LoginScreenProps {
  onLoginSuccess: (sessionMeta: {
    expiresAt?: number;
    idleTimeoutMs?: number;
    user?: AuthenticatedUser;
  }) => void | Promise<void>;
  noticeMessage?: string | null;
}

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginSuccess,
  noticeMessage,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  useEffect(() => {
    if (!lockedUntil) {
      setSecondsLeft(0);
      return;
    }

    const updateTimer = () => {
      const diff = Math.ceil((lockedUntil - Date.now()) / 1000);
      if (diff <= 0) {
        setLockedUntil(null);
        setSecondsLeft(0);
        setErrorMessage(null);
        setRemainingAttempts(null);
      } else {
        setSecondsLeft(diff);
      }
    };

    updateTimer();
    const intervalId = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(intervalId);
  }, [lockedUntil]);

  const isLocked = lockedUntil !== null && secondsLeft > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isLocked) return;

    setErrorMessage(null);

    const cleanUsername = username.trim();
    if (!cleanUsername || !password) {
      setErrorMessage('Ingresa usuario y contraseña.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result: LoginResult = await loginWithCredentials(cleanUsername, password);

      if (result.success && result.token) {
        setUsername('');
        setPassword('');
        setRemainingAttempts(null);
        setLockedUntil(null);
        await onLoginSuccess({
          expiresAt: result.expiresAt,
          idleTimeoutMs: result.idleTimeoutMs,
          user: result.user,
        });
        return;
      }

      setPassword('');

      if (result.locked) {
        const until =
          result.lockedUntil ||
          Date.now() + (result.retryAfterSeconds ? result.retryAfterSeconds * 1000 : 15 * 60 * 1000);
        setLockedUntil(until);
        setRemainingAttempts(0);
        setErrorMessage(
          result.error || 'Acceso bloqueado temporalmente por seguridad.'
        );
      } else {
        setRemainingAttempts(
          typeof result.remainingAttempts === 'number' ? result.remainingAttempts : null
        );
        setErrorMessage(result.error || 'Usuario o contraseña incorrectos.');
      }
    } catch {
      setPassword('');
      setErrorMessage('No se pudo conectar con el servidor de autenticación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-[400px] bg-white border border-neutral-200 rounded-lg overflow-hidden">
        <div className="grid grid-cols-2 h-1">
          <div className="bg-[#E20015]" />
          <div className="bg-[#0057D9]" />
        </div>

        <div className="px-7 pt-7 pb-6 border-b border-neutral-200 flex items-center justify-between gap-4">
          <img
            src="/assets/aistudio/1642186059057_f9ad7533.jpeg"
            alt="Bosch & Cia"
            referrerPolicy="no-referrer"
            className="h-8 w-auto object-contain"
          />
          <span className="h-6 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
          <img
            src="/assets/aistudio/images_a385c2dc.png"
            alt="Juan Construye"
            referrerPolicy="no-referrer"
            className="h-9 w-auto rounded object-contain"
          />
        </div>

        <div className="p-7 space-y-5">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-neutral-900">
              Iniciar sesión
            </h1>
          </div>

          {noticeMessage && !errorMessage && !isLocked && (
            <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              {noticeMessage}
            </div>
          )}

          {isLocked ? (
            <div className="px-3.5 py-3 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-900 space-y-1.5">
              <div className="font-semibold">Acceso bloqueado temporalmente</div>
              <div className="font-mono text-sm font-semibold tabular-nums">
                Reintentar en {formatCountdown(secondsLeft)}
              </div>
            </div>
          ) : (
            errorMessage && (
              <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800 space-y-0.5">
                <div>{errorMessage}</div>
                {remainingAttempts !== null && remainingAttempts > 0 && (
                  <div className="font-mono text-[11px] font-medium tabular-nums text-rose-900">
                    Intentos restantes: {remainingAttempts}
                  </div>
                )}
              </div>
            )
          )}

          <form onSubmit={handleSubmit} className="space-y-4" autoComplete="on">
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-medium text-neutral-700"
              >
                Usuario
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isSubmitting || isLocked}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-md text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] disabled:bg-neutral-100 disabled:text-neutral-400"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-neutral-700"
              >
                Contraseña
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting || isLocked}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  className="w-full pl-3 pr-10 py-2 text-sm bg-white border border-neutral-300 rounded-md text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] disabled:bg-neutral-100 disabled:text-neutral-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  disabled={isSubmitting || isLocked}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              {password !== password.trim() && (
                <p className="text-[11px] text-amber-700 font-medium">
                  La contraseña contiene espacios al inicio o al final.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting || isLocked}
              className="w-full py-2.5 px-4 bg-[#111827] hover:bg-neutral-800 text-white text-sm font-medium rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verificando...</span>
                </>
              ) : (
                <span>Ingresar</span>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
