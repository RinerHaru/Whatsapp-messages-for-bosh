import React from 'react';
import { Contact } from '../types';

interface StatsCardsProps {
  contacts: Contact[];
  currentFilter:
    | 'all'
    | 'Pendiente'
    | 'Enviado'
    | 'No enviado'
    | 'invalid'
    | 'Juan Construye'
    | 'Bosch & Cia';
  onFilterChange: (
    filter:
      | 'all'
      | 'Pendiente'
      | 'Enviado'
      | 'No enviado'
      | 'invalid'
      | 'Juan Construye'
      | 'Bosch & Cia'
  ) => void;
}

export const StatsCards: React.FC<StatsCardsProps> = ({
  contacts,
  currentFilter,
  onFilterChange,
}) => {
  const total = contacts.length;
  const pendientes = contacts.filter((c) => c.estado === 'Pendiente').length;
  const enviados = contacts.filter((c) => c.estado === 'Enviado').length;
  const noEnviados = contacts.filter((c) => c.estado === 'No enviado').length;
  const invalidos = contacts.filter((c) => !c.telefonoValido).length;

  const percentageSent = total > 0 ? Math.round((enviados / total) * 100) : 0;
  const jcCount = contacts.filter((c) => c.empresa === 'Juan Construye').length;
  const boschCount = contacts.filter((c) => c.empresa === 'Bosch & Cia').length;

  return (
    <section
      id="panel"
      aria-label="Resumen de contactos"
      className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-neutral-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 overflow-hidden"
    >
      <button
        type="button"
        onClick={() => onFilterChange('all')}
        className={`relative text-left px-5 py-4 transition-colors cursor-pointer ${
          currentFilter === 'all' ? 'bg-neutral-50/90' : 'hover:bg-neutral-50/60'
        }`}
      >
        {currentFilter === 'all' && (
          <span className="absolute inset-x-0 top-0 h-0.5 bg-[#111827]" aria-hidden="true" />
        )}
        <div className="text-xs font-medium text-neutral-500">Total clientes</div>
        <div className="mt-1.5 flex items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tracking-tight text-neutral-900 font-mono tabular-nums">
            {total}
          </span>
          {(jcCount > 0 || boschCount > 0) && (
            <span className="text-[11px] font-mono tabular-nums text-neutral-500">
              <span className="text-[#0057D9] font-medium">JC {jcCount}</span>
              <span className="mx-1 text-neutral-300" aria-hidden="true">/</span>
              <span className="text-[#E20015] font-medium">Bosch {boschCount}</span>
            </span>
          )}
        </div>
      </button>

      <button
        type="button"
        onClick={() => onFilterChange('Pendiente')}
        className={`relative text-left px-5 py-4 transition-colors cursor-pointer ${
          currentFilter === 'Pendiente' ? 'bg-amber-50/40' : 'hover:bg-neutral-50/60'
        }`}
      >
        {currentFilter === 'Pendiente' && (
          <span className="absolute inset-x-0 top-0 h-0.5 bg-amber-600" aria-hidden="true" />
        )}
        <div className="text-xs font-medium text-neutral-500">Pendientes</div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="text-2xl font-semibold tracking-tight text-neutral-900 font-mono tabular-nums">
            {pendientes}
          </span>
        </div>
      </button>

      <div
        className={`relative text-left px-5 py-4 transition-colors ${
          currentFilter === 'Enviado'
            ? 'bg-emerald-50/40'
            : currentFilter === 'No enviado'
            ? 'bg-rose-50/40'
            : 'hover:bg-neutral-50/60'
        }`}
      >
        {currentFilter === 'Enviado' && (
          <span className="absolute inset-x-0 top-0 h-0.5 bg-emerald-600" aria-hidden="true" />
        )}
        {currentFilter === 'No enviado' && (
          <span className="absolute inset-x-0 top-0 h-0.5 bg-[#E20015]" aria-hidden="true" />
        )}
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-neutral-500">
          <button
            type="button"
            onClick={() => onFilterChange('Enviado')}
            className="hover:text-neutral-900 transition-colors cursor-pointer"
          >
            Notificados
          </button>
          {noEnviados > 0 && (
            <button
              type="button"
              onClick={() => onFilterChange('No enviado')}
              className={`font-mono tabular-nums text-[11px] transition-colors cursor-pointer ${
                currentFilter === 'No enviado'
                  ? 'text-[#E20015] font-semibold'
                  : 'text-neutral-500 hover:text-[#E20015]'
              }`}
            >
              {noEnviados} no env.
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => onFilterChange('Enviado')}
          className="mt-1.5 w-full text-left flex items-baseline gap-2 cursor-pointer"
        >
          <span className="text-2xl font-semibold tracking-tight text-neutral-900 font-mono tabular-nums">
            {enviados}
          </span>
          <span className="text-xs font-mono tabular-nums text-emerald-700 font-medium">
            {percentageSent}%
          </span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => onFilterChange('invalid')}
        className={`relative text-left px-5 py-4 transition-colors cursor-pointer ${
          currentFilter === 'invalid' ? 'bg-rose-50/40' : 'hover:bg-neutral-50/60'
        }`}
      >
        {currentFilter === 'invalid' && (
          <span className="absolute inset-x-0 top-0 h-0.5 bg-[#E20015]" aria-hidden="true" />
        )}
        <div className="text-xs font-medium text-neutral-500">Teléfonos inválidos</div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span
            className={`text-2xl font-semibold tracking-tight font-mono tabular-nums ${
              invalidos > 0 ? 'text-[#E20015]' : 'text-neutral-900'
            }`}
          >
            {invalidos}
          </span>
        </div>
      </button>
    </section>
  );
};
