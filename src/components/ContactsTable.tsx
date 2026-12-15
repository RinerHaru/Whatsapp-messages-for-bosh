import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Check,
  Trash2,
  X,
  Pencil,
  AlertCircle,
  Loader2,
  Copy,
  ChevronDown,
  ChevronLeft,
  Ban,
  Plus,
} from 'lucide-react';
import { ColumnMapping, Contact, TemplateConfig, TeamsWebhookConfig, TeamsDispatchInfo } from '../types';
import { formatMessage } from '../utils/messageFormatter';
import { extractFacturasFromRecord } from '../utils/csvParser';
import { buildWhatsAppLink, sanitizeAndFormatPhone, SUPPORTED_COUNTRIES } from '../utils/phoneFormatter';
import { extractVendedorFromContact, hasAnyTeamsWebhookConfigured } from '../utils/teamsWebhookClient';
import { AddContactModal } from './AddContactModal';

export type ContactTableFilter =
  | 'all'
  | 'Pendiente'
  | 'Enviado'
  | 'No enviado'
  | 'invalid'
  | 'Juan Construye'
  | 'Bosch & Cia';

interface ContactsTableProps {
  id?: string;
  contacts: Contact[];
  templateConfig: TemplateConfig;
  statusFilter?: ContactTableFilter;
  onStatusFilterChange?: (filter: ContactTableFilter) => void;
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
  onNotifyTeams?: (contact: Contact, notSentReasonOverride?: string) => void;
  nonDeliveryReasons?: string[];
  onAddNonDeliveryReason?: (reason: string) => void;
  onRemoveNonDeliveryReason?: (reason: string) => void;
  onMarkNotSent?: (contact: Contact, reason: string) => void;
  columnMapping?: ColumnMapping;
}

interface RowMenuState {
  contactId: string;
  mode: 'actions' | 'reasons';
  top: number;
  right: number;
  openUpward: boolean;
  isMobile: boolean;
  openViewportWidth: number;
}

