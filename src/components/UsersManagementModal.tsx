import React, { useEffect, useState } from 'react';
import {
  X,
  Users,
  UserPlus,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Trash2,
  KeyRound,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  createManagedUser,
  deleteManagedUser,
  listManagedUsers,
  ManagedUser,
  toggleManagedUser,
  updateManagedUserPassword,
} from '../utils/authClient';

interface UsersManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUsername?: string;
}

export const UsersManagementModal: React.FC<UsersManagementModalProps> = ({
  isOpen,
  onClose,
  currentUsername,
}) => {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin'>('user');
  const [isCreating, setIsCreating] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchUsers = async () => {
    setIsLoading(true);
    setFeedback(null);
    try {
      const list = await listManagedUsers();
      setUsers(list);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cargar la lista de usuarios.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void fetchUsers();
      setConfirmDeleteId(null);
      setResetUserId(null);
      setResetPasswordInput('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsCreating(true);
    try {
      const created = await createManagedUser(newUsername.trim(), newPassword, newRole);
      setUsers((prev) => [...prev, created]);
      setNewUsername('');
      setNewPassword('');
      setNewRole('user');
      setFeedback({
        type: 'success',
        text: `Usuario "${created.username}" creado. Su lista de contactos y estados será completamente independiente.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo crear el usuario.',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleActive = async (user: ManagedUser) => {
    setBusyUserId(user.id);
    setFeedback(null);
    try {
      const nextActive = !user.active;
      await toggleManagedUser(user.id, nextActive);
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, active: nextActive } : u))
      );
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cambiar el estado.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveResetPassword = async (userId: string) => {
    setBusyUserId(userId);
    setFeedback(null);
    try {
      await updateManagedUserPassword(userId, resetPasswordInput);
      setResetUserId(null);
      setResetPasswordInput('');
      setFeedback({
        type: 'success',
        text: 'Contraseña actualizada correctamente.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDelete = async (user: ManagedUser) => {
    setBusyUserId(user.id);
    setFeedback(null);
    try {
      await deleteManagedUser(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setConfirmDeleteId(null);
      setFeedback({
        type: 'success',
        text: `Usuario "${user.username}" y su espacio de contactos eliminados.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo eliminar el usuario.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Gestión de Usuarios y Espacios Independientes
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Cada usuario tiene sus propios contactos, estados y envíos privados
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

        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Los datos se aíslan por cuenta en el servidor: ningún usuario puede ver ni modificar los contactos subidos por otro usuario.
            </span>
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

          {/* Formulario para crear nuevo usuario */}
          <form
            onSubmit={handleCreate}
            className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3"
          >
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <UserPlus className="w-4 h-4 text-emerald-600" />
              <span>Crear nueva cuenta de usuario</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Usuario (sin espacios)
                </label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  disabled={isCreating}
                  required
                  minLength={3}
                  maxLength={64}
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Ej: ventas_bosch"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Contraseña (mín. 8)
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={isCreating}
                  required
                  minLength={8}
                  maxLength={256}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Permisos
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as 'user' | 'admin')}
                  disabled={isCreating}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="user">Operador (lista propia)</option>
                  <option value="admin">Administrador</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500">
                Distingue mayúsculas y minúsculas.
              </span>
              <button
                type="submit"
                disabled={isCreating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Creando...</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Crear usuario</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Lista de usuarios */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800">Cuentas registradas</h3>
              {currentUsername && (
                <span className="text-[11px] text-slate-500">
                  Sesión actual: <strong className="text-slate-800">{currentUsername}</strong>
                </span>
              )}
            </div>

            {isLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Cargando usuarios...</span>
              </div>
            ) : users.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 text-center text-slate-500">
                Aún no hay usuarios adicionales creados. Crea un usuario arriba para asignarle su propia lista de contactos independiente.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {users.map((u) => {
                  const isBusy = busyUserId === u.id;
                  return (
                    <div key={u.id} className="p-3.5 bg-white space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-slate-900 font-mono">
                            {u.username}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              u.role === 'admin'
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            {u.role === 'admin' ? 'Admin' : 'Operador'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              u.active
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {u.active ? 'Activo' : 'Deshabilitado'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleActive(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer disabled:opacity-50"
                          >
                            {u.active ? (
                              <>
                                <UserX className="w-3.5 h-3.5 text-amber-600" />
                                <span>Deshabilitar</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Activar</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setResetUserId((prev) => (prev === u.id ? null : u.id));
                              setResetPasswordInput('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer disabled:opacity-50"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Clave</span>
                          </button>

                          {confirmDeleteId === u.id ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDelete(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <span>Confirmar</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(u.id)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-medium cursor-pointer disabled:opacity-50"
                              title="Eliminar usuario y su lista"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {resetUserId === u.id && (
                        <div className="pt-2 flex flex-wrap items-center gap-2">
                          <input
                            type="password"
                            value={resetPasswordInput}
                            onChange={(e) => setResetPasswordInput(e.target.value)}
                            minLength={8}
                            placeholder="Nueva contraseña (mín. 8 caracteres)"
                            className="flex-1 min-w-[180px] px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                          />
                          <button
                            type="button"
                            disabled={isBusy || resetPasswordInput.length < 8}
                            onClick={() => handleSaveResetPassword(u.id)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Guardar clave
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
