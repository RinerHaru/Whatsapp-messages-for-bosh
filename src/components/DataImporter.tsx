import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  Check,
  Layers,
} from 'lucide-react';
import { ColumnMapping, Contact, ImportStats } from '../types';
import { groupParsedContacts, parseCSVData } from '../utils/csvParser';
import { fetchSpreadsheetData, convertExcelToCSV } from '../utils/excelParser';

interface DataImporterProps {
  id?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onImportSuccess: (
    contacts: Contact[],
    headers: string[],
    mapping: ColumnMapping,
    rawText?: string,
    mode?: 'append' | 'replace'
  ) => ImportStats | void;
  defaultCountryCode: string;
  onCountryCodeChange: (code: string) => void;
  headers: string[];
  currentMapping: ColumnMapping;
  onMappingChange: (mapping: ColumnMapping) => void;
  rawCsvText: string;
  importMode: 'append' | 'replace';
  onImportModeChange: (mode: 'append' | 'replace') => void;
  totalContactsCount: number;
  onClearContacts: () => void;
  onOpenAddContact?: () => void;
}

export const DataImporter: React.FC<DataImporterProps> = ({
  id,
  isExpanded: controlledExpanded,
  onToggleExpand,
  onImportSuccess,
  defaultCountryCode,
  headers,
  currentMapping,
  onMappingChange,
  importMode,
  onImportModeChange,
  totalContactsCount,
  onClearContacts,
  onOpenAddContact,
}) => {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const toggleExpanded = onToggleExpand || (() => setInternalExpanded((prev) => !prev));

  const [dragOver, setDragOver] = useState(false);
  const [sheetUrl, setSheetUrl] = useState('');
  const [isLoadingUrl, setIsLoadingUrl] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);

  const [excelBuffer, setExcelBuffer] = useState<ArrayBuffer | null>(null);
  const [excelSheetNames, setExcelSheetNames] = useState<string[]>([]);
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [currentSourceName, setCurrentSourceName] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const processRawText = (
    text: string,
    sourceName = 'Planilla',
    modeOverride?: 'append' | 'replace'
  ) => {
    try {
      const result = parseCSVData(text, defaultCountryCode, undefined, sourceName);

      if (result.contacts.length === 0) {
        setErrorMessage('No se encontraron registros válidos en el archivo.');
        return;
      }

      const stats = onImportSuccess(
        result.contacts,
        result.headers,
        result.detectedMapping,
        text,
        modeOverride
      );

      if (stats) {
        if (stats.wasSampleReplaced) {
          setSuccessInfo(`${stats.addedCount} contactos cargados desde ${sourceName}.`);
        } else if (importMode === 'replace' && !modeOverride) {
          setSuccessInfo(`Lista reemplazada con ${stats.addedCount} contactos.`);
        } else {
          const dupNote =
            stats.duplicateCount > 0 ? ` (${stats.duplicateCount} duplicados omitidos)` : '';
          setSuccessInfo(
            `${stats.addedCount} añadidos desde ${sourceName} · Total: ${stats.totalCount}${dupNote}`
          );
        }
      } else {
        setSuccessInfo(`${result.contacts.length} contactos cargados.`);
      }
    } catch (err: any) {
      setErrorMessage(`Error al procesar: ${err.message || err}`);
    }
  };

  const MAX_UPLOAD_SIZE_BYTES = 15 * 1024 * 1024;

  const handleFilesUpload = async (fileList: FileList | File[]) => {
    setErrorMessage(null);
    setSuccessInfo(null);

    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (files.length === 1) {
      const file = files[0];
      const lowerName = file.name.toLowerCase();
      const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
      const isCsv = lowerName.endsWith('.csv') || file.type === 'text/csv';

      if (!isExcel && !isCsv) {
        setErrorMessage('Formato admitido: .xlsx, .xls o .csv');
        return;
      }

      if (file.size > MAX_UPLOAD_SIZE_BYTES) {
        setErrorMessage('El archivo supera el límite de 15 MB.');
        return;
      }

      try {
        if (isExcel) {
          const arrayBuffer = await file.arrayBuffer();
          const { csvText, sheetNames, activeSheet: firstSheet } = convertExcelToCSV(
            arrayBuffer,
            0
          );
          setExcelBuffer(arrayBuffer);
          setExcelSheetNames(sheetNames);
          setActiveSheet(firstSheet);
          setCurrentSourceName(file.name);
          processRawText(csvText, `${file.name} (${firstSheet})`);
        } else {
          const text = await file.text();
          if (!text.trim()) {
            setErrorMessage('El archivo CSV está vacío.');
            return;
          }
          setExcelBuffer(null);
          setExcelSheetNames([]);
          setActiveSheet('');
          setCurrentSourceName(file.name);
          processRawText(text, file.name);
        }
      } catch (err: any) {
        setErrorMessage(`Error al leer el archivo: ${err.message || err}`);
      }
      return;
    }

    let totalAdded = 0;
    let totalDuplicates = 0;
    let successfulFiles = 0;
    let skippedOversized = 0;

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
      const isCsv = lowerName.endsWith('.csv') || file.type === 'text/csv';

      if (!isExcel && !isCsv) continue;
      if (file.size > MAX_UPLOAD_SIZE_BYTES) {
        skippedOversized++;
        continue;
      }

      try {
        let csv = '';
        if (isExcel) {
          const buf = await file.arrayBuffer();
          const converted = convertExcelToCSV(buf, 0);
          csv = converted.csvText;
        } else {
          csv = await file.text();
        }

        const parsed = parseCSVData(csv, defaultCountryCode, undefined, file.name);
        if (parsed.contacts.length > 0) {
          const stats = onImportSuccess(
            parsed.contacts,
            parsed.headers,
            parsed.detectedMapping,
            csv,
            'append'
          );
          totalAdded += stats?.addedCount ?? parsed.contacts.length;
          totalDuplicates += stats?.duplicateCount ?? 0;
          successfulFiles++;
        }
      } catch {
        // Ignorar archivo inválido
      }
    }

    if (successfulFiles > 0) {
      setSuccessInfo(
        `${successfulFiles} archivos procesados · ${totalAdded} añadidos` +
          (totalDuplicates > 0 ? ` (${totalDuplicates} duplicados omitidos)` : '') +
          (skippedOversized > 0 ? ` (${skippedOversized} omitidos por tamaño)` : '')
      );
    } else if (skippedOversized > 0) {
      setErrorMessage('Los archivos superan el límite de 15 MB.');
    } else {
      setErrorMessage('No se pudieron procesar los archivos seleccionados.');
    }
  };

  const handleFetchSpreadsheetUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessInfo(null);

    const trimmedUrl = sheetUrl.trim();
    if (!trimmedUrl) {
      setErrorMessage('Ingresa la URL de Google Sheets, OneDrive, SharePoint o Dropbox.');
      return;
    }

    if (!trimmedUrl.toLowerCase().startsWith('https://')) {
      setErrorMessage('La URL debe comenzar con https://');
      return;
    }

    setIsLoadingUrl(true);

    try {
      const fetched = await fetchSpreadsheetData(trimmedUrl);

      if (fetched.isBinary) {
        const arrayBuffer = fetched.data as ArrayBuffer;
        const { csvText, sheetNames, activeSheet: firstSheet } = convertExcelToCSV(
          arrayBuffer,
          0
        );
        setExcelBuffer(arrayBuffer);
        setExcelSheetNames(sheetNames);
        setActiveSheet(firstSheet);
        setCurrentSourceName(fetched.filenameSuggestion);
        processRawText(csvText, `${fetched.filenameSuggestion} (${firstSheet})`);
      } else {
        const text = fetched.data as string;
        if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
          throw new Error(
            'El enlace requiere inicio de sesión o no es público (modo Lector).'
          );
        }
        setExcelBuffer(null);
        setExcelSheetNames([]);
        setActiveSheet('');
        setCurrentSourceName(fetched.filenameSuggestion);
        processRawText(text, fetched.filenameSuggestion);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'No se pudo descargar la planilla desde el enlace.');
    } finally {
      setIsLoadingUrl(false);
    }
  };

  const handleSwitchSheet = (newSheetName: string) => {
    if (!excelBuffer) return;
    try {
      const { csvText, activeSheet: sheetSelected } = convertExcelToCSV(
        excelBuffer,
        newSheetName
      );
      setActiveSheet(sheetSelected);
      processRawText(csvText, `${currentSourceName} (${sheetSelected})`);
    } catch (err: any) {
      setErrorMessage(`Error al cambiar de hoja: ${err.message || err}`);
    }
  };

  const handleLoadAllSheets = () => {
    if (!excelBuffer || excelSheetNames.length === 0) return;
    try {
      const allContacts: Contact[] = [];
      const allHeadersSet = new Set<string>();
      let detectedMap = currentMapping;

      for (const sheet of excelSheetNames) {
        const { csvText } = convertExcelToCSV(excelBuffer, sheet);
        const parsed = parseCSVData(
          csvText,
          defaultCountryCode,
          undefined,
          `${currentSourceName} [${sheet}]`
        );
        if (parsed.contacts.length > 0) {
          allContacts.push(...parsed.contacts);
          parsed.headers.forEach((h) => allHeadersSet.add(h));
          if (!detectedMap.nombreCol && parsed.detectedMapping.nombreCol) {
            detectedMap = parsed.detectedMapping;
          }
        }
      }

      if (allContacts.length === 0) {
        setErrorMessage('No se encontraron registros en las hojas del archivo.');
        return;
      }

      const mergedHeaders = Array.from(allHeadersSet);
      const groupedContacts = groupParsedContacts(allContacts);
      const stats = onImportSuccess(groupedContacts, mergedHeaders, detectedMap, undefined, 'append');

      setSuccessInfo(
        `${excelSheetNames.length} hojas importadas · ${stats?.addedCount ?? groupedContacts.length} contactos añadidos`
      );
    } catch (err: any) {
      setErrorMessage(`Error al procesar las hojas: ${err.message || err}`);
    }
  };

  const handleColumnChange = (field: keyof ColumnMapping, newCol: string) => {
    onMappingChange({ ...currentMapping, [field]: newCol });
  };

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
            Importar planilla
          </h2>
          <span className="text-xs text-neutral-500 truncate">
            Excel, CSV o enlace en línea
            {currentSourceName ? ` · ${currentSourceName}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {onOpenAddContact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAddContact();
              }}
              className="px-2.5 py-1 text-xs font-medium text-neutral-700 hover:text-neutral-900 border border-neutral-200 hover:bg-neutral-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Agregar manual
            </button>
          )}
          <span className="text-neutral-400">
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </div>
      </div>

      {isExpanded && (
        <div className="px-5 pb-5 pt-4 border-t border-neutral-200 space-y-5 text-xs">
          {/* Modo y acciones de lista */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-0.5 bg-neutral-100 rounded-md">
              <button
                type="button"
                onClick={() => onImportModeChange('append')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  importMode === 'append'
                    ? 'bg-white text-neutral-900 shadow-2xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                Añadir a la lista
              </button>
              <button
                type="button"
                onClick={() => onImportModeChange('replace')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  importMode === 'replace'
                    ? 'bg-white text-neutral-900 shadow-2xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                Reemplazar lista
              </button>
            </div>

            {totalContactsCount > 0 && (
              <button
                type="button"
                onClick={onClearContacts}
                className="text-xs font-medium text-neutral-500 hover:text-[#E20015] transition-colors cursor-pointer"
              >
                Vaciar lista ({totalContactsCount})
              </button>
            )}
          </div>

          {/* Carga local y enlace */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleFilesUpload(e.dataTransfer.files);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border border-dashed rounded-md p-5 text-center cursor-pointer transition-colors flex flex-col items-center justify-center min-h-[116px] ${
                dragOver
                  ? 'border-[#0057D9] bg-[#0057D9]/5 text-neutral-900'
                  : 'border-neutral-300 hover:border-neutral-400 hover:bg-neutral-50/70 text-neutral-600'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleFilesUpload(e.target.files);
                  }
                }}
              />
              <UploadCloud className="w-5 h-5 text-neutral-400 mb-2" />
              <span className="text-xs font-semibold text-neutral-800">
                Subir archivos .xlsx, .xls o .csv
              </span>
              <span className="text-[11px] text-neutral-400 mt-0.5">
                Arrastra o haz clic para seleccionar
              </span>
            </div>

            <form
              onSubmit={handleFetchSpreadsheetUrl}
              className="border border-neutral-200 rounded-md p-5 flex flex-col justify-between gap-3 bg-neutral-50/40"
            >
              <div>
                <label
                  htmlFor="sheets-url-input"
                  className="block text-xs font-semibold text-neutral-800"
                >
                  Enlace de Google Sheets, OneDrive o SharePoint
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  id="sheets-url-input"
                  type="url"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="flex-1 text-xs px-3 py-2 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 focus:border-[#0057D9] text-neutral-900"
                />
                <button
                  type="submit"
                  disabled={isLoadingUrl}
                  className="px-4 py-2 bg-[#111827] hover:bg-neutral-800 text-white rounded-md text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {isLoadingUrl ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Cargando</span>
                    </>
                  ) : (
                    <span>Importar</span>
                  )}
                </button>
              </div>
            </form>
          </div>

          {errorMessage && (
            <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#E20015]" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successInfo && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successInfo}</span>
            </div>
          )}

          {excelSheetNames.length > 1 && (
            <div className="pt-3 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-neutral-700 font-medium">
                <Layers className="w-4 h-4 text-[#0057D9]" />
                <span>Hojas del archivo ({excelSheetNames.length})</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={activeSheet}
                  onChange={(e) => handleSwitchSheet(e.target.value)}
                  className="text-xs font-medium px-2.5 py-1.5 bg-white text-neutral-900 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25"
                >
                  {excelSheetNames.map((sheet) => (
                    <option key={sheet} value={sheet}>
                      {sheet}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleLoadAllSheets}
                  className="px-3 py-1.5 bg-[#0057D9] hover:bg-[#0046B3] text-white rounded-md text-xs font-medium transition-colors cursor-pointer"
                >
                  Cargar todas
                </button>
              </div>
            </div>
          )}

          {headers.length > 0 && (
            <div className="pt-3 border-t border-neutral-200">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Columna Nombre
                  </label>
                  <select
                    value={currentMapping.nombreCol}
                    onChange={(e) => handleColumnChange('nombreCol', e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25"
                  >
                    {headers.map((h) => (
                      <option key={`name-${h}`} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Columna Teléfono
                  </label>
                  <select
                    value={currentMapping.telefonoCol}
                    onChange={(e) => handleColumnChange('telefonoCol', e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25"
                  >
                    {headers.map((h) => (
                      <option key={`tel-${h}`} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Columna Remito / Pedido
                  </label>
                  <select
                    value={currentMapping.pedidoCol}
                    onChange={(e) => handleColumnChange('pedidoCol', e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25"
                  >
                    {headers.map((h) => (
                      <option key={`ord-${h}`} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
