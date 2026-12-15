import { Contact, TemplateConfig } from '../types';
import { extractFacturasFromRecord } from './csvParser';

export const DEFAULT_TEMPLATE =
  '¡Hola {nombre}! 👋 Te avisamos que tu pedido {pedido} ya está listo para ser despachado/retirado. ¡Te esperamos en {tienda}!';

/**
 * Reemplaza variables en la plantilla de mensaje de WhatsApp.
 * Garantiza que las variables estándar ({nombre}, {pedido}, {telefono})
 * NUNCA sean sobreescritas por columnas de la planilla que compartan nombres similares.
 */
export function formatMessage(
  template: string,
  contact: Contact,
  config: Partial<TemplateConfig> = {}
): string {
  let message = template;

  const clean = (str: string) =>
    str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  const remitosList =
    contact.remitos && contact.remitos.length > 0
      ? contact.remitos
      : contact.pedido
      ? [contact.pedido]
      : [];
  const facturasList =
    contact.facturas && contact.facturas.length > 0
      ? contact.facturas
      : extractFacturasFromRecord(contact.datosExtra);

  const remitosJoined = remitosList.join(', ');
  const facturasJoined = facturasList.join(', ');

  // Verificar si la plantilla ya incluye una variable explícita de factura
  const templateLower = clean(template);
  let hasExplicitFacturaTag =
    templateLower.includes('{factura}') ||
    templateLower.includes('{nro_factura}') ||
    templateLower.includes('{nro factura}') ||
    templateLower.includes('{nro de factura}') ||
    templateLower.includes('{nro_de_factura}');

  // 1. Reemplazos de columnas dinámicas del CSV (datosExtra)
  if (contact.datosExtra) {
    const extraReplacements: Record<string, string> = {};

    for (const [key, rawValue] of Object.entries(contact.datosExtra)) {
      const value = rawValue || '';
      const lowerKey = key.toLowerCase().trim();
      const cleanKey = clean(key);

      // Reemplazo con el nombre exacto de la columna entre llaves
      extraReplacements[`{${key}}`] = value;

      // Reemplazo con versión limpia con guiones bajos (ej. {nro_de_remito})
      const snakeKey = cleanKey.replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
      if (snakeKey) {
        extraReplacements[`{${snakeKey}}`] = value;
      }

      if (cleanKey.includes('factura') || cleanKey.includes('comprobante')) {
        if (
          templateLower.includes(`{${cleanKey}}`) ||
          (snakeKey && templateLower.includes(`{${snakeKey}}`))
        ) {
          hasExplicitFacturaTag = true;
        }
      }

      // Alias inteligentes para columnas frecuentes de logística/facturación
      if (cleanKey.includes('remito')) {
        extraReplacements['{remito}'] = remitosJoined || value;
        extraReplacements['{nro_remito}'] = remitosJoined || value;
      }
      if (cleanKey.includes('factura')) {
        extraReplacements['{factura}'] = facturasJoined || value;
        extraReplacements['{nro_factura}'] = facturasJoined || value;
      }
      if (cleanKey.includes('fecha')) {
        extraReplacements['{fecha}'] = value;
        extraReplacements['{fecha_entrega}'] = value;
      }
      if (cleanKey.includes('dir') || cleanKey.includes('direccion')) {
        extraReplacements['{direccion}'] = value;
        extraReplacements['{dir}'] = value;
      }
      if (cleanKey.includes('vendedor')) {
        extraReplacements['{vendedor}'] = value;
      }
      if (cleanKey === 'empresa' || cleanKey.includes('compania') || cleanKey.includes('razon_social')) {
        extraReplacements['{empresa}'] = value;
      }

      // Si una columna se llama literalmente "Nombre" pero no es la columna mapeada del cliente,
      // la ofrecemos como {columna_nombre} o {detalle_envio} para no sobreescribir {nombre}
      if (lowerKey === 'nombre' || lowerKey === 'name') {
        extraReplacements['{columna_nombre}'] = value;
        extraReplacements['{detalle_linea}'] = value;
        extraReplacements['{tipo_envio}'] = value;
        extraReplacements['{detalle_retiro}'] = value;
        extraReplacements['{local_retiro}'] = value;
      }
    }

    // Aplicar reemplazos dinámicos que no colisionen con las palabras reservadas clave
    const reservedKeys = ['{nombre}', '{name}', '{cliente}', '{pedido}', '{order}', '{empresa}', '{telefono}', '{phone}', '{celular}', '{tienda}', '{local}', '{sucursal}', '{horario}'];
    for (const [placeholder, val] of Object.entries(extraReplacements)) {
      if (!reservedKeys.includes(placeholder.toLowerCase())) {
        const regex = new RegExp(escapeRegExp(placeholder), 'gi');
        message = message.replace(regex, val);
      }
    }
  }

  // Fallback para {remito}/{factura} si la plantilla los usa incluso cuando faltan en datosExtra
  if (remitosJoined) {
    message = message.replace(/\{remito\}|\{nro_remito\}/gi, remitosJoined);
  }
  if (facturasJoined) {
    message = message.replace(/\{factura\}|\{nro_factura\}/gi, facturasJoined);
  }

  // 2. Determinar el valor exacto de la empresa para {empresa}
  let detectedEmpresa = contact.empresa;
  if (!detectedEmpresa && contact.datosExtra) {
    for (const [k, v] of Object.entries(contact.datosExtra)) {
      const lk = k.toLowerCase().trim();
      if (lk === 'empresa' || lk.includes('compan') || lk.includes('razon social')) {
        if (v && String(v).trim()) {
          detectedEmpresa = String(v).trim() as any;
          break;
        }
      }
    }
  }

  const finalEmpresa = detectedEmpresa || (config.empresa && config.empresa.trim()) || 'Juan Construye';

  const baseOrderText = remitosJoined || contact.pedido || facturasJoined || '#000';
  const combinedPedidoText =
    facturasList.length > 0 &&
    !hasExplicitFacturaTag &&
    facturasJoined &&
    facturasJoined !== remitosJoined
      ? remitosList.length > 0
        ? `${remitosJoined} (${facturasList.length > 1 ? 'Facturas' : 'Factura'}: ${facturasJoined})`
        : facturasJoined
      : baseOrderText;

  // 3. Variables principales protegidas con MÁXIMA PRIORIDAD
  // Estas NUNCA pueden ser desconfiguradas por una columna secundaria
  const safeName = contact.nombre || 'estimado/a cliente';
  const safePhone = contact.telefono || '';

  const coreReplacements: Record<string, string> = {
    '{nombre}': safeName,
    '{name}': safeName,
    '{cliente}': safeName,
    '{nombre_cliente}': safeName,
    '{nombre cliente}': safeName,
    '{nombre_de_cliente}': safeName,
    '{nombre de cliente}': safeName,
    '{nombre_del_cliente}': safeName,
    '{nombre del cliente}': safeName,
    '{cliente/proveedor}': safeName,
    '{cliente_proveedor}': safeName,
    '{razon_social}': safeName,
    '{razon social}': safeName,
    '{destinatario}': safeName,
    '{titular}': safeName,
    '{comprador}': safeName,
    '{pedido}': combinedPedidoText,
    '{order}': combinedPedidoText,
    '{remito}': baseOrderText,
    '{nro_remito}': baseOrderText,
    '{nro de remito}': baseOrderText,
    '{nro_de_remito}': baseOrderText,
    '{factura}': facturasJoined || 'Sin factura',
    '{nro_factura}': facturasJoined || 'Sin factura',
    '{nro factura}': facturasJoined || 'Sin factura',
    '{nro de factura}': facturasJoined || 'Sin factura',
    '{nro_de_factura}': facturasJoined || 'Sin factura',
    '{empresa}': finalEmpresa,
    '{horario}': config.horario || 'Lunes a Viernes de 09:00 a 18:00',
    '{tienda}': config.tienda || 'nuestro local',
    '{local}': config.tienda || 'nuestro local',
    '{sucursal}': config.tienda || 'nuestro local',
    '{direccion_local}': config.tienda || 'nuestro local',
    '{telefono}': safePhone,
    '{phone}': safePhone,
    '{celular}': safePhone,
    '{whatsapp}': safePhone,
  };

  for (const [placeholder, val] of Object.entries(coreReplacements)) {
    const regex = new RegExp(escapeRegExp(placeholder), 'gi');
    message = message.replace(regex, () => val);
  }

  // 4. Respaldo final para etiquetas personalizadas heredadas de encabezados de planilla
  // cuando se añade un contacto manual (evita que quede {Nombre de ...} sin reemplazar)
  message = message.replace(/\{([^{}]+)\}/g, (fullMatch, rawTag) => {
    const normTag = clean(String(rawTag)).replace(/[_\s/]+/g, ' ').trim();
    if (normTag.includes('vendedor') || normTag.includes('asesor') || normTag.includes('ejecutivo')) {
      return contact.datosExtra?.Vendedor || fullMatch;
    }
    if (
      normTag === 'nombre' ||
      normTag === 'cliente' ||
      normTag.includes('cliente') ||
      normTag.includes('destinatario') ||
      normTag.includes('comprador') ||
      normTag.includes('razon social') ||
      normTag.includes('titular') ||
      (normTag.includes('nombre') &&
        !normTag.includes('producto') &&
        !normTag.includes('empresa') &&
        !normTag.includes('linea') &&
        !normTag.includes('archivo'))
    ) {
      return safeName;
    }
    if (normTag.includes('telefono') || normTag.includes('celular') || normTag.includes('whatsapp')) {
      return safePhone;
    }
    if (normTag.includes('remito') || normTag.includes('pedido') || normTag.includes('orden')) {
      return baseOrderText;
    }
    if (normTag.includes('factura') || normTag.includes('comprobante')) {
      return facturasJoined || fullMatch;
    }
    return fullMatch;
  });

  return message;
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