export const ContactsTable: React.FC<ContactsTableProps> = ({
  id,
  contacts,
  templateConfig,
  statusFilter: controlledFilter,
  onStatusFilterChange,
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
  nonDeliveryReasons = [],
  onAddNonDeliveryReason,
  onRemoveNonDeliveryReason,
  onMarkNotSent,
  columnMapping,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [internalFilter, setInternalFilter] = useState<ContactTableFilter>('all');
  const statusFilter = controlledFilter !== undefined ? controlledFilter : internalFilter;
  const setStatusFilter = onStatusFilterChange || setInternalFilter;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [editingPhoneValue, setEditingPhoneValue] = useState<string>('');

  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const [newReasonInput, setNewReasonInput] = useState('');
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!rowMenu) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(null);
        setNewReasonInput('');
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    // En móvil se usa hoja inferior con backdrop propio; no cerrar por resize del teclado virtual
    if (rowMenu.isMobile) {
      return () => {
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        menuPopoverRef.current?.contains(target) ||
        activeTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setRowMenu(null);
      setNewReasonInput('');
    };

    const handleResize = () => {
      // Ignorar cambios únicamente de altura (teclado virtual o barras del navegador)
      if (Math.abs(window.innerWidth - rowMenu.openViewportWidth) > 20) {
        setRowMenu(null);
        setNewReasonInput('');
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [rowMenu]);

  const openOrToggleRowMenu = (
    contactId: string,
    buttonEl: HTMLButtonElement
  ) => {
    if (rowMenu?.contactId === contactId) {
      setRowMenu(null);
      setNewReasonInput('');
      activeTriggerRef.current = null;
      return;
    }

    const rect = buttonEl.getBoundingClientRect();
    const isMobile = window.innerWidth < 768;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < 260 && rect.top > 240;
    const right = Math.max(12, window.innerWidth - rect.right);
    const top = openUpward
      ? Math.max(12, rect.top - 6)
      : Math.min(window.innerHeight - 16, rect.bottom + 6);

    activeTriggerRef.current = buttonEl;
    setNewReasonInput('');
    setRowMenu({
      contactId,
      mode: 'actions',
      top,
      right,
      openUpward,
      isMobile,
      openViewportWidth: window.innerWidth,
    });
  };

  const handleAddReasonSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newReasonInput.trim();
    if (!trimmed || !onAddNonDeliveryReason) return;
    onAddNonDeliveryReason(trimmed);
    setNewReasonInput('');
  };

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

  const filteredContacts = contacts.filter((c) => {
    const lowerSearch = searchTerm.toLowerCase();
    const vendedorText = extractVendedorFromContact(c, '').toLowerCase();
    const matchesSearch =
      c.nombre.toLowerCase().includes(lowerSearch) ||
      c.pedido.toLowerCase().includes(lowerSearch) ||
      (vendedorText && vendedorText !== 'no especificado' && vendedorText.includes(lowerSearch)) ||
      (c.remitos && c.remitos.some((r) => r.toLowerCase().includes(lowerSearch))) ||
      (c.facturas && c.facturas.some((f) => f.toLowerCase().includes(lowerSearch))) ||
      (c.empresa && c.empresa.toLowerCase().includes(lowerSearch)) ||
      (c.empresaPrefix && c.empresaPrefix.includes(searchTerm)) ||
      c.telefono.includes(searchTerm) ||
      c.telefonoFormateado.includes(searchTerm);

    if (!matchesSearch) return false;

    if (statusFilter === 'all') return true;
    if (statusFilter === 'invalid') return !c.telefonoValido;
    if (statusFilter === 'Juan Construye') return c.empresa === 'Juan Construye';
    if (statusFilter === 'Bosch & Cia') return c.empresa === 'Bosch & Cia';
    return c.estado === statusFilter;
  });

  const handleSendWhatsApp = (contact: Contact) => {
    if (!contact.telefonoValido) return;

    const messageText = formatMessage(templateConfig.template, contact, templateConfig);
    const waUrl = buildWhatsAppLink(contact.telefonoFormateado, messageText);

    window.open(waUrl, '_blank', 'noopener,noreferrer');
    onUpdateStatus(contact.id, 'Enviado');

    if (onNotifyTeams && teamsConfig?.enabled && hasAnyTeamsWebhookConfigured(teamsConfig)) {
      onNotifyTeams({
        ...contact,
        estado: 'Enviado',
        motivoNoEnvio: undefined,
        noEnviadoAt: undefined,
      });
    }
  };

  const handleCopyMessage = (contact: Contact) => {
    const messageText = formatMessage(templateConfig.template, contact, templateConfig);
    navigator.clipboard.writeText(messageText);
    setCopiedId(contact.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const nextPending = contacts.find((c) => c.estado === 'Pendiente' && c.telefonoValido);
  const handleSendNext = () => {
    if (nextPending) {
      handleSendWhatsApp(nextPending);
    }
  };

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
      ids.forEach((cid) => onUpdateStatus(cid, newStatus));
    }
    setSelectedIds(new Set());
  };

  const handleBulkDelete = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (window.confirm(`¿Eliminar los ${ids.length} contactos seleccionados?`)) {
      if (onBulkDeleteContacts) {
        onBulkDeleteContacts(ids);
      } else {
        ids.forEach((cid) => onDeleteContact(cid));
      }
      setSelectedIds(new Set());
    }
  };

  const filterTabs: Array<{
    key: ContactTableFilter;
    label: string;
    count: number;
  }> = [
    { key: 'all', label: 'Todos', count: contacts.length },
    {
      key: 'Juan Construye',
      label: 'Juan Construye',
      count: contacts.filter((c) => c.empresa === 'Juan Construye').length,
    },
    {
      key: 'Bosch & Cia',
      label: 'Bosch & Cia',
      count: contacts.filter((c) => c.empresa === 'Bosch & Cia').length,
    },
    {
      key: 'Pendiente',
      label: 'Pendientes',
      count: contacts.filter((c) => c.estado === 'Pendiente').length,
    },
    {
      key: 'Enviado',
      label: 'Enviados',
      count: contacts.filter((c) => c.estado === 'Enviado').length,
    },
    {
      key: 'No enviado',
      label: 'No enviados',
      count: contacts.filter((c) => c.estado === 'No enviado').length,
    },
    {
      key: 'invalid',
      label: 'Inválidos',
      count: contacts.filter((c) => !c.telefonoValido).length,
    },
  ];

  return (
    <section
      id={id}
      className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4"
    >
      {/* Cabecera de tabla */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-neutral-900">Contactos</h2>
          <span className="text-xs font-mono tabular-nums text-neutral-500">
            {filteredContacts.length}/{contacts.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar cliente, remito, vendedor o teléfono..."
              className="text-xs pl-8 pr-3 py-2 border border-neutral-300 rounded-md w-full sm:w-60 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] bg-white"
            />
          </div>

          <button
            onClick={() => setIsAddModalOpen(true)}
            type="button"
            className="px-3 py-2 text-xs font-medium rounded-md text-neutral-700 hover:text-neutral-900 bg-white hover:bg-neutral-50 border border-neutral-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Agregar
          </button>

          {nextPending && (
            <button
              onClick={handleSendNext}
              type="button"
              className="px-3.5 py-2 text-xs font-medium rounded-md text-white bg-[#111827] hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Enviar siguiente ({nextPending.nombre.split(' ')[0]})
            </button>
          )}

          {onClearContacts && contacts.length > 0 && (
            <button
              onClick={onClearContacts}
              type="button"
              className="px-2.5 py-2 text-xs font-medium text-neutral-500 hover:text-[#E20015] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Vaciar lista"
            >
              Vaciar
            </button>
          )}
        </div>
      </div>

      {/* Filtros y código de país */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-md w-fit">
          {filterTabs.map((tab) => {
            const isActive = statusFilter === tab.key;
            const activeAccent =
              tab.key === 'Juan Construye'
                ? 'text-[#0057D9]'
                : tab.key === 'Bosch & Cia'
                ? 'text-[#E20015]'
                : 'text-neutral-900';

            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? `bg-white shadow-2xs ${activeAccent}`
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {tab.label}{' '}
                <span className="font-mono tabular-nums text-[11px] opacity-75">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {onCountryCodeChange && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-neutral-500 whitespace-nowrap">País</span>
            <select
              value={templateConfig.defaultCountryCode}
              onChange={(e) => onCountryCodeChange(e.target.value)}
              className="bg-white border border-neutral-300 rounded-md px-2.5 py-1.5 text-xs text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 cursor-pointer"
            >
              <option value="auto">Automático</option>
              <option value="none">Sin prefijo</option>
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.dialCode + c.code} value={c.dialCode}>
                  {c.name} (+{c.dialCode})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Acciones masivas */}
      {selectedIds.size > 0 && (
        <div className="bg-neutral-50 border border-neutral-200 rounded-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-medium text-neutral-900 font-mono tabular-nums">
            {selectedIds.size} seleccionados
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleBulkSetStatus('Enviado')}
              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-medium transition-colors cursor-pointer"
            >
              Marcar enviados
            </button>
            <button
              type="button"
              onClick={() => handleBulkSetStatus('Pendiente')}
              className="px-3 py-1 bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 rounded text-xs font-medium transition-colors cursor-pointer"
            >
              Marcar pendientes
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="px-3 py-1 text-[#E20015] hover:bg-rose-50 border border-rose-200 rounded text-xs font-medium transition-colors cursor-pointer"
            >
              Eliminar
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 text-neutral-500 hover:text-neutral-900 text-xs cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Tabla */}
      <div className="overflow-x-auto border border-neutral-200 rounded-md">
        <table className="w-full text-left text-xs text-neutral-700">
          <thead className="bg-neutral-50 text-xs font-medium text-neutral-500 border-b border-neutral-200">
            <tr>
              <th className="px-3 py-2.5 w-10 text-center">
                <input
                  type="checkbox"
                  checked={
                    selectedIds.size === filteredContacts.length &&
                    filteredContacts.length > 0
                  }
                  onChange={toggleSelectAll}
                  className="rounded text-[#111827] focus:ring-[#0057D9] cursor-pointer w-3.5 h-3.5"
                />
              </th>
              <th className="px-4 py-2.5">Cliente</th>
              <th className="px-4 py-2.5">Teléfono</th>
              <th className="px-4 py-2.5">Empresa y remito</th>
              <th className="px-4 py-2.5">Estado</th>
              <th className="px-4 py-2.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200/80">
            {filteredContacts.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-neutral-500">
                  {contacts.length === 0 ? (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-neutral-800">
                        Sin contactos cargados
                      </p>
                      <p className="text-xs text-neutral-400">
                        Importa una planilla o agrega un contacto manualmente.
                      </p>
                    </div>
                  ) : (
                    'Sin coincidencias para el filtro actual.'
                  )}
                </td>
              </tr>
            ) : (
              filteredContacts.map((contact) => {
                const isSelected = contact.id === selectedContactId;
                const isChecked = selectedIds.has(contact.id);
                const teamsInfo = teamsStatuses?.[contact.id];

                return (
                  <tr
                    key={contact.id}
                    onClick={() => onSelectContactForPreview(contact)}
                    className={`transition-colors cursor-pointer ${
                      isSelected ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
                    }`}
                  >
                    <td
                      className="px-3 py-2.5 text-center"
                      onClick={(e) => toggleSelectOne(contact.id, e)}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}}
                        className="rounded text-[#111827] focus:ring-[#0057D9] cursor-pointer w-3.5 h-3.5"
                      />
                    </td>

                    {/* Cliente */}
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-neutral-900">
                        {contact.nombre || 'Sin nombre'}
                      </div>
                      {(contact.enviadoAt ||
                        contact.estado === 'No enviado' ||
                        (teamsInfo && teamsInfo.status !== 'idle')) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 font-mono tabular-nums">
                          {contact.enviadoAt && <span>{contact.enviadoAt}</span>}
                          {contact.estado === 'No enviado' && contact.motivoNoEnvio && (
                            <span className="font-sans text-[#E20015]">
                              No enviado · {contact.motivoNoEnvio}
                              {contact.noEnviadoAt ? ` · ${contact.noEnviadoAt}` : ''}
                            </span>
                          )}
                          {teamsInfo?.status === 'sending' && (
                            <span className="inline-flex items-center gap-1 text-neutral-600 font-sans">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              <span>Teams...</span>
                            </span>
                          )}
                          {teamsInfo?.status === 'sent' && (
                            <span className="text-neutral-600">
                              Teams · {teamsInfo.sentAt}
                            </span>
                          )}
                          {teamsInfo?.status === 'error' && (
                            <span
                              className="inline-flex items-center gap-1 text-[#E20015] font-sans"
                              title={teamsInfo.error}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span>Error Teams</span>
                              {onNotifyTeams && (
                                <button
                                  type="button"
                                  onClick={() => onNotifyTeams(contact)}
                                  className="underline font-medium cursor-pointer"
                                >
                                  Reintentar
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Teléfono */}
                    <td className="px-4 py-2.5">
                      {editingPhoneId === contact.id ? (
                        <div onClick={(e) => e.stopPropagation()}>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleSavePhone(contact.id, e);
                            }}
                            className="flex flex-col gap-1 p-1.5 bg-white border border-[#0057D9] rounded-md min-w-[200px]"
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
                                placeholder="099 123 456"
                                className="w-full text-xs font-mono px-2 py-1 bg-neutral-50 border border-neutral-300 rounded focus:outline-none text-neutral-900"
                              />
                              <button
                                type="submit"
                                className="p-1 bg-[#111827] text-white rounded cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={cancelEditingPhone}
                                className="p-1 bg-neutral-100 text-neutral-600 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {editingPhoneValue.trim() && (() => {
                              const preview = sanitizeAndFormatPhone(
                                editingPhoneValue.trim(),
                                templateConfig.defaultCountryCode
                              );
                              return preview.isValid ? (
                                <span className="text-[10px] font-mono text-emerald-700 px-1">
                                  +{preview.formatted}
                                </span>
                              ) : (
                                <span className="text-[10px] text-[#E20015] px-1 truncate">
                                  {preview.error || 'Inválido'}
                                </span>
                              );
                            })()}
                          </form>
                        </div>
                      ) : (
                        <div
                          className="group/phone inline-flex items-center gap-2 cursor-pointer"
                          onClick={(e) => startEditingPhone(contact, e)}
                        >
                          {contact.telefonoValido ? (
                            <span className="font-mono tabular-nums text-xs text-neutral-800">
                              +{contact.telefonoFormateado}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-[#E20015] font-medium">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span className="font-mono">{contact.telefono || 'Sin número'}</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => startEditingPhone(contact, e)}
                            className="opacity-0 group-hover/phone:opacity-100 p-1 text-neutral-400 hover:text-neutral-800 transition-opacity cursor-pointer"
                            title="Editar teléfono"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Empresa y remito */}
                    <td className="px-4 py-2.5 max-w-sm">
                      {(() => {
                        const remitoList =
                          contact.remitos && contact.remitos.length > 0
                            ? contact.remitos
                            : contact.pedido
                            ? [contact.pedido]
                            : [];
                        const facturaList =
                          contact.facturas && contact.facturas.length > 0
                            ? contact.facturas
                            : extractFacturasFromRecord(contact.datosExtra);
                        const remitoJoined = remitoList.join(', ');
                        const facturaJoined = facturaList.join(', ');
                        const showFacturasLine =
                          facturaList.length > 0 && facturaJoined !== remitoJoined;

                        const extraText =
                          contact.datosExtra && Object.keys(contact.datosExtra).length > 0
                            ? Object.entries(contact.datosExtra)
                                .filter(([k, v]) => {
                                  if (!v) return false;
                                  const lk = k.toLowerCase();
                                  if (
                                    lk.includes('remito') ||
                                    lk.includes('factura') ||
                                    lk.includes('comprobante') ||
                                    lk.includes('empresa') ||
                                    lk.includes('compan')
                                  ) {
                                    return false;
                                  }
                                  return (
                                    v !== contact.pedido &&
                                    v !== contact.nombre &&
                                    v !== contact.telefono &&
                                    v !== remitoJoined &&
                                    v !== facturaJoined
                                  );
                                })
                                .slice(0, 2)
                                .map(([k, v]) => `${k}: ${v}`)
                                .join(' · ')
                            : '';

                        return (
                          <>
                            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs">
                              {contact.empresa === 'Juan Construye' ? (
                                <span className="font-semibold text-[#0057D9]">
                                  Juan Construye
                                </span>
                              ) : contact.empresa === 'Bosch & Cia' ? (
                                <span className="font-semibold text-[#E20015]">
                                  Bosch & Cia
                                </span>
                              ) : (
                                <span className="text-neutral-500">Sin empresa</span>
                              )}
                              <span className="text-neutral-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono tabular-nums text-neutral-900 font-medium break-words">
                                {remitoJoined || facturaJoined || 'Sin remito'}
                              </span>
                              {remitoList.length > 1 && (
                                <span className="text-[11px] font-mono tabular-nums text-neutral-400 whitespace-nowrap">
                                  ({remitoList.length} remitos)
                                </span>
                              )}
                            </div>

                            {showFacturasLine && (
                              <div className="mt-0.5 text-[11px] text-neutral-600 break-words">
                                <span className="text-neutral-400">
                                  {facturaList.length > 1 ? 'Facturas:' : 'Factura:'}{' '}
                                </span>
                                <span className="font-mono tabular-nums font-medium text-neutral-700">
                                  {facturaJoined}
                                </span>
                              </div>
                            )}

                            {extraText && (
                              <div className="mt-0.5 text-[11px] text-neutral-500 truncate">
                                {extraText}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </td>

                    {/* Estado */}
                    <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStatus(
                            contact.id,
                            contact.estado === 'Enviado' || contact.estado === 'No enviado'
                              ? 'Pendiente'
                              : 'Enviado'
                          )
                        }
                        className={`text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          contact.estado === 'Enviado'
                            ? 'text-emerald-700 hover:text-emerald-900'
                            : contact.estado === 'No enviado'
                            ? 'text-[#E20015] hover:text-rose-800'
                            : 'text-amber-700 hover:text-amber-900'
                        }`}
                        title="Cambiar estado"
                      >
                        {contact.estado === 'Enviado'
                          ? 'Enviado'
                          : contact.estado === 'No enviado'
                          ? 'No enviado'
                          : 'Pendiente'}
                      </button>
                    </td>

                    {/* Acciones */}
                    <td className="px-4 py-2.5 text-right">
                      <div
                        className="flex items-center justify-end gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {copiedId === contact.id && (
                          <span className="text-[11px] font-medium text-emerald-700 mr-1 whitespace-nowrap">
                            Copiado
                          </span>
                        )}

                        {contact.telefonoValido ? (
                          <button
                            onClick={() => handleSendWhatsApp(contact)}
                            type="button"
                            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              contact.estado === 'Enviado'
                                ? 'bg-neutral-100 hover:bg-neutral-200 text-neutral-800'
                                : 'bg-[#16A34A] hover:bg-[#15803D] text-white'
                            }`}
                          >
                            {contact.estado === 'Enviado' ? 'Reenviar' : 'Enviar WhatsApp'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => startEditingPhone(contact, e)}
                            className="px-2.5 py-1.5 text-xs font-medium text-[#E20015] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Corregir
                          </button>
                        )}

                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={rowMenu?.contactId === contact.id}
                          onClick={(e) => openOrToggleRowMenu(contact.id, e.currentTarget)}
                          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                            rowMenu?.contactId === contact.id
                              ? 'border-neutral-400 bg-neutral-100 text-neutral-900'
                              : 'border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-600 hover:text-neutral-900'
                          }`}
                          title="Más opciones"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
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

      {/* Menú desplegable y panel de motivos: hoja inferior en móvil, popover anclado en escritorio */}
      {rowMenu &&
        (() => {
          const activeContact = contacts.find((c) => c.id === rowMenu.contactId);
          if (!activeContact) return null;

          const menuInner =
            rowMenu.mode === 'actions' ? (
              <div role="menu" aria-label="Opciones del contacto" className="py-1">
                {rowMenu.isMobile && (
                  <div className="px-4 py-2.5 border-b border-neutral-100 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-900 truncate">
                      {activeContact.nombre || 'Opciones de contacto'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRowMenu(null);
                        setNewReasonInput('');
                      }}
                      className="p-1.5 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                      aria-label="Cerrar"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRowMenu((prev) =>
                      prev ? { ...prev, mode: 'reasons' } : null
                    );
                  }}
                  className={`w-full text-left flex items-center gap-2.5 text-neutral-800 hover:bg-neutral-50 active:bg-neutral-100 transition-colors cursor-pointer touch-manipulation ${
                    rowMenu.isMobile ? 'px-4 py-3.5 text-sm' : 'px-3 py-2 text-xs'
                  }`}
                >
                  <Ban className="w-4 h-4 text-[#E20015] shrink-0" />
                  <span className="truncate font-medium">No se pudo enviar</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyMessage(activeContact);
                    setRowMenu(null);
                  }}
                  className={`w-full text-left flex items-center gap-2.5 text-neutral-700 hover:bg-neutral-50 active:bg-neutral-100 transition-colors cursor-pointer touch-manipulation ${
                    rowMenu.isMobile ? 'px-4 py-3.5 text-sm' : 'px-3 py-2 text-xs'
                  }`}
                >
                  <Copy className="w-4 h-4 text-neutral-500 shrink-0" />
                  <span className="truncate">Copiar mensaje</span>
                </button>

                <div className="my-1 border-t border-neutral-100" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRowMenu(null);
                    onDeleteContact(activeContact.id);
                  }}
                  className={`w-full text-left flex items-center gap-2.5 text-[#E20015] hover:bg-rose-50/70 active:bg-rose-50 transition-colors cursor-pointer touch-manipulation ${
                    rowMenu.isMobile ? 'px-4 py-3.5 text-sm' : 'px-3 py-2 text-xs'
                  }`}
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">Eliminar</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-neutral-200">
                <div
                  className={`flex items-center justify-between gap-2 ${
                    rowMenu.isMobile ? 'px-4 py-3' : 'px-3 py-2'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRowMenu((prev) =>
                        prev ? { ...prev, mode: 'actions' } : null
                      );
                    }}
                    className="inline-flex items-center gap-1 text-neutral-500 hover:text-neutral-900 font-medium cursor-pointer touch-manipulation"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Motivo de no envío</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRowMenu(null);
                      setNewReasonInput('');
                    }}
                    className="p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer touch-manipulation"
                    aria-label="Cerrar"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div
                  className={`${
                    rowMenu.isMobile ? 'max-h-[42vh]' : 'max-h-44'
                  } overflow-y-auto divide-y divide-neutral-100`}
                >
                  {nonDeliveryReasons.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-neutral-400">
                      Sin motivos guardados. Añade uno abajo para avisar a Teams.
                    </div>
                  ) : (
                    nonDeliveryReasons.map((reason) => (
                      <div
                        key={reason}
                        className="group flex items-center justify-between gap-1 hover:bg-neutral-50 active:bg-neutral-100 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onMarkNotSent) {
                              onMarkNotSent(activeContact, reason);
                            }
                            setRowMenu(null);
                            setNewReasonInput('');
                          }}
                          className={`flex-1 text-left text-neutral-800 hover:text-neutral-950 truncate cursor-pointer touch-manipulation ${
                            rowMenu.isMobile ? 'px-4 py-3.5 text-sm' : 'px-3 py-2 text-xs'
                          }`}
                          title={reason}
                        >
                          {reason}
                        </button>
                        {onRemoveNonDeliveryReason && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveNonDeliveryReason(reason);
                            }}
                            className={`text-neutral-300 hover:text-[#E20015] transition-colors cursor-pointer touch-manipulation ${
                              rowMenu.isMobile ? 'p-3 mr-1' : 'p-1.5 mr-1'
                            }`}
                            title="Quitar motivo guardado"
                          >
                            <Trash2 className={rowMenu.isMobile ? 'w-4 h-4' : 'w-3 h-3'} />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={handleAddReasonSubmit}
                  className={`flex items-center gap-2 bg-neutral-50/70 ${
                    rowMenu.isMobile ? 'p-3' : 'p-2 rounded-b-md'
                  }`}
                >
                  <input
                    type="text"
                    value={newReasonInput}
                    onChange={(e) => setNewReasonInput(e.target.value)}
                    placeholder="Nuevo motivo..."
                    autoFocus={!rowMenu.isMobile && nonDeliveryReasons.length === 0}
                    maxLength={120}
                    className={`flex-1 min-w-0 bg-white border border-neutral-300 rounded focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] ${
                      rowMenu.isMobile ? 'text-sm px-3 py-2.5' : 'text-xs px-2.5 py-1.5'
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={!newReasonInput.trim()}
                    className={`inline-flex items-center gap-1 bg-[#111827] hover:bg-neutral-800 disabled:bg-neutral-300 text-white rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed touch-manipulation ${
                      rowMenu.isMobile ? 'px-3.5 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Añadir</span>
                  </button>
                </form>
              </div>
            );

          if (rowMenu.isMobile) {
            return (
              <div className="md:hidden">
                <div
                  className="fixed inset-0 z-40 bg-neutral-900/35"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRowMenu(null);
                    setNewReasonInput('');
                  }}
                />
                <div
                  ref={menuPopoverRef}
                  onClick={(e) => e.stopPropagation()}
                  className="fixed inset-x-0 bottom-0 z-50 bg-white border-t border-neutral-200 rounded-t-xl shadow-2xl pb-[env(safe-area-inset-bottom)] text-neutral-800"
                >
                  <div className="flex justify-center pt-2 pb-1">
                    <span className="w-9 h-1 rounded-full bg-neutral-200" aria-hidden="true" />
                  </div>
                  {menuInner}
                </div>
              </div>
            );
          }

          return (
            <div
              ref={menuPopoverRef}
              onClick={(e) => e.stopPropagation()}
              style={{
                top: rowMenu.top,
                right: rowMenu.right,
                transform: rowMenu.openUpward ? 'translateY(-100%)' : undefined,
              }}
              className={`fixed z-50 bg-white border border-neutral-200 rounded-md shadow-lg text-xs text-neutral-800 ${
                rowMenu.mode === 'actions' ? 'w-48' : 'w-72'
              }`}
            >
              {menuInner}
            </div>
          );
        })()}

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
        columnMapping={columnMapping}
      />
    </section>
  );
};
