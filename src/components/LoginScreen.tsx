import React, { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, AlertCircle, ShieldAlert, Loader2, Clock, Database } from 'lucide-react';
import { AuthenticatedUser, loginWithCredentials, LoginResult } from '../utils/authClient';
import { SupabaseSetupModal } from './SupabaseSetupModal';
import { getSupabaseConnection, hasSupabaseConnection } from '../utils/supabaseConfig';

interface LoginScreenProps {
  onLoginSuccess: (sessionMeta: {
    expiresAt?: number;
    idleTimeoutMs?: number;
    user?: AuthenticatedUser;
  }) => void | Promise<void>;
  noticeMessage?: string | null;
}

function getSupabaseHostLabel(): string {
  const cfg = getSupabaseConnection();
  if (!cfg.url) return '';
  try {
    return new URL(cfg.url).hostname;
  } catch {
    return cfg.url;
  }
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
  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState(false);
  const [supabaseHost, setSupabaseHost] = useState<string>(() => getSupabaseHostLabel());
  const [supabaseConnected, setSupabaseConnected] = useState<boolean>(() => hasSupabaseConnection());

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
      setErrorMessage('Ingresa tu usuario y contraseña para continuar.');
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

      // Limpiar contraseña ante fallo
      setPassword('');

      if (result.locked) {
        const until =
          result.lockedUntil ||
          Date.now() + (result.retryAfterSeconds ? result.retryAfterSeconds * 1000 : 15 * 60 * 1000);
        setLockedUntil(until);
        setRemainingAttempts(0);
        setErrorMessage(
          result.error ||
            'Se alcanzó el límite de intentos fallidos. Acceso bloqueado temporalmente.'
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
    <div className="min-h-screen bg-slate-50 text-slate-800 flex items-center justify-center px-4 py-10 font-sans antialiased">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-7 sm:p-8 space-y-6">
        <div className="space-y-2 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Acceso Protegido
          </h1>
          <p className="text-sm text-slate-500">
            Inicia sesión para acceder a la gestión de clientes y envíos.
          </p>
        </div>

        {noticeMessage && !errorMessage && !isLocked && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-start gap-2">
            <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{noticeMessage}</span>
          </div>
        )}

        {isLocked ? (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-2">
            <div className="flex items-start gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>Acceso bloqueado temporalmente por límite de intentos</span>
            </div>
            <p className="text-rose-700 leading-relaxed">
              Por seguridad, se deshabilitó temporalmente el inicio de sesión tras superar el máximo de intentos fallidos.
            </p>
            <div className="pt-1 font-mono text-sm font-bold text-rose-900 tabular-nums">
              Disponible nuevamente en: {formatCountdown(secondsLeft)}
            </div>
          </div>
        ) : (
          errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
              <div className="space-y-1">
                <div>{errorMessage}</div>
                {remainingAttempts !== null && remainingAttempts > 0 && (
                  <div className="font-semibold text-rose-800">
                    Intentos restantes antes del bloqueo: {remainingAttempts}
                  </div>
                )}
              </div>
            </div>
          )
        )}

        <form onSubmit={handleSubmit} className="space-y-4" autoComplete="on">
          <div className="space-y-1.5">
            <label
              htmlFor="login-username"
              className="block text-xs font-semibold text-slate-700"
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
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-400"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-700"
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
                className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={isSubmitting || isLocked}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 transition-colors"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              Distingue mayúsculas, minúsculas y símbolos.
            </p>
            {password !== password.trim() && (
              <p className="text-[11px] text-amber-700 font-medium">
                Aviso: la contraseña tiene espacios al inicio o al final.
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting || isLocked}
            className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Verificando...</span>
              </>
            ) : (
              <span>Iniciar sesión</span>
            )}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-center">
          <button
            type="button"
            onClick={() => setIsSupabaseModalOpen(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              supabaseConnected
                ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              {supabaseConnected
                ? `Supabase conectado (${supabaseHost}) · Configurar`
                : 'Conectar proyecto Supabase'}
            </span>
          </button>
        </div>
      </div>

      <SupabaseSetupModal
        isOpen={isSupabaseModalOpen}
        onClose={() => setIsSupabaseModalOpen(false)}
        onConnectionChanged={() => {
          setSupabaseConnected(hasSupabaseConnection());
          setSupabaseHost(getSupabaseHostLabel());
          setErrorMessage(null);
        }}
      />
    </div>
  );
};
