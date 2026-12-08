import React, { useState } from 'react';
import { 
  Search, 
  Send, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  Copy, 
  ExternalLink, 
  RotateCcw, 
  Trash2, 
  Filter, 
  Check, 
  ArrowRightCircle,
  MessageCircle,
  Globe,
  Building2,
  Building,
  UserPlus,
  CheckSquare,
  Square,
  Pencil,
  X,
  BellRing,
  Loader2
} from 'lucide-react';
import { Contact, TemplateConfig, TeamsWebhookConfig, TeamsDispatchInfo } from '../types';
import { formatMessage } from '../utils/messageFormatter';
import { buildWhatsAppLink, sanitizeAndFormatPhone, SUPPORTED_COUNTRIES } from '../utils/phoneFormatter';
import { hasAnyTeamsWebhookConfigured } from '../utils/teamsWebhookClient';
import { AddContactModal } from './AddContactModal';

interface ContactsTableProps {
  contacts: Contact[];
  templateConfig: TemplateConfig;
  onCountryCodeChange?: (newCode: string) => void;
  onUpdateStatus: (contactId: string, newStatus: 'Pendiente' | 'Enviado') => void;
  onBulkUpdateStatus?: (contactIds: string[], newStatus: 'Pendiente' | 'Enviado') => void;
  onDeleteContact: (contactId: string) => void;
  onBulkDeleteContacts?: (contactIds: string[]) => void;
  onSelectContactForPreview: (contact: Contact) => void;
  selectedContactId?: string;
  onClearContacts?: () => void;
  onAddContact?: (contact: Contact) => void;
  onUpdatePhone?: (contactId: string, newPhone: string) => void;
  teamsConfig?: TeamsWebhookConfig;
  teamsStatuses?: Record<string, TeamsDispatchInfo>;
  onNotifyTeams?: (contact: Contact) => void;
}

