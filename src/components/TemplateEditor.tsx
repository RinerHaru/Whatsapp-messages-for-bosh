import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, CheckCheck } from 'lucide-react';
import { Contact, TemplateConfig } from '../types';
import { formatMessage, DEFAULT_TEMPLATE } from '../utils/messageFormatter';

interface TemplateEditorProps {
  id?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  config: TemplateConfig;
  onChangeConfig: (newConfig: TemplateConfig) => void;
  selectedContact?: Contact;
  availableExtraColumns?: string[];
  headers?: string[];
}

export const TemplateEditor: React.FC<TemplateEditorProps> = ({
  id,
  isExpanded: controlledExpanded,
  onToggleExpand,
  config,
  onChangeConfig,
  selectedContact,
  availableExtraColumns = [],
  headers = [],
}) => {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const toggleExpanded = onToggleExpand || (() => setInternalExpanded((prev) => !prev));

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const mockContact: Contact = selectedContact || {
    id: 'demo',
    nombre: 'Alejandro Cetani',
    telefono: '59899146354',
    telefonoFormateado: '59899146354',
    telefonoValido: true,
    pedido: '18178573',
    empresa: 'Juan Construye',
    empresaPrefix: '181',
    estado: 'Pendiente',
    datosExtra: {
      'Nro de Remito': '18178573',
      'Nro Factura': '131059983',
      'Fecha de entrega de la línea': '16/9/2026',
      Vendedor: '114 Laura Ravera',
      'Dir Entrega Factura': 'Calle 30 Las Focas, Punta del Este',
    },
  };

  const previewText = formatMessage(config.template, mockContact, config);

  const insertTag = (tag: string) => {
    if (!textareaRef.current) return;
    const textarea = textareaRef.current;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const current = config.template;
    const updated = current.substring(0, start) + tag + current.substring(end);
    onChangeConfig({ ...config, template: updated });

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + tag.length, start + tag.length);
    }, 0);
  };

  const handleReset = () => {
    onChangeConfig({
      ...config,
      template: DEFAULT_TEMPLATE,
    });
  };

  const applyTemplatePreset = (presetText: string) => {
    onChangeConfig({
      ...config,
      template: presetText,
    });
  };

  const allSheetColumns = Array.from(new Set([...headers, ...availableExtraColumns]));

  return (
    <section
      id={id}
      className="bg-white border border-neutral-200 rounded-lg overflow-hidden"
    >
      <div
        onClick={toggleExpanded}
        className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-neutral-50/70 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900 whitespace-nowrap">
            Plantilla de mensaje
          </h2>
          <span className="text-xs text-neutral-500 truncate">
            {config.tienda || 'Mensaje WhatsApp'}
          </span>
        </div>

        <span className="text-neutral-400 shrink-0">
          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </div>

      {isExpanded && (
        <div className="px-5 pb-5 pt-4 border-t border-neutral-200 space-y-5 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              {/* Variables disponibles */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-neutral-700">Variables</span>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restablecer</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {['{nombre}', '{pedido}', '{empresa}', '{tienda}', '{horario}'].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => insertTag(tag)}
                      className="px-2 py-1 text-xs font-mono bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded transition-colors cursor-pointer"
                    >
                      {tag}
                    </button>
                  ))}
                  {allSheetColumns.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => insertTag(`{${col}}`)}
                      className="px-2 py-1 text-xs font-mono bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-200 rounded transition-colors cursor-pointer"
                    >
                      {`{${col}}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Textarea */}
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  rows={4}
                  value={config.template}
                  onChange={(e) => onChangeConfig({ ...config, template: e.target.value })}
                  className="w-full text-sm p-3 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] leading-relaxed text-neutral-900 bg-white"
                  placeholder="Escribe la plantilla del mensaje..."
                />
                <span className="absolute bottom-2 right-2.5 text-[11px] font-mono tabular-nums text-neutral-400">
                  {config.template.length}
                </span>
              </div>

              {/* Modelos rápidos */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-neutral-500">Modelos:</span>
                <button
                  type="button"
                  onClick={() =>
                    applyTemplatePreset(
                      'Hola {nombre}, te contactamos de {empresa} para coordinar la entrega de tu remito N° {pedido}.'
                    )
                  }
                  className="text-[11px] text-neutral-700 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200 px-2.5 py-1 rounded transition-colors cursor-pointer"
                >
                  Con empresa
                </button>
                <button
                  type="button"
                  onClick={() =>
                    applyTemplatePreset(
                      'Hola {nombre}, te avisamos que tu remito N° {pedido} ya está listo para despacho.'
                    )
                  }
                  className="text-[11px] text-neutral-700 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200 px-2.5 py-1 rounded transition-colors cursor-pointer"
                >
                  Remito / Despacho
                </button>
                {allSheetColumns.some((c) => c.toLowerCase().includes('factura')) && (
                  <button
                    type="button"
                    onClick={() =>
                      applyTemplatePreset(
                        'Hola {nombre}, confirmamos el remito {pedido} correspondiente a la factura {factura}.'
                      )
                    }
                    className="text-[11px] text-neutral-700 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200 px-2.5 py-1 rounded transition-colors cursor-pointer"
                  >
                    Remito + Factura
                  </button>
                )}
              </div>

              {/* Valores por defecto */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Empresa predeterminada
                  </label>
                  <input
                    type="text"
                    value={config.empresa || ''}
                    onChange={(e) => onChangeConfig({ ...config, empresa: e.target.value })}
                    placeholder="Juan Construye / Bosch & Cia"
                    className="w-full text-xs px-2.5 py-1.5 border border-neutral-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Horario
                  </label>
                  <input
                    type="text"
                    value={config.horario}
                    onChange={(e) => onChangeConfig({ ...config, horario: e.target.value })}
                    placeholder="Lun a Vie de 09:00 a 19:00 hs"
                    className="w-full text-xs px-2.5 py-1.5 border border-neutral-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Local
                  </label>
                  <input
                    type="text"
                    value={config.tienda}
                    onChange={(e) => onChangeConfig({ ...config, tienda: e.target.value })}
                    placeholder="Depósito Lussich"
                    className="w-full text-xs px-2.5 py-1.5 border border-neutral-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9]"
                  />
                </div>
              </div>
            </div>

            {/* Vista previa */}
            <div className="lg:col-span-5 flex flex-col">
              <div className="text-xs font-medium text-neutral-600 mb-2 flex items-center justify-between">
                <span>Vista previa</span>
                <span className="text-[11px] text-neutral-400 truncate max-w-[180px]">
                  {mockContact.nombre}
                </span>
              </div>

              <div className="flex-1 rounded-md bg-[#EAE6DF] border border-neutral-200 p-4 flex flex-col justify-between">
                <div className="bg-[#075E54] text-white px-3 py-2 rounded text-xs font-medium truncate mb-3">
                  {mockContact.nombre}
                </div>

                <div className="self-end max-w-[92%] bg-white rounded-md p-3 border border-neutral-200/80">
                  <p className="text-xs text-neutral-800 whitespace-pre-wrap leading-relaxed">
                    {previewText}
                  </p>
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] font-mono tabular-nums text-neutral-400">
                    <span>10:42</span>
                    <CheckCheck className="w-3 h-3 text-sky-600" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
