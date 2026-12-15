import React, { useState } from 'react';
import { 
  X, 
  UserPlus, 
  Building2, 
  Building, 
  Phone, 
  FileText, 
  Calendar, 
  CheckCircle2, 
  Clock, 
  AlertCircle,
  HelpCircle,
  Sparkles
} from 'lucide-react';
import { ColumnMapping, Contact, EmpresaTipo } from '../types';
import { sanitizeAndFormatPhone, SUPPORTED_COUNTRIES } from '../utils/phoneFormatter';
import { detectEmpresaFromRemito } from '../utils/empresaDetector';

interface AddContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddContact: (contact: Contact) => void;
  defaultCountryCode: string;
  columnMapping?: ColumnMapping;
}

export const AddContactModal: React.FC<AddContactModalProps> = ({
  isOpen,
  onClose,
  onAddContact,
  defaultCountryCode,
  columnMapping,
}) => {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [countryCode, setCountryCode] = useState(defaultCountryCode);
  const [pedido, setPedido] = useState('');
  const [factura, setFactura] = useState('');
  const [vendedor, setVendedor] = useState('');
  const [fecha, setFecha] = useState(() => {
    const today = new Date();
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  });
  const [detalle, setDetalle] = useState('');
  const [empresaSelection, setEmpresaSelection] = useState<'auto' | 'Juan Construye' | 'Bosch & Cia' | 'otra'>('auto');
  const [empresaCustom, setEmpresaCustom] = useState('');
  const [estado, setEstado] = useState<'Pendiente' | 'Enviado'>('Pendiente');
  const [errorValidation, setErrorValidation] = useState<string | null>(null);

  if (!isOpen) return null;

  // Validación y previsualización de teléfono en vivo
  const phoneValidation = telefono.trim()
    ? sanitizeAndFormatPhone(telefono.trim(), countryCode)
    : null;

  // Detección automática en vivo de empresa
  const autoDetectResult = detectEmpresaFromRemito(pedido.trim(), {
    Factura: factura.trim(),
  });

  const getEffectiveEmpresa = (): { empresa?: EmpresaTipo; prefix?: string } => {
    if (empresaSelection === 'Juan Construye') {
      return { empresa: 'Juan Construye', prefix: autoDetectResult.matchedPrefix };
    }
    if (empresaSelection === 'Bosch & Cia') {
      return { empresa: 'Bosch & Cia', prefix: autoDetectResult.matchedPrefix };
    }
    if (empresaSelection === 'otra') {
      return { empresa: undefined, prefix: undefined };
    }
    // 'auto'
    return { empresa: autoDetectResult.empresa, prefix: autoDetectResult.matchedPrefix };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorValidation(null);

    const cleanNombre = nombre.trim();
    const cleanTel = telefono.trim();
    const cleanPed = pedido.trim();

    if (!cleanNombre) {
      setErrorValidation('Por favor ingresa el nombre del cliente.');
      return;
    }

    if (!cleanTel) {
      setErrorValidation('Por favor ingresa el número de teléfono o celular.');
      return;
    }

    const phoneRes = sanitizeAndFormatPhone(cleanTel, countryCode);
    if (!phoneRes.isValid) {
      setErrorValidation(`El teléfono ingresado no es válido: ${phoneRes.error || 'Verifica el número'}`);
      return;
    }

    const effective = getEffectiveEmpresa();

    // Guardar columnas extras para que funcionen las etiquetas en plantillas
    const cleanFactura = factura.trim();
    const extra: Record<string, string> = {
      Nombre: cleanNombre,
      Telefono: cleanTel,
      Pedido: cleanPed,
      Remito: cleanPed,
      'Nro de Remito': cleanPed,
    };

    if (columnMapping?.nombreCol) extra[columnMapping.nombreCol] = cleanNombre;
    if (columnMapping?.telefonoCol) extra[columnMapping.telefonoCol] = cleanTel;
    if (columnMapping?.pedidoCol && cleanPed) extra[columnMapping.pedidoCol] = cleanPed;

    if (cleanFactura) {
      extra['Factura'] = cleanFactura;
      extra['Nro Factura'] = cleanFactura;
    }
    if (vendedor.trim()) extra['Vendedor'] = vendedor.trim();
    if (fecha.trim()) extra['Fecha'] = fecha.trim();
    if (detalle.trim()) extra['Detalle'] = detalle.trim();
    if (empresaSelection === 'otra' && empresaCustom.trim()) {
      extra['Empresa'] = empresaCustom.trim();
    } else if (effective.empresa) {
      extra['Empresa'] = effective.empresa;
    }

    const now = new Date();
    const newContact: Contact = {
      id: `manual-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      nombre: cleanNombre,
      telefono: cleanTel,
      telefonoFormateado: phoneRes.formatted,
      telefonoValido: phoneRes.isValid,
      telefonoError: phoneRes.error,
      pedido: cleanPed || cleanFactura || 'Sin número',
      remitos: cleanPed ? [cleanPed] : undefined,
      facturas: cleanFactura ? [cleanFactura] : undefined,
      empresa: effective.empresa,
      empresaPrefix: effective.prefix,
      estado,
      enviadoAt:
        estado === 'Enviado'
          ? `Enviado ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : undefined,
      paisDetectado: phoneRes.country,
      datosExtra: extra,
      origenArchivo: 'Carga Manual',
    };

    onAddContact(newContact);
    onClose();

    // Resetear formulario
    setNombre('');
    setTelefono('');
    setPedido('');
    setFactura('');
    setVendedor('');
    setDetalle('');
    setErrorValidation(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto flex flex-col shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        
        {/* Encabezado Modal */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/80 sticky top-0 z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Agregar Contacto Manualmente
              </h3>
              <p className="text-xs text-slate-500">
                Añade un cliente individual a la lista actual de notificaciones
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            type="button"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulario */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {errorValidation && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
              <div>{errorValidation}</div>
            </div>
          )}

          {/* Nombre */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nombre y Apellido del Cliente: <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej: Alejandro Cetani"
              className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
            />
          </div>

          {/* Teléfono y Código de País */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-1">
              <label className="block font-semibold text-slate-700 mb-1">
                Prefijo País:
              </label>
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-full text-xs px-2.5 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800 font-medium"
              >
                <option value="auto">Auto (+598/etc)</option>
                {SUPPORTED_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.dialCode}>
                    {c.flag} +{c.dialCode} ({c.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1 flex items-center justify-between">
                <span>Teléfono / WhatsApp: <span className="text-rose-500">*</span></span>
                {phoneValidation && (
                  <span className={`text-[10px] font-medium ${phoneValidation.isValid ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {phoneValidation.isValid ? `✓ +${phoneValidation.formatted}` : 'Número inválido'}
                  </span>
                )}
              </label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="Ej: 099 123 456 o +598 99 123 456"
                  className="w-full text-xs pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Selección de Empresa */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1 flex items-center justify-between">
              <span>Empresa Asociada:</span>
              {empresaSelection === 'auto' && autoDetectResult.empresa && (
                <span className="text-[10px] text-emerald-700 font-medium">
                  Detectado: {autoDetectResult.empresa} (#{autoDetectResult.matchedPrefix})
                </span>
              )}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setEmpresaSelection('auto')}
                className={`p-2 rounded-lg border text-center transition-all ${
                  empresaSelection === 'auto'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800 font-bold shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 mx-auto mb-1 text-emerald-600" />
                <span>Auto-detectar</span>
              </button>

              <button
                type="button"
                onClick={() => setEmpresaSelection('Juan Construye')}
                className={`p-2 rounded-lg border text-center transition-all ${
                  empresaSelection === 'Juan Construye'
                    ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 mx-auto mb-1 text-amber-600" />
                <span>Juan Construye</span>
              </button>

              <button
                type="button"
                onClick={() => setEmpresaSelection('Bosch & Cia')}
                className={`p-2 rounded-lg border text-center transition-all ${
                  empresaSelection === 'Bosch & Cia'
                    ? 'border-blue-500 bg-blue-50 text-blue-900 font-bold shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                }`}
              >
                <Building className="w-3.5 h-3.5 mx-auto mb-1 text-blue-600" />
                <span>Bosch & Cia</span>
              </button>

              <button
                type="button"
                onClick={() => setEmpresaSelection('otra')}
                className={`p-2 rounded-lg border text-center transition-all ${
                  empresaSelection === 'otra'
                    ? 'border-slate-600 bg-slate-100 text-slate-900 font-bold shadow-2xs'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                }`}
              >
                <FileText className="w-3.5 h-3.5 mx-auto mb-1 text-slate-500" />
                <span>Otra / Ninguna</span>
              </button>
            </div>

            {empresaSelection === 'otra' && (
              <input
                type="text"
                value={empresaCustom}
                onChange={(e) => setEmpresaCustom(e.target.value)}
                placeholder="Nombre personalizado de la empresa..."
                className="mt-2 w-full text-xs px-3 py-1.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
              />
            )}
          </div>

          {/* Nro Remito / Pedido y Factura */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nro. de Remito / Pedido:
              </label>
              <input
                type="text"
                value={pedido}
                onChange={(e) => setPedido(e.target.value)}
                placeholder="Ej: 18178573, 95035777, 17001..."
                className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800 font-mono"
              />
              <span className="text-[10px] text-slate-400 mt-0.5 block">
                JC: 181, 417, 135, 170 | Bosch: 950, 960, 301, 171
              </span>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nro. de Factura (Opcional):
              </label>
              <input
                type="text"
                value={factura}
                onChange={(e) => setFactura(e.target.value)}
                placeholder="Ej: 131059983, 304033..."
                className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800 font-mono"
              />
            </div>
          </div>

          {/* Vendedor y Fecha */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Vendedor (Opcional):
              </label>
              <input
                type="text"
                value={vendedor}
                onChange={(e) => setVendedor(e.target.value)}
                placeholder="Ej: Laura Ravera"
                className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Fecha del Pedido:
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  placeholder="DD/MM/AAAA"
                  className="w-full text-xs pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Detalle / Observaciones */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Detalle / Observaciones:
            </label>
            <input
              type="text"
              value={detalle}
              onChange={(e) => setDetalle(e.target.value)}
              placeholder="Ej: 3 cajas cerámica, retiro sucursal..."
              className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
            />
          </div>

          {/* Estado inicial */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <div>
              <span className="font-semibold text-slate-800 block">Estado Inicial:</span>
              <span className="text-[11px] text-slate-500">¿El mensaje ya fue notificado o está por avisar?</span>
            </div>
            <div className="inline-flex bg-white p-0.5 rounded-lg border border-slate-300">
              <button
                type="button"
                onClick={() => setEstado('Pendiente')}
                className={`px-3 py-1 rounded-md font-semibold transition-all flex items-center gap-1.5 text-xs ${
                  estado === 'Pendiente'
                    ? 'bg-amber-500 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Pendiente</span>
              </button>
              <button
                type="button"
                onClick={() => setEstado('Enviado')}
                className={`px-3 py-1 rounded-md font-semibold transition-all flex items-center gap-1.5 text-xs ${
                  estado === 'Enviado'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Enviado</span>
              </button>
            </div>
          </div>

          {/* Botones de acción */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg font-medium transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg shadow-xs transition-colors flex items-center gap-1.5"
            >
              <UserPlus className="w-4 h-4" />
              <span>Guardar y Añadir a la Lista</span>
            </button>
          </div>
        </form>

      </div>
    </div>
  );
};