export const ContactsTable: React.FC<ContactsTableProps> = ({
  contacts,
  templateConfig,
  onCountryCodeChange,
  onUpdateStatus,
  onBulkUpdateStatus,
  onDeleteContact,
  onBulkDeleteContacts,
  onSelectContactForPreview,
  selectedContactId,
  onClearContacts,
  onAddContact,
  onUpdatePhone,
  teamsConfig,
  teamsStatuses,
  onNotifyTeams,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Pendiente' | 'Enviado' | 'invalid' | 'Juan Construye' | 'Bosch & Cia'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Edición rápida de teléfono en línea
  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [editingPhoneValue, setEditingPhoneValue] = useState<string>('');

  const startEditingPhone = (contact: Contact, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingPhoneId(contact.id);
    setEditingPhoneValue(contact.telefono || '');
  };

  const cancelEditingPhone = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingPhoneId(null);
    setEditingPhoneValue('');
  };

  const handleSavePhone = (contactId: string, e?: React.MouseEvent | React.FormEvent) => {
    e?.stopPropagation();
    if (onUpdatePhone) {
      onUpdatePhone(contactId, editingPhoneValue);
    }
    setEditingPhoneId(null);
    setEditingPhoneValue('');
  };

  // Filtrado
  const filteredContacts = contacts.filter((c) => {
    // Filtro por término
    const lowerSearch = searchTerm.toLowerCase();
    const matchesSearch =
      c.nombre.toLowerCase().includes(lowerSearch) ||
      c.pedido.toLowerCase().includes(lowerSearch) ||
      (c.empresa && c.empresa.toLowerCase().includes(lowerSearch)) ||
      (c.empresaPrefix && c.empresaPrefix.includes(searchTerm)) ||
      c.telefono.includes(searchTerm) ||
      c.telefonoFormateado.includes(searchTerm);

    if (!matchesSearch) return false;

    // Filtro por pestaña o empresa
    if (statusFilter === 'all') return true;
    if (statusFilter === 'invalid') return !c.telefonoValido;
    if (statusFilter === 'Juan Construye') return c.empresa === 'Juan Construye';
    if (statusFilter === 'Bosch & Cia') return c.empresa === 'Bosch & Cia';
    return c.estado === statusFilter;
  });

  const handleSendWhatsApp = (contact: Contact) => {
    if (!contact.telefonoValido) {
      alert(`El teléfono "${contact.telefono}" no es válido: ${contact.telefonoError || 'Error de formato'}`);
      return;
    }

    const messageText = formatMessage(templateConfig.template, contact, templateConfig);
    const waUrl = buildWhatsAppLink(contact.telefonoFormateado, messageText);

    // Abrir en nueva pestaña con seguridad
    window.open(waUrl, '_blank', 'noopener,noreferrer');

    // Marcar automáticamente como enviado
    onUpdateStatus(contact.id, 'Enviado');

    // Enviar notificación al webhook de Microsoft Teams únicamente al presionar Enviar por WhatsApp
    if (onNotifyTeams && teamsConfig?.enabled && hasAnyTeamsWebhookConfigured(teamsConfig)) {
      onNotifyTeams(contact);
    }
  };

  const handleCopyMessage = (contact: Contact) => {
    const messageText = formatMessage(templateConfig.template, contact, templateConfig);
    navigator.clipboard.writeText(messageText);
    setCopiedId(contact.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Enviar siguiente pendiente de forma ágil
  const nextPending = contacts.find((c) => c.estado === 'Pendiente' && c.telefonoValido);
  const handleSendNext = () => {
    if (nextPending) {
      handleSendWhatsApp(nextPending);
    }
  };

  // Manejo de Selección Múltiple
  const toggleSelectAll = () => {
    if (selectedIds.size === filteredContacts.length && filteredContacts.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredContacts.map((c) => c.id)));
    }
  };

  const toggleSelectOne = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleBulkSetStatus = (newStatus: 'Pendiente' | 'Enviado') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (onBulkUpdateStatus) {
      onBulkUpdateStatus(ids, newStatus);
    } else {
      ids.forEach((id) => onUpdateStatus(id, newStatus));
    }
    setSelectedIds(new Set());
  };

  const handleBulkDelete = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (window.confirm(`¿Seguro que deseas eliminar los ${ids.length} contactos seleccionados?`)) {
      if (onBulkDeleteContacts) {
        onBulkDeleteContacts(ids);
      } else {
        ids.forEach((id) => onDeleteContact(id));
      }
      setSelectedIds(new Set());
    }
  };

  return (
    <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
      {/* Barra de Herramientas de la Tabla */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <span className="w-6 h-6 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center text-xs font-bold">
              3
            </span>
            Listado de Contactos y Envío
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Mostrando {filteredContacts.length} de {contacts.length} contactos
          </p>
        </div>

        {/* Búsqueda, Agregar Manual y Botones de Acción */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por cliente, pedido o teléfono..."
              className="text-xs pl-9 pr-3 py-2 border border-slate-300 rounded-lg w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
            />
          </div>

          {/* Botón Agregar Contacto Manual */}
          <button
            onClick={() => setIsAddModalOpen(true)}
            type="button"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors"
            title="Añadir manualmente un nuevo contacto con nombre, empresa, remito y teléfono"
          >
            <UserPlus className="w-4 h-4" />
            <span>Agregar Contacto</span>
          </button>

          {nextPending && (
            <button
              onClick={handleSendNext}
              type="button"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-white bg-slate-900 hover:bg-slate-800 shadow-xs transition-colors"
              title="Abre WhatsApp para el próximo cliente pendiente"
            >
              <ArrowRightCircle className="w-4 h-4 text-emerald-400" />
              Enviar Siguiente ({nextPending.nombre.split(' ')[0]})
            </button>
          )}

          {onClearContacts && contacts.length > 0 && (
            <button
              onClick={onClearContacts}
              type="button"
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-slate-300/80 rounded-lg transition-colors"
              title="Vaciar todos los contactos de la lista"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Vaciar</span>
            </button>
          )}
        </div>
      </div>

      {/* Filtros de Pestaña y Selector de Prefijo */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
              statusFilter === 'all'
                ? 'bg-slate-900 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Todos ({contacts.length})
          </button>
          <button
            onClick={() => setStatusFilter('Juan Construye')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
              statusFilter === 'Juan Construye'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200'
            }`}
            title="Filtrar clientes con remitos de Juan Construye (prefijos 181, 417, 135, 136, 170, 151)"
          >
            <Building2 className="w-3.5 h-3.5" />
            Juan Construye ({contacts.filter((c) => c.empresa === 'Juan Construye').length})
          </button>
          <button
            onClick={() => setStatusFilter('Bosch & Cia')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
              statusFilter === 'Bosch & Cia'
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-blue-50 text-blue-900 hover:bg-blue-100 border border-blue-200'
            }`}
            title="Filtrar clientes con remitos de Bosch & Cia (prefijos 950, 960, 301, 304, 302, 171, 75)"
          >
            <Building className="w-3.5 h-3.5" />
            Bosch & Cia ({contacts.filter((c) => c.empresa === 'Bosch & Cia').length})
          </button>
          <button
            onClick={() => setStatusFilter('Pendiente')}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
              statusFilter === 'Pendiente'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Pendientes ({contacts.filter((c) => c.estado === 'Pendiente').length})
          </button>
          <button
            onClick={() => setStatusFilter('Enviado')}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
              statusFilter === 'Enviado'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            }`}
          >
            Enviados ({contacts.filter((c) => c.estado === 'Enviado').length})
          </button>
          <button
            onClick={() => setStatusFilter('invalid')}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
              statusFilter === 'invalid'
                ? 'bg-rose-600 text-white shadow-2xs'
                : 'bg-rose-50 text-rose-800 hover:bg-rose-100'
            }`}
          >
            Inválidos ({contacts.filter((c) => !c.telefonoValido).length})
          </button>
        </div>

        {/* Configuración de Código de País para Números Locales */}
        {onCountryCodeChange && (
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200/80 px-2.5 py-1 rounded-lg text-xs self-start md:self-auto">
            <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-slate-600 font-medium whitespace-nowrap">Código de Área / País:</span>
            <select
              value={templateConfig.defaultCountryCode}
              onChange={(e) => onCountryCodeChange(e.target.value)}
              className="bg-white border border-slate-200 rounded px-2 py-0.5 text-xs text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
            >
              <option value="auto">🌐 Automático (Detectar de cada número)</option>
              <option value="none">🚫 Sin prefijo (Conservar original)</option>
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.dialCode + c.code} value={c.dialCode}>
                  {c.flag} {c.name} (+{c.dialCode})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Barra de Acciones Masivas cuando hay contactos seleccionados */}
      {selectedIds.size > 0 && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs animate-in fade-in duration-150 shadow-2xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-emerald-950">
              {selectedIds.size} {selectedIds.size === 1 ? 'contacto seleccionado' : 'contactos seleccionados'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleBulkSetStatus('Enviado')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold shadow-2xs transition-colors cursor-pointer"
              title="Cambiar estado a Enviado sin abrir WhatsApp"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Marcar como Enviados ({selectedIds.size})</span>
            </button>
            <button
              type="button"
              onClick={() => handleBulkSetStatus('Pendiente')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-semibold shadow-2xs transition-colors cursor-pointer"
              title="Cambiar estado a Pendiente"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Marcar como Pendientes ({selectedIds.size})</span>
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-lg font-medium transition-colors cursor-pointer"
              title="Eliminar seleccionados"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Eliminar</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1.5 text-slate-500 hover:text-slate-800 text-xs font-medium cursor-pointer"
            >
              Deseleccionar
            </button>
          </div>
        </div>
      )}

      {/* Contenedor de la Tabla */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-xs text-slate-700">
          <thead className="bg-slate-50 text-[11px] text-slate-500 uppercase font-semibold border-b border-slate-200">
            <tr>
              <th className="px-3 py-3 w-10 text-center">
                <input
                  type="checkbox"
                  checked={selectedIds.size === filteredContacts.length && filteredContacts.length > 0}
                  onChange={toggleSelectAll}
                  className="rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer w-4 h-4"
                  title="Seleccionar o deseleccionar todos los mostrados"
                />
              </th>
              <th className="px-4 py-3">Cliente / Nombre</th>
              <th className="px-4 py-3">
                <span>Teléfono / WhatsApp</span>
                <span className="block text-[9px] font-normal text-slate-400 capitalize">Pasa el cursor para editar</span>
              </th>
              <th className="px-4 py-3">Empresa / Remito / Detalle</th>
              <th className="px-4 py-3 text-center">
                <span>Estado</span>
                <span className="block text-[9px] font-normal text-slate-400 capitalize">Clic para alternar</span>
              </th>
              <th className="px-4 py-3 text-right">Acción WhatsApp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredContacts.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                  {contacts.length === 0 ? (
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-slate-600">
                        No hay clientes cargados en la lista
                      </p>
                      <p className="text-xs text-slate-400">
                        Sube un archivo Excel (.xlsx) / CSV en el Paso 1 o presiona "Agregar Contacto" arriba.
                      </p>
                    </div>
                  ) : (
                    'No hay clientes que coincidan con la búsqueda o filtro actual.'
                  )}
                </td>
              </tr>
            ) : (
              filteredContacts.map((contact) => {
                const isSelected = contact.id === selectedContactId;
                const isChecked = selectedIds.has(contact.id);
                return (
                  <tr
                    key={contact.id}
                    onClick={() => onSelectContactForPreview(contact)}
                    className={`transition-colors cursor-pointer ${
                      contact.estado === 'Enviado'
                        ? 'bg-emerald-50/25 hover:bg-emerald-50/50'
                        : isSelected
                        ? 'bg-slate-100/70'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
                    {/* Checkbox de selección */}
                    <td className="px-3 py-3 text-center" onClick={(e) => toggleSelectOne(contact.id, e)}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}}
                        className="rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer w-4 h-4"
                      />
                    </td>
                    {/* Nombre */}
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                            contact.estado === 'Enviado'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {contact.nombre ? contact.nombre.charAt(0).toUpperCase() : '?'}
                        </div>
                        <div>
                          <span>{contact.nombre || 'Sin nombre'}</span>
                          {contact.enviadoAt && (
                            <span className="block text-[10px] text-emerald-600 font-normal">
                              {contact.enviadoAt}
                            </span>
                          )}
                          {(() => {
                            const teamsInfo = teamsStatuses?.[contact.id];
                            if (!teamsInfo || teamsInfo.status === 'idle') return null;
                            if (teamsInfo.status === 'sending') {
                              return (
                                <span className="inline-flex items-center gap-1 text-[10px] text-indigo-600 font-medium mt-0.5">
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  <span>Enviando a Teams…</span>
                                </span>
                              );
                            }
                            if (teamsInfo.status === 'sent') {
                              const channelTag =
                                teamsInfo.targetChannel === 'Bosch & Cia'
                                  ? 'Bosch'
                                  : teamsInfo.targetChannel === 'Juan Construye'
                                  ? 'Juan'
                                  : teamsInfo.targetChannel;
                              return (
                                <span
                                  className={`inline-flex items-center gap-1 text-[10px] font-medium mt-0.5 tabular-nums ${
                                    teamsInfo.targetChannel === 'Bosch & Cia'
                                      ? 'text-blue-700'
                                      : teamsInfo.targetChannel === 'Juan Construye'
                                      ? 'text-amber-700'
                                      : 'text-indigo-700'
                                  }`}
                                >
                                  <BellRing className="w-2.5 h-2.5" />
                                  <span>
                                    Teams{channelTag ? ` (${channelTag})` : ''} ✓ {teamsInfo.sentAt}
                                  </span>
                                </span>
                              );
                            }
                            return (
                              <span
                                className="inline-flex items-center gap-1.5 text-[10px] text-rose-600 font-medium mt-0.5"
                                title={teamsInfo.error}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <AlertCircle className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate max-w-[140px]">Error Teams</span>
                                {onNotifyTeams && (
                                  <button
                                    type="button"
                                    onClick={() => onNotifyTeams(contact)}
                                    className="underline hover:text-rose-800 font-semibold cursor-pointer"
                                  >
                                    Reintentar
                                  </button>
                                )}
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    </td>

                    {/* Teléfono con modificación interactiva al pasar el mouse (hover) */}
                    <td className="px-4 py-3">
                      {editingPhoneId === contact.id ? (
                        <div onClick={(e) => e.stopPropagation()}>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleSavePhone(contact.id, e);
                            }}
                            className="flex flex-col gap-1.5 p-1.5 bg-white border-2 border-emerald-500 rounded-xl shadow-lg min-w-[210px] z-20 relative"
                          >
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                autoFocus
                                value={editingPhoneValue}
                                onChange={(e) => setEditingPhoneValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    cancelEditingPhone(e as any);
                                  }
                                }}
                                placeholder="Ej: 099 123 456"
                                className="w-full text-xs font-mono px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 text-slate-900"
                              />
                              <button
                                type="submit"
                                className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors shrink-0 shadow-2xs cursor-pointer"
                                title="Guardar teléfono (Enter)"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={cancelEditingPhone}
                                className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition-colors shrink-0 cursor-pointer"
                                title="Cancelar edición (Esc)"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* Previsualización en tiempo real */}
                            {(() => {
                              const cleanVal = editingPhoneValue.trim();
                              if (!cleanVal) {
                                return (
                                  <div className="text-[10px] text-slate-400 px-1">
                                    Escribe el nuevo número
                                  </div>
                                );
                              }
                              const preview = sanitizeAndFormatPhone(cleanVal, templateConfig.defaultCountryCode);
                              return (
                                <div className="flex items-center justify-between text-[10px] px-1 gap-1">
                                  {preview.isValid ? (
                                    <span className="text-emerald-700 font-medium flex items-center gap-1 truncate">
                                      <span>{preview.country?.flag || '✓'}</span>
                                      <span>+{preview.formatted}</span>
                                    </span>
                                  ) : (
                                    <span className="text-rose-600 font-medium flex items-center gap-1 truncate max-w-[140px]" title={preview.error}>
                                      <AlertCircle className="w-3 h-3 shrink-0" />
                                      <span className="truncate">{preview.error || 'Inválido'}</span>
                                    </span>
                                  )}
                                  <span className="text-slate-400 text-[9px] shrink-0">Enter: guardar</span>
                                </div>
                              );
                            })()}
                          </form>
                        </div>
                      ) : (
                        <div
                          className="group/phone relative inline-flex items-center gap-2 cursor-pointer py-1 px-1.5 -ml-1.5 rounded-lg transition-all hover:bg-slate-100/90"
                          onClick={(e) => startEditingPhone(contact, e)}
                          title="Pasa el mouse o haz clic para modificar este número"
                        >
                          {contact.telefonoValido ? (
                            <div className="space-y-0.5">
                              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] bg-slate-100 group-hover/phone:bg-white group-hover/phone:shadow-2xs text-slate-800 px-2 py-0.5 rounded font-medium border border-transparent group-hover/phone:border-slate-300 transition-all">
                                {contact.paisDetectado ? (
                                  <span title={`${contact.paisDetectado.name} (+${contact.paisDetectado.dialCode})`}>
                                    {contact.paisDetectado.flag}
                                  </span>
                                ) : (
                                  <span className="text-slate-400" title="Número internacional">🌐</span>
                                )}
                                <span>+{contact.telefonoFormateado}</span>
                              </div>
                              {contact.telefono !== contact.telefonoFormateado && (
                                <span className="block text-[10px] text-slate-400">
                                  Orig: {contact.telefono}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-[11px] text-rose-700 bg-rose-50 group-hover/phone:bg-rose-100/80 px-2 py-0.5 rounded font-medium border border-rose-200 transition-colors">
                                <AlertCircle className="w-3 h-3 text-rose-500" />
                                <span>{contact.telefono || 'Sin número'}</span>
                              </span>
                              <span className="block text-[10px] text-rose-500 font-medium">
                                {contact.telefonoError || 'Clic para corregir'}
                              </span>
                            </div>
                          )}

                          {/* Botón visible al pasar el mouse por encima */}
                          <button
                            type="button"
                            onClick={(e) => startEditingPhone(contact, e)}
                            className="opacity-0 group-hover/phone:opacity-100 inline-flex items-center gap-1 px-1.5 py-0.5 bg-white hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-300 hover:border-emerald-300 rounded shadow-xs text-[10px] font-semibold transition-all shrink-0 cursor-pointer"
                            title="Modificar número de teléfono"
                          >
                            <Pencil className="w-2.5 h-2.5 text-slate-500 group-hover/phone:text-emerald-600" />
                            <span>Modificar</span>
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Pedido, Empresa y detalles de la planilla */}
                    <td className="px-4 py-3 text-slate-600 max-w-sm">
                      <div className="space-y-1.5">
                        {/* Indicador de Empresa */}
                        {contact.empresa === 'Juan Construye' ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                            <Building2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Juan Construye</span>
                            {contact.empresaPrefix && (
                              <span 
                                className="text-[10px] font-mono px-1.5 py-0.2 bg-amber-200/60 rounded text-amber-950 font-normal"
                                title={`Prefijo de remito: ${contact.empresaPrefix}`}
                              >
                                #{contact.empresaPrefix}
                              </span>
                            )}
                          </div>
                        ) : contact.empresa === 'Bosch & Cia' ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 text-blue-900 border border-blue-300 shadow-2xs">
                            <Building className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>Bosch & Cia</span>
                            {contact.empresaPrefix && (
                              <span 
                                className="text-[10px] font-mono px-1.5 py-0.2 bg-blue-200/60 rounded text-blue-950 font-normal"
                                title={`Prefijo de remito: ${contact.empresaPrefix}`}
                              >
                                #{contact.empresaPrefix}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            <span>Empresa no detectada</span>
                          </div>
                        )}

                        {/* Remito / Pedido y Origen de Archivo */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="inline-block bg-slate-100/90 text-slate-800 px-2 py-0.5 rounded border border-slate-200 text-xs font-semibold max-w-xs truncate" title={contact.pedido}>
                            Remito: <span className="font-mono font-bold text-slate-900">{contact.pedido || 'Sin número'}</span>
                          </span>
                          {contact.origenArchivo && (
                            <span 
                              className="inline-block bg-slate-100 text-slate-600 text-[10px] px-1.5 py-0.5 rounded border border-slate-200 max-w-[170px] truncate"
                              title={`Planilla: ${contact.origenArchivo}`}
                            >
                              📄 {contact.origenArchivo}
                            </span>
                          )}
                        </div>

                        {/* Columnas adicionales de la planilla */}
                        {contact.datosExtra && Object.keys(contact.datosExtra).length > 0 && (
                          <div className="flex flex-wrap gap-1 text-[10px] text-slate-500 pt-0.5">
                            {Object.entries(contact.datosExtra)
                              .filter(([k, v]) => v && v !== contact.pedido && v !== contact.nombre && v !== contact.telefono)
                              .slice(0, 2)
                              .map(([k, v]) => (
                                <span
                                  key={k}
                                  className="bg-slate-50 text-slate-600 border border-slate-200/60 px-1.5 py-0.5 rounded truncate max-w-[150px]"
                                  title={`${k}: ${v}`}
                                >
                                  <span className="font-semibold text-slate-700">{k}:</span> {v}
                                </span>
                              ))}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Estado: Clic directo para alternar sin abrir WhatsApp */}
                    <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStatus(
                            contact.id,
                            contact.estado === 'Enviado' ? 'Pendiente' : 'Enviado'
                          )
                        }
                        className={`group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all shadow-2xs border cursor-pointer select-none ${
                          contact.estado === 'Enviado'
                            ? 'bg-emerald-100 hover:bg-amber-100 text-emerald-800 hover:text-amber-900 border-emerald-300 hover:border-amber-400'
                            : 'bg-amber-100 hover:bg-emerald-100 text-amber-900 hover:text-emerald-900 border-amber-300 hover:border-emerald-400'
                        }`}
                        title={
                          contact.estado === 'Enviado'
                            ? 'Estado: ENVIADO. Haz clic aquí para marcar como PENDIENTE'
                            : 'Estado: PENDIENTE. Haz clic aquí para marcar como ENVIADO (sin enviar WhatsApp)'
                        }
                      >
                        {contact.estado === 'Enviado' ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 group-hover:hidden" />
                            <RotateCcw className="w-3.5 h-3.5 text-amber-600 hidden group-hover:inline" />
                            <span className="group-hover:hidden">Enviado</span>
                            <span className="hidden group-hover:inline font-bold">Marcar Pendiente</span>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3.5 h-3.5 text-amber-600 group-hover:hidden" />
                            <Check className="w-3.5 h-3.5 text-emerald-600 hidden group-hover:inline" />
                            <span className="group-hover:hidden">Pendiente</span>
                            <span className="hidden group-hover:inline font-bold">Marcar Enviado</span>
                          </>
                        )}
                      </button>
                    </td>

                    {/* Acciones */}
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                        
                        {/* Botón directo de cambio de estado a Enviado / Pendiente sin abrir WhatsApp */}
                        <button
                          onClick={() =>
                            onUpdateStatus(
                              contact.id,
                              contact.estado === 'Enviado' ? 'Pendiente' : 'Enviado'
                            )
                          }
                          type="button"
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all shadow-2xs border cursor-pointer ${
                            contact.estado === 'Enviado'
                              ? 'bg-slate-50 hover:bg-amber-50 text-slate-600 hover:text-amber-800 border-slate-300 hover:border-amber-300'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300 hover:border-emerald-400'
                          }`}
                          title={
                            contact.estado === 'Enviado'
                              ? 'Volver a marcar como Pendiente (sin abrir WhatsApp)'
                              : 'Marcar como Enviado directamente (sin abrir WhatsApp)'
                          }
                        >
                          {contact.estado === 'Enviado' ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                              <span className="hidden xl:inline">Marcar Pendiente</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Marcar Enviado</span>
                            </>
                          )}
                        </button>

                        {/* Botón WhatsApp (abre la app y marca como Enviado) */}
                        {contact.telefonoValido ? (
                          <button
                            onClick={() => handleSendWhatsApp(contact)}
                            type="button"
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-all shadow-2xs ${
                              contact.estado === 'Enviado'
                                ? 'bg-slate-600 hover:bg-slate-700'
                                : 'bg-[#25D366] hover:bg-[#128C7E]'
                            }`}
                            title="Abrir WhatsApp y marcar como enviado automáticamente"
                          >
                            <MessageCircle className="w-3.5 h-3.5 fill-current" />
                            {contact.estado === 'Enviado' ? 'Reenviar' : 'Enviar por WhatsApp'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-rose-500 italic px-2">
                            Corregir teléfono
                          </span>
                        )}

                        {/* Botón Copiar Mensaje */}
                        <button
                          onClick={() => handleCopyMessage(contact)}
                          type="button"
                          className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
                          title="Copiar texto del mensaje al portapapeles"
                        >
                          {copiedId === contact.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {/* Eliminar Fila */}
                        <button
                          onClick={() => onDeleteContact(contact.id)}
                          type="button"
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                          title="Quitar contacto de la lista"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal para Agregar Contacto Manualmente */}
      <AddContactModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAddContact={(newContact) => {
          if (onAddContact) {
            onAddContact(newContact);
          }
          setIsAddModalOpen(false);
        }}
        defaultCountryCode={templateConfig.defaultCountryCode}
      />
    </div>
  );
};
