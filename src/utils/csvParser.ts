import Papa from 'papaparse';
import { ColumnMapping, Contact } from '../types';
import { sanitizeAndFormatPhone } from './phoneFormatter';
import { detectEmpresaFromRemito } from './empresaDetector';

export interface ParseCSVResult {
  headers: string[];
  contacts: Contact[];
  detectedMapping: ColumnMapping;
  errors: string[];
  rawRows: Record<string, string>[];
}

/**
 * Convierte enlaces comunes de Google Sheets al formato de exportación CSV público
 */
export function normalizeGoogleSheetUrl(inputUrl: string): string {
  const trimmed = inputUrl.trim();
  if (!trimmed) return '';

  // Si ya es un enlace de exportación CSV o pub?output=csv, dejarlo
  if (trimmed.includes('format=csv') || trimmed.includes('output=csv')) {
    return trimmed;
  }

  // Detectar URL estándar de Google Sheets: https://docs.google.com/spreadsheets/d/{ID}/edit#gid={GID}
  const sheetIdMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (sheetIdMatch && sheetIdMatch[1]) {
    const sheetId = sheetIdMatch[1];
    const gidMatch = trimmed.match(/[#&?]gid=([0-9]+)/);
    if (gidMatch && gidMatch[1]) {
      return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidMatch[1]}`;
    }
    return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
  }

  return trimmed;
}

/**
 * Autodetecta las mejores columnas para Nombre, Teléfono y Pedido utilizando
 * un sistema de puntuación ponderado para hojas con muchas columnas y logística.
 */
export function autoDetectColumns(headers: string[]): ColumnMapping {
  const clean = (str: string) =>
    str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  // Función para puntuar candidatos a Nombre de Cliente
  const scoreName = (h: string): number => {
    const ch = clean(h);
    let score = 0;
    // Gran prioridad a columnas explícitas de cliente/persona
    if (ch.includes('cliente/proveedor') || ch.includes('nombre de cliente') || ch.includes('nombre cliente')) score += 30;
    else if (ch.includes('cliente') || ch.includes('customer') || ch.includes('destinatario') || ch.includes('comprador') || ch.includes('razon social') || ch.includes('titular')) score += 20;
    else if (ch === 'nombre' || ch === 'name') score += 10;
    else if (ch.includes('nombre') || ch.includes('name')) score += 5;

    // Penalizaciones si es nombre de producto, transporte, línea o vendedor
    if (ch.includes('linea') || ch.includes('envio') || ch.includes('producto') || ch.includes('vendedor') || ch.includes('deposito')) score -= 15;
    if (ch.includes('telefono') || ch.includes('contacto') || ch.includes('remito') || ch.includes('factura') || ch.includes('direccion') || ch.includes('fecha')) score -= 25;

    return score;
  };

  // Función para puntuar candidatos a Teléfono / WhatsApp
  const scorePhone = (h: string): number => {
    const ch = clean(h);
    let score = 0;
    if (ch.includes('whatsapp') || ch.includes('celular') || ch.includes('movil') || ch.includes('mobile')) score += 30;
    else if (ch.includes('telefono') || ch.includes('phone') || ch.includes('tel')) score += 25;
    else if (ch.includes('contacto entrega') || ch.includes('contacto')) score += 20;
    else if (ch.includes('wa')) score += 15;

    // Penalizaciones
    if (ch.includes('factura') && !ch.includes('contacto')) score -= 10;
    if (ch.includes('direccion') || ch.includes('remito') || ch.includes('fecha')) score -= 25;

    return score;
  };

  // Función para puntuar candidatos a Pedido / Remito / Factura / Orden
  const scoreOrder = (h: string): number => {
    const ch = clean(h);
    let score = 0;
    // Términos comunes en logística, distribución y comercio
    if (ch.includes('nro de remito') || ch.includes('nro remito') || ch.includes('remito')) score += 30;
    else if (ch.includes('nro de pedido') || ch.includes('nro pedido') || ch.includes('nro_pedido') || ch.includes('id_pedido')) score += 28;
    else if (ch.includes('nro factura') || ch.includes('nro de factura') || ch.includes('factura')) score += 26;
    else if (ch.includes('pedido') || ch.includes('orden') || ch.includes('order') || ch.includes('ticket')) score += 25;
    else if (ch.includes('guia') || ch.includes('comprobante') || ch.includes('despacho') || ch.includes('tracking') || ch.includes('albaran')) score += 20;
    else if (ch.includes('paquete') || ch.includes('item') || ch.includes('producto') || ch.includes('detalle')) score += 10;

    // Penalizaciones
    if (ch.includes('cliente') || ch.includes('destinatario') || ch.includes('contacto') || ch.includes('telefono') || ch.includes('vendedor') || ch.includes('direccion')) score -= 25;

    return score;
  };

  // Calcular puntajes para cada encabezado
  const scored = headers.map((h) => ({
    header: h,
    nameSort: scoreName(h),
    phoneSort: scorePhone(h),
    orderSort: scoreOrder(h),
  }));

  const mapping: ColumnMapping = {
    nombreCol: '',
    telefonoCol: '',
    pedidoCol: '',
  };

  // 1. Asignar Teléfono (el más inequívoco)
  const bestPhone = [...scored].sort((a, b) => b.phoneSort - a.phoneSort)[0];
  if (bestPhone && bestPhone.phoneSort > 0) {
    mapping.telefonoCol = bestPhone.header;
  }

  // 2. Asignar Nombre (evitando la columna de teléfono)
  const nameCandidates = scored
    .filter((s) => s.header !== mapping.telefonoCol)
    .sort((a, b) => b.nameSort - a.nameSort);
  if (nameCandidates[0] && nameCandidates[0].nameSort > 0) {
    mapping.nombreCol = nameCandidates[0].header;
  }

  // 3. Asignar Pedido (evitando teléfono y nombre)
  const orderCandidates = scored
    .filter((s) => s.header !== mapping.telefonoCol && s.header !== mapping.nombreCol)
    .sort((a, b) => b.orderSort - a.orderSort);
  if (orderCandidates[0] && orderCandidates[0].orderSort > 0) {
    mapping.pedidoCol = orderCandidates[0].header;
  }

  // Fallbacks garantizando que NUNCA se repita la misma columna para dos campos distintos
  const unassigned = headers.filter(
    (h) => h !== mapping.nombreCol && h !== mapping.telefonoCol && h !== mapping.pedidoCol
  );

  if (!mapping.nombreCol) {
    mapping.nombreCol = unassigned.shift() || headers[0] || '';
  }
  if (!mapping.telefonoCol) {
    mapping.telefonoCol = unassigned.shift() || headers[1] || '';
  }
  if (!mapping.pedidoCol) {
    mapping.pedidoCol = unassigned.shift() || headers[2] || '';
  }

  return mapping;
}

function normalizeHeaderKey(key: string): string {
  return key
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeGroupText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function appendUniqueValue(target: string[], rawValue?: string) {
  const val = (rawValue || '').trim();
  if (!val) return;
  if (!target.includes(val)) {
    target.push(val);
  }
}

export function extractFacturasFromRecord(extra?: Record<string, string>): string[] {
  const result: string[] = [];
  if (!extra) return result;

  const entries = Object.entries(extra);

  // 1. Coincidencia exacta preferida para número de factura
  for (const [key, val] of entries) {
    const norm = normalizeHeaderKey(key);
    if (
      (norm === 'nro factura' ||
        norm === 'nro de factura' ||
        norm === 'numero factura' ||
        norm === 'numero de factura' ||
        norm === 'n factura' ||
        norm === 'factura' ||
        norm === 'comprobante') &&
      val &&
      String(val).trim()
    ) {
      appendUniqueValue(result, String(val));
    }
  }

  if (result.length > 0) return result;

  // 2. Coincidencia parcial excluyendo campos de dirección/fecha/importe
  for (const [key, val] of entries) {
    const norm = normalizeHeaderKey(key);
    if (
      (norm.includes('factura') || norm.includes('comprobante')) &&
      !norm.includes('dir') &&
      !norm.includes('fecha') &&
      !norm.includes('monto') &&
      !norm.includes('total') &&
      !norm.includes('tipo') &&
      !norm.includes('importe') &&
      val &&
      String(val).trim()
    ) {
      appendUniqueValue(result, String(val));
    }
  }

  return result;
}

function extractRemitosAndFacturasFromRow(
  cleanPedido: string,
  pedidoCol: string,
  extra?: Record<string, string>
): { remitos: string[]; facturas: string[] } {
  const remitos: string[] = [];
  const facturas = extractFacturasFromRecord(extra);
  const normPedidoCol = normalizeHeaderKey(pedidoCol || '');
  const isPedidoColFactura = normPedidoCol.includes('factura') && !normPedidoCol.includes('remito');

  if (isPedidoColFactura) {
    if (cleanPedido) {
      appendUniqueValue(facturas, cleanPedido);
    }
    if (extra) {
      for (const [key, val] of Object.entries(extra)) {
        const norm = normalizeHeaderKey(key);
        if (
          norm.includes('remito') &&
          !norm.includes('fecha') &&
          !norm.includes('dir') &&
          val &&
          String(val).trim()
        ) {
          appendUniqueValue(remitos, String(val));
        }
      }
    }
  } else {
    if (cleanPedido) {
      appendUniqueValue(remitos, cleanPedido);
    } else if (extra) {
      for (const [key, val] of Object.entries(extra)) {
        const norm = normalizeHeaderKey(key);
        if (
          norm.includes('remito') &&
          !norm.includes('fecha') &&
          !norm.includes('dir') &&
          val &&
          String(val).trim()
        ) {
          appendUniqueValue(remitos, String(val));
        }
      }
    }
  }

  return { remitos, facturas };
}

function mergeDatosExtraRecords(
  records: Array<Record<string, string> | undefined>
): Record<string, string> {
  const valueMap = new Map<string, string[]>();

  for (const rec of records) {
    if (!rec) continue;
    for (const [key, rawVal] of Object.entries(rec)) {
      const val = String(rawVal ?? '').trim();
      if (!valueMap.has(key)) {
        valueMap.set(key, []);
      }
      if (val) {
        const list = valueMap.get(key)!;
        if (!list.includes(val)) {
          list.push(val);
        }
      }
    }
  }

  const merged: Record<string, string> = {};
  for (const [key, vals] of valueMap.entries()) {
    merged[key] = vals.join(', ');
  }
  return merged;
}

function buildContactGroupKey(contact: Contact): string | null {
  const nameKey = normalizeGroupText(contact.nombre || '');
  const digitsFormatted = (contact.telefonoFormateado || '').replace(/\D/g, '');
  const digitsRaw = (contact.telefono || '').replace(/\D/g, '');
  const rawPhoneTrimmed = normalizeGroupText(contact.telefono || '');
  const phoneKey = digitsFormatted || digitsRaw || rawPhoneTrimmed;

  // No fusionar registros sin nombre o sin teléfono identificable
  if (!nameKey || !phoneKey) {
    return null;
  }

  const empresaKey = contact.empresa
    ? normalizeGroupText(contact.empresa)
    : '__sin_empresa__';

  return `${nameKey}||${phoneKey}||${empresaKey}`;
}

/**
 * Agrupa contactos dentro de una misma planilla/archivo importado cuando coinciden
 * nombre de cliente, teléfono normalizado y empresa, consolidando sus remitos y facturas.
 */
export function groupParsedContacts(contacts: Contact[]): Contact[] {
  interface GroupAccumulator {
    base: Contact;
    remitos: string[];
    facturas: string[];
    extraList: Array<Record<string, string> | undefined>;
    sourceRows: Record<string, string>[];
    origins: string[];
    rowCount: number;
  }

  const orderedItems: Array<
    { kind: 'single'; contact: Contact } | { kind: 'group'; group: GroupAccumulator }
  > = [];
  const groupByKey = new Map<string, GroupAccumulator>();

  for (const c of contacts) {
    const initialRemitos = c.remitos && c.remitos.length > 0 ? [...c.remitos] : [];
    const initialFacturas = c.facturas && c.facturas.length > 0 ? [...c.facturas] : [];

    if (initialRemitos.length === 0 && c.pedido) {
      appendUniqueValue(initialRemitos, c.pedido);
    }
    if (initialFacturas.length === 0 && c.datosExtra) {
      for (const f of extractFacturasFromRecord(c.datosExtra)) {
        appendUniqueValue(initialFacturas, f);
      }
    }

    const rowCountIncrement = c.groupedRowCount && c.groupedRowCount > 1 ? c.groupedRowCount : 1;
    const rowsFromContact =
      c.groupedRows && c.groupedRows.length > 0
        ? c.groupedRows
        : c.datosExtra
        ? [c.datosExtra]
        : [];

    const groupKey = buildContactGroupKey(c);

    if (!groupKey) {
      orderedItems.push({
        kind: 'single',
        contact: {
          ...c,
          remitos: initialRemitos.length > 0 ? initialRemitos : undefined,
          facturas: initialFacturas.length > 0 ? initialFacturas : undefined,
          pedido:
            initialRemitos.length > 0
              ? initialRemitos.join(', ')
              : initialFacturas.join(', ') || c.pedido,
        },
      });
      continue;
    }

    const existing = groupByKey.get(groupKey);
    if (!existing) {
      const acc: GroupAccumulator = {
        base: c,
        remitos: initialRemitos,
        facturas: initialFacturas,
        extraList: [c.datosExtra],
        sourceRows: [...rowsFromContact],
        origins: c.origenArchivo ? [c.origenArchivo] : [],
        rowCount: rowCountIncrement,
      };
      groupByKey.set(groupKey, acc);
      orderedItems.push({ kind: 'group', group: acc });
    } else {
      for (const r of initialRemitos) appendUniqueValue(existing.remitos, r);
      for (const f of initialFacturas) appendUniqueValue(existing.facturas, f);
      existing.extraList.push(c.datosExtra);
      existing.sourceRows.push(...rowsFromContact);
      if (c.origenArchivo && !existing.origins.includes(c.origenArchivo)) {
        existing.origins.push(c.origenArchivo);
      }
      existing.rowCount += rowCountIncrement;
      if (!existing.base.empresaPrefix && c.empresaPrefix) {
        existing.base = { ...existing.base, empresaPrefix: c.empresaPrefix };
      }
    }
  }

  return orderedItems.map((item) => {
    if (item.kind === 'single') {
      return item.contact;
    }

    const { group } = item;
    const mergedExtra =
      group.extraList.length > 1
        ? mergeDatosExtraRecords(group.extraList)
        : group.base.datosExtra;

    const finalPedido =
      group.remitos.length > 0
        ? group.remitos.join(', ')
        : group.facturas.length > 0
        ? group.facturas.join(', ')
        : group.base.pedido;

    return {
      ...group.base,
      pedido: finalPedido,
      remitos: group.remitos.length > 0 ? group.remitos : undefined,
      facturas: group.facturas.length > 0 ? group.facturas : undefined,
      groupedRowCount: group.rowCount > 1 ? group.rowCount : undefined,
      groupedRows: group.rowCount > 1 && group.sourceRows.length > 1 ? group.sourceRows : undefined,
      datosExtra: mergedExtra,
      origenArchivo:
        group.origins.length > 0 ? group.origins.join(' · ') : group.base.origenArchivo,
    };
  });
}

/**
 * Recalcula un contacto (individual o agrupado) cuando el usuario cambia el mapeo de columnas
 */
export function recomputeContactWithMapping(
  contact: Contact,
  newMapping: ColumnMapping,
  defaultCountryCode = 'auto'
): Contact {
  const rows =
    contact.groupedRows && contact.groupedRows.length > 1
      ? contact.groupedRows
      : contact.datosExtra
      ? [contact.datosExtra]
      : null;

  if (!rows) return contact;

  const remitos: string[] = [];
  const facturas: string[] = [];
  let detectedEmpresa = contact.empresa;
  let detectedPrefix = contact.empresaPrefix;

  const firstRow = rows[0];
  const newNombre =
    newMapping.nombreCol && firstRow[newMapping.nombreCol] !== undefined
      ? String(firstRow[newMapping.nombreCol]).trim()
      : contact.nombre;
  const newTel =
    newMapping.telefonoCol && firstRow[newMapping.telefonoCol] !== undefined
      ? String(firstRow[newMapping.telefonoCol]).trim()
      : contact.telefono;

  for (const row of rows) {
    const rawPed =
      newMapping.pedidoCol && row[newMapping.pedidoCol] !== undefined
        ? String(row[newMapping.pedidoCol]).trim()
        : '';
    const extracted = extractRemitosAndFacturasFromRow(rawPed, newMapping.pedidoCol, row);
    for (const r of extracted.remitos) appendUniqueValue(remitos, r);
    for (const f of extracted.facturas) appendUniqueValue(facturas, f);

    if (!detectedEmpresa) {
      const empRes = detectEmpresaFromRemito(rawPed || contact.pedido, row);
      if (empRes.empresa) {
        detectedEmpresa = empRes.empresa;
        detectedPrefix = empRes.matchedPrefix;
      }
    }
  }

  const phoneRes = sanitizeAndFormatPhone(newTel, defaultCountryCode);
  const finalPedido =
    remitos.length > 0
      ? remitos.join(', ')
      : facturas.length > 0
      ? facturas.join(', ')
      : contact.pedido;

  if (!detectedEmpresa) {
    const empRes = detectEmpresaFromRemito(finalPedido, contact.datosExtra);
    detectedEmpresa = empRes.empresa;
    detectedPrefix = empRes.matchedPrefix;
  }

  return {
    ...contact,
    nombre: newNombre,
    telefono: newTel,
    telefonoFormateado: phoneRes.formatted,
    telefonoValido: phoneRes.isValid,
    telefonoError: phoneRes.error,
    paisDetectado: phoneRes.country,
    pedido: finalPedido,
    remitos: remitos.length > 0 ? remitos : undefined,
    facturas: facturas.length > 0 ? facturas : undefined,
    empresa: detectedEmpresa,
    empresaPrefix: detectedPrefix,
  };
}

/**
 * Procesa texto CSV y devuelve contactos agrupados por cliente + teléfono + empresa
 */
export function parseCSVData(
  csvText: string,
  defaultCountryCode = 'auto',
  overrideMapping?: Partial<ColumnMapping>,
  sourceName?: string
): ParseCSVResult {
  const errors: string[] = [];
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  if (parsed.errors && parsed.errors.length > 0) {
    parsed.errors.slice(0, 3).forEach((err) => errors.push(`Línea ${err.row}: ${err.message}`));
  }

  const rawRows = parsed.data || [];
  const headers = parsed.meta.fields ? parsed.meta.fields.filter(Boolean) : [];

  if (headers.length === 0) {
    return {
      headers: [],
      contacts: [],
      detectedMapping: { nombreCol: '', telefonoCol: '', pedidoCol: '' },
      errors: ['No se detectaron columnas en el archivo CSV.'],
      rawRows: [],
    };
  }

  const detectedMapping = {
    ...autoDetectColumns(headers),
    ...overrideMapping,
  };

  const rowContacts: Contact[] = rawRows.map((row, index) => {
    const nombre = detectedMapping.nombreCol ? row[detectedMapping.nombreCol] || '' : '';
    const rawTelefono = detectedMapping.telefonoCol ? row[detectedMapping.telefonoCol] || '' : '';
    const pedido = detectedMapping.pedidoCol ? row[detectedMapping.pedidoCol] || '' : '';

    const phoneResult = sanitizeAndFormatPhone(rawTelefono, defaultCountryCode);

    // Guardar todas las columnas del CSV para usarlas en plantillas
    const extra: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      extra[k] = String(v ?? '').trim();
    }

    const cleanPedido = String(pedido).trim();
    const { remitos, facturas } = extractRemitosAndFacturasFromRow(
      cleanPedido,
      detectedMapping.pedidoCol,
      extra
    );
    const empresaResult = detectEmpresaFromRemito(cleanPedido, extra);
    const resolvedPedido =
      remitos.length > 0
        ? remitos.join(', ')
        : facturas.length > 0
        ? facturas.join(', ')
        : cleanPedido;

    return {
      id: `contact-${Date.now()}-${index}-${Math.random().toString(36).substring(2, 7)}`,
      nombre: String(nombre).trim(),
      telefono: String(rawTelefono).trim(),
      telefonoFormateado: phoneResult.formatted,
      telefonoValido: phoneResult.isValid,
      telefonoError: phoneResult.error,
      pedido: resolvedPedido,
      remitos: remitos.length > 0 ? remitos : undefined,
      facturas: facturas.length > 0 ? facturas : undefined,
      empresa: empresaResult.empresa,
      empresaPrefix: empresaResult.matchedPrefix,
      estado: 'Pendiente',
      paisDetectado: phoneResult.country,
      datosExtra: extra,
      origenArchivo: sourceName,
    };
  });

  const contacts = groupParsedContacts(rowContacts);

  return {
    headers,
    contacts,
    detectedMapping,
    errors,
    rawRows,
  };
}
