import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  BarChartHorizontal,
  PieChart,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  RotateCcw,
  Check,
} from 'lucide-react';
import {
  Contact,
  DashboardChartType,
  DashboardCompanyScope,
  DashboardDatasetKey,
  DashboardMetricId,
  DashboardPreferences,
  TeamsDispatchInfo,
} from '../types';
import { extractVendedorFromContact } from '../utils/teamsWebhookClient';
import { ContactTableFilter } from './ContactsTable';

export const DEFAULT_DASHBOARD_PREFS: DashboardPreferences = {
  selectedDataset: 'status',
  chartType: 'bar',
  companyScope: 'all',
  sellerScope: 'all',
  visibleMetrics: [
    'total',
    'sent',
    'notSent',
    'pending',
    'topReason',
    'topSellerSent',
    'topSellerNotSent',
    'successRate',
  ],
};

const METRIC_DEFINITIONS: Array<{
  id: DashboardMetricId;
  label: string;
}> = [
  { id: 'total', label: 'Remitos ingresados' },
  { id: 'sent', label: 'Clientes avisados' },
  { id: 'notSent', label: 'No enviados' },
  { id: 'pending', label: 'Pendientes' },
  { id: 'invalid', label: 'Tel. inválidos' },
  { id: 'successRate', label: 'Tasa de aviso' },
  { id: 'topReason', label: 'Motivo principal' },
  { id: 'teamsSent', label: 'Avisos Teams' },
  { id: 'sellersCount', label: 'Vendedores activos' },
  { id: 'topSellerSent', label: 'Mayor envío (vendedor)' },
  { id: 'topSellerNotSent', label: 'Más no enviados (vendedor)' },
];

const DATASET_OPTIONS: Array<{ key: DashboardDatasetKey; label: string }> = [
  { key: 'status', label: 'Estado remitos' },
  { key: 'reasons', label: 'Motivos no envío' },
  { key: 'sellers', label: 'Por vendedor' },
  { key: 'sellerNotSent', label: 'No env. vendedor' },
  { key: 'company', label: 'Empresas' },
  { key: 'timeline', label: 'Por hora' },
  { key: 'teams', label: 'Teams' },
];

const CHART_TYPE_OPTIONS: Array<{
  key: DashboardChartType;
  label: string;
  icon: React.ReactNode;
}> = [
  { key: 'bar', label: 'Barras', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  {
    key: 'horizontalBar',
    label: 'Ranking',
    icon: <BarChartHorizontal className="w-3.5 h-3.5" />,
  },
  { key: 'donut', label: 'Circular', icon: <PieChart className="w-3.5 h-3.5" /> },
  { key: 'area', label: 'Área', icon: <TrendingUp className="w-3.5 h-3.5" /> },
];

interface ChartDatum {
  id: string;
  label: string;
  shortLabel: string;
  value: number;
  color: string;
  detail: string;
  filterKey?: ContactTableFilter;
  sellerName?: string;
}

interface SellerStat {
  name: string;
  total: number;
  sent: number;
  pending: number;
  notSent: number;
  invalid: number;
  successRate: number;
  sortedReasons: Array<{ label: string; count: number; remitos: string[] }>;
  topReason: string | null;
}

interface InteractiveDashboardProps {
  id?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  contacts: Contact[];
  teamsStatuses: Record<string, TeamsDispatchInfo>;
  prefs: DashboardPreferences;
  onChangePrefs: (next: DashboardPreferences) => void;
  onFilterTable?: (filter: ContactTableFilter) => void;
}

function parseHourFromTimestamp(raw?: string): number | null {
  if (!raw) return null;
  const match = raw.match(/(\d{1,2}):\d{2}/);
  if (!match) return null;
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  return hour;
}

export const InteractiveDashboard: React.FC<InteractiveDashboardProps> = ({
  id,
  isExpanded: controlledExpanded,
  onToggleExpand,
  contacts,
  teamsStatuses,
  prefs,
  onChangePrefs,
  onFilterTable,
}) => {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded =
    controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const toggleExpanded =
    onToggleExpand || (() => setInternalExpanded((prev) => !prev));

  const [isCustomizing, setIsCustomizing] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const safePrefs: DashboardPreferences = {
    selectedDataset: prefs?.selectedDataset || DEFAULT_DASHBOARD_PREFS.selectedDataset,
    chartType: prefs?.chartType || DEFAULT_DASHBOARD_PREFS.chartType,
    companyScope: prefs?.companyScope || DEFAULT_DASHBOARD_PREFS.companyScope,
    sellerScope: prefs?.sellerScope || 'all',
    visibleMetrics:
      Array.isArray(prefs?.visibleMetrics) && prefs.visibleMetrics.length > 0
        ? prefs.visibleMetrics
        : DEFAULT_DASHBOARD_PREFS.visibleMetrics,
  };

  const companyFilteredContacts = useMemo(() => {
    if (safePrefs.companyScope === 'all') return contacts;
    return contacts.filter((c) => c.empresa === safePrefs.companyScope);
  }, [contacts, safePrefs.companyScope]);

  const availableSellers = useMemo(() => {
    const set = new Set<string>();
    for (const c of companyFilteredContacts) {
      const seller = extractVendedorFromContact(c, 'Sin vendedor');
      set.add(seller);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [companyFilteredContacts]);

  const activeSellerScope =
    safePrefs.sellerScope &&
    safePrefs.sellerScope !== 'all' &&
    availableSellers.includes(safePrefs.sellerScope)
      ? safePrefs.sellerScope
      : 'all';

  const scopedContacts = useMemo(() => {
    if (activeSellerScope === 'all') return companyFilteredContacts;
    return companyFilteredContacts.filter(
      (c) => extractVendedorFromContact(c, 'Sin vendedor') === activeSellerScope
    );
  }, [companyFilteredContacts, activeSellerScope]);

  const metrics = useMemo(() => {
    const total = scopedContacts.length;
    const sentContacts = scopedContacts.filter((c) => c.estado === 'Enviado');
    const notSentContacts = scopedContacts.filter((c) => c.estado === 'No enviado');
    const pendingContacts = scopedContacts.filter((c) => c.estado === 'Pendiente');
    const invalidContacts = scopedContacts.filter((c) => !c.telefonoValido);

    const jcCount = scopedContacts.filter((c) => c.empresa === 'Juan Construye').length;
    const boschCount = scopedContacts.filter((c) => c.empresa === 'Bosch & Cia').length;
    const successRate = total > 0 ? Math.round((sentContacts.length / total) * 100) : 0;

    let teamsSentCount = 0;
    let teamsErrorCount = 0;
    for (const c of scopedContacts) {
      const ts = teamsStatuses[c.id];
      if (ts?.status === 'sent') teamsSentCount++;
      else if (ts?.status === 'error') teamsErrorCount++;
    }

    const reasonCounts = new Map<
      string,
      { label: string; count: number; remitos: string[] }
    >();
    for (const c of notSentContacts) {
      const label = (c.motivoNoEnvio || 'Sin motivo especificado').trim();
      const key = label.toLowerCase();
      const existing = reasonCounts.get(key);
      const remitoLabel = c.pedido || c.nombre || 'Sin remito';
      if (existing) {
        existing.count += 1;
        if (existing.remitos.length < 3) existing.remitos.push(remitoLabel);
      } else {
        reasonCounts.set(key, { label, count: 1, remitos: [remitoLabel] });
      }
    }

    const sortedReasons = Array.from(reasonCounts.values()).sort(
      (a, b) => b.count - a.count
    );

    // Agregación por vendedor (sobre los contactos filtrados por empresa/alcance)
    interface SellerAcc {
      name: string;
      total: number;
      sent: number;
      pending: number;
      notSent: number;
      invalid: number;
      reasons: Map<string, { label: string; count: number; remitos: string[] }>;
    }
    const sellerMap = new Map<string, SellerAcc>();

    for (const c of scopedContacts) {
      const sellerName = extractVendedorFromContact(c, 'Sin vendedor');
      let acc = sellerMap.get(sellerName);
      if (!acc) {
        acc = {
          name: sellerName,
          total: 0,
          sent: 0,
          pending: 0,
          notSent: 0,
          invalid: 0,
          reasons: new Map(),
        };
        sellerMap.set(sellerName, acc);
      }
      acc.total += 1;
      if (c.estado === 'Enviado') acc.sent += 1;
      else if (c.estado === 'No enviado') {
        acc.notSent += 1;
        const rLabel = (c.motivoNoEnvio || 'Sin motivo especificado').trim();
        const rKey = rLabel.toLowerCase();
        const rExisting = acc.reasons.get(rKey);
        const remLabel = c.pedido || c.nombre || 'Sin remito';
        if (rExisting) {
          rExisting.count += 1;
          if (rExisting.remitos.length < 3) rExisting.remitos.push(remLabel);
        } else {
          acc.reasons.set(rKey, { label: rLabel, count: 1, remitos: [remLabel] });
        }
      } else {
        acc.pending += 1;
      }
      if (!c.telefonoValido) acc.invalid += 1;
    }

    const sellerStats: SellerStat[] = Array.from(sellerMap.values())
      .map((acc) => {
        const sReasons = Array.from(acc.reasons.values()).sort(
          (a, b) => b.count - a.count
        );
        return {
          name: acc.name,
          total: acc.total,
          sent: acc.sent,
          pending: acc.pending,
          notSent: acc.notSent,
          invalid: acc.invalid,
          successRate: acc.total > 0 ? Math.round((acc.sent / acc.total) * 100) : 0,
          sortedReasons: sReasons,
          topReason: sReasons[0]?.label || null,
        };
      })
      .sort((a, b) => b.total - a.total || b.sent - a.sent);

    const assignedSellers = sellerStats.filter((s) => s.name !== 'Sin vendedor');
    const sellersPool = assignedSellers.length > 0 ? assignedSellers : sellerStats;

    const topSellerSent =
      [...sellersPool]
        .filter((s) => s.sent > 0)
        .sort((a, b) => b.sent - a.sent || b.successRate - a.successRate)[0] || null;

    const topSellerNotSent =
      [...sellersPool]
        .filter((s) => s.notSent > 0)
        .sort((a, b) => b.notSent - a.notSent)[0] || null;

    const totalDocuments = scopedContacts.reduce((acc, c) => {
      const count = Math.max(
        c.remitos?.length || (c.pedido ? 1 : 0),
        c.facturas?.length || 0,
        1
      );
      return acc + count;
    }, 0);

    return {
      total,
      totalDocuments,
      sent: sentContacts.length,
      notSent: notSentContacts.length,
      pending: pendingContacts.length,
      invalid: invalidContacts.length,
      jcCount,
      boschCount,
      successRate,
      teamsSentCount,
      teamsErrorCount,
      sortedReasons,
      notSentContacts,
      sellerStats,
      activeSellersCount: assignedSellers.length,
      topSellerSent,
      topSellerNotSent,
    };
  }, [scopedContacts, teamsStatuses]);

  const chartData = useMemo<ChartDatum[]>(() => {
    switch (safePrefs.selectedDataset) {
      case 'reasons': {
        const palette = ['#E20015', '#111827', '#0057D9', '#D97706', '#4B5563', '#0D9488'];
        return metrics.sortedReasons.slice(0, 8).map((item, idx) => ({
          id: `reason-${idx}`,
          label: item.label,
          shortLabel:
            item.label.length > 16 ? `${item.label.slice(0, 15)}…` : item.label,
          value: item.count,
          color: palette[idx % palette.length],
          detail: `Remitos: ${item.remitos.join(', ')}${item.count > item.remitos.length ? '…' : ''}`,
          filterKey: 'No enviado',
        }));
      }

      case 'sellers': {
        const palette = ['#0057D9', '#16A34A', '#111827', '#D97706', '#0D9488', '#4B5563'];
        return metrics.sellerStats.slice(0, 8).map((s, idx) => ({
          id: `seller-${idx}`,
          label: s.name,
          shortLabel: s.name.length > 14 ? `${s.name.slice(0, 13)}…` : s.name,
          value: s.sent > 0 ? s.sent : s.total,
          color: palette[idx % palette.length],
          detail: `${s.sent} enviados de ${s.total} (${s.successRate}%) · ${s.pending} pend. · ${s.notSent} no env.${s.topReason ? ` · Motivo: ${s.topReason}` : ''}`,
          sellerName: s.name,
        }));
      }

      case 'sellerNotSent': {
        const palette = ['#E20015', '#B91C1C', '#111827', '#D97706', '#4B5563', '#0057D9'];
        return metrics.sellerStats
          .filter((s) => s.notSent > 0)
          .sort((a, b) => b.notSent - a.notSent)
          .slice(0, 8)
          .map((s, idx) => ({
            id: `seller-ns-${idx}`,
            label: s.name,
            shortLabel: s.name.length > 14 ? `${s.name.slice(0, 13)}…` : s.name,
            value: s.notSent,
            color: palette[idx % palette.length],
            detail:
              s.sortedReasons.length > 0
                ? s.sortedReasons.map((r) => `${r.label} (${r.count})`).join(' · ')
                : `${s.notSent} mensajes sin enviar`,
            filterKey: 'No enviado',
            sellerName: s.name,
          }));
      }

      case 'company': {
        const jc = scopedContacts.filter((c) => c.empresa === 'Juan Construye');
        const bosch = scopedContacts.filter((c) => c.empresa === 'Bosch & Cia');
        const other = scopedContacts.filter(
          (c) => c.empresa !== 'Juan Construye' && c.empresa !== 'Bosch & Cia'
        );

        const buildCompanyDetail = (arr: Contact[]) => {
          const s = arr.filter((c) => c.estado === 'Enviado').length;
          const ns = arr.filter((c) => c.estado === 'No enviado').length;
          const p = arr.filter((c) => c.estado === 'Pendiente').length;
          return `${s} avisados · ${p} pend. · ${ns} no env.`;
        };

        const rows: ChartDatum[] = [
          {
            id: 'jc',
            label: 'Juan Construye',
            shortLabel: 'Juan C.',
            value: jc.length,
            color: '#0057D9',
            detail: buildCompanyDetail(jc),
            filterKey: 'Juan Construye',
          },
          {
            id: 'bosch',
            label: 'Bosch & Cia',
            shortLabel: 'Bosch & Cia',
            value: bosch.length,
            color: '#E20015',
            detail: buildCompanyDetail(bosch),
            filterKey: 'Bosch & Cia',
          },
        ];

        if (other.length > 0) {
          rows.push({
            id: 'other',
            label: 'Sin empresa',
            shortLabel: 'Sin emp.',
            value: other.length,
            color: '#6B7280',
            detail: buildCompanyDetail(other),
          });
        }
        return rows;
      }

      case 'timeline': {
        const byHour = new Map<number, { sent: number; notSent: number }>();
        for (const c of scopedContacts) {
          const sentH = parseHourFromTimestamp(c.enviadoAt);
          if (sentH !== null && c.estado === 'Enviado') {
            const cur = byHour.get(sentH) || { sent: 0, notSent: 0 };
            cur.sent += 1;
            byHour.set(sentH, cur);
          }
          const notSentH = parseHourFromTimestamp(c.noEnviadoAt);
          if (notSentH !== null && c.estado === 'No enviado') {
            const cur = byHour.get(notSentH) || { sent: 0, notSent: 0 };
            cur.notSent += 1;
            byHour.set(notSentH, cur);
          }
        }

        const hours = Array.from(byHour.keys()).sort((a, b) => a - b);
        return hours.map((h) => {
          const entry = byHour.get(h)!;
          const totalAtHour = entry.sent + entry.notSent;
          const hh = String(h).padStart(2, '0');
          return {
            id: `hour-${hh}`,
            label: `${hh}:00 – ${hh}:59`,
            shortLabel: `${hh}h`,
            value: totalAtHour,
            color: entry.notSent > entry.sent ? '#E20015' : '#0057D9',
            detail: `${entry.sent} avisados · ${entry.notSent} no enviados`,
          };
        });
      }

      case 'teams': {
        const waiting = Math.max(
          0,
          metrics.total - metrics.teamsSentCount - metrics.teamsErrorCount
        );
        return [
          {
            id: 'teams-sent',
            label: 'Avisos Teams enviados',
            shortLabel: 'Enviados',
            value: metrics.teamsSentCount,
            color: '#0057D9',
            detail: 'Tarjetas confirmadas en canal de Teams',
          },
          {
            id: 'teams-error',
            label: 'Error en Teams',
            shortLabel: 'Con error',
            value: metrics.teamsErrorCount,
            color: '#E20015',
            detail: 'Avisos que requieren reintento',
          },
          {
            id: 'teams-idle',
            label: 'Sin aviso Teams',
            shortLabel: 'Sin aviso',
            value: waiting,
            color: '#9CA3AF',
            detail: 'Contactos aún sin despacho a Teams',
          },
        ];
      }

      case 'status':
      default:
        return [
          {
            id: 'status-sent',
            label: 'Clientes avisados',
            shortLabel: 'Avisados',
            value: metrics.sent,
            color: '#16A34A',
            detail: 'Mensajes marcados como enviados por WhatsApp',
            filterKey: 'Enviado',
          },
          {
            id: 'status-pending',
            label: 'Pendientes',
            shortLabel: 'Pendientes',
            value: metrics.pending,
            color: '#D97706',
            detail: 'Remitos en cola por notificar',
            filterKey: 'Pendiente',
          },
          {
            id: 'status-not-sent',
            label: 'No enviados',
            shortLabel: 'No env.',
            value: metrics.notSent,
            color: '#E20015',
            detail:
              metrics.sortedReasons[0]
                ? `Motivo principal: ${metrics.sortedReasons[0].label}`
                : 'Registrados como no enviados',
            filterKey: 'No enviado',
          },
          {
            id: 'status-invalid',
            label: 'Teléfonos inválidos',
            shortLabel: 'Inválidos',
            value: metrics.invalid,
            color: '#6B7280',
            detail: 'Números que requieren corrección',
            filterKey: 'invalid',
          },
        ];
    }
  }, [safePrefs.selectedDataset, metrics, scopedContacts]);

  const totalChartSum = useMemo(
    () => chartData.reduce((acc, item) => acc + item.value, 0),
    [chartData]
  );

  const maxChartVal = useMemo(
    () => Math.max(1, ...chartData.map((d) => d.value)),
    [chartData]
  );

  const activeDatum =
    chartData.find((d) => d.id === hoveredId) ||
    chartData.find((d) => d.value > 0) ||
    chartData[0] ||
    null;

  const updatePrefs = (patch: Partial<DashboardPreferences>) => {
    onChangePrefs({
      ...safePrefs,
      ...patch,
    });
  };

  const toggleVisibleMetric = (metricId: DashboardMetricId) => {
    const exists = safePrefs.visibleMetrics.includes(metricId);
    const next = exists
      ? safePrefs.visibleMetrics.filter((m) => m !== metricId)
      : [...safePrefs.visibleMetrics, metricId];
    if (next.length === 0) return;
    updatePrefs({ visibleMetrics: next });
  };

  const handleDatumClick = (datum: ChartDatum) => {
    if (datum.sellerName) {
      updatePrefs({
        sellerScope: activeSellerScope === datum.sellerName ? 'all' : datum.sellerName,
      });
      return;
    }
    if (datum.filterKey && onFilterTable) {
      onFilterTable(datum.filterKey);
    }
  };

  const renderMetricValue = (metricId: DashboardMetricId) => {
    switch (metricId) {
      case 'total':
        return {
          label: 'Remitos ingresados',
          value: String(metrics.total),
          sub:
            metrics.totalDocuments > metrics.total
              ? `${metrics.totalDocuments} comprobantes agrupados`
              : metrics.jcCount > 0 || metrics.boschCount > 0
              ? `JC ${metrics.jcCount} / Bosch ${metrics.boschCount}`
              : 'Total en lista',
          accent: 'text-neutral-900',
          filter: 'all' as ContactTableFilter,
        };
      case 'sent':
        return {
          label: 'Clientes avisados',
          value: String(metrics.sent),
          sub: `${metrics.successRate}% del alcance`,
          accent: 'text-emerald-700',
          filter: 'Enviado' as ContactTableFilter,
        };
      case 'notSent':
        return {
          label: 'No enviados',
          value: String(metrics.notSent),
          sub:
            metrics.notSent > 0
              ? `${metrics.sortedReasons.length} motivo${metrics.sortedReasons.length === 1 ? '' : 's'}`
              : 'Sin incidencias',
          accent: metrics.notSent > 0 ? 'text-[#E20015]' : 'text-neutral-900',
          filter: 'No enviado' as ContactTableFilter,
        };
      case 'pending':
        return {
          label: 'Pendientes',
          value: String(metrics.pending),
          sub: 'Por enviar',
          accent: 'text-amber-700',
          filter: 'Pendiente' as ContactTableFilter,
        };
      case 'invalid':
        return {
          label: 'Teléfonos inválidos',
          value: String(metrics.invalid),
          sub: metrics.invalid > 0 ? 'Requieren revisión' : 'Todos válidos',
          accent: metrics.invalid > 0 ? 'text-[#E20015]' : 'text-neutral-900',
          filter: 'invalid' as ContactTableFilter,
        };
      case 'successRate':
        return {
          label: 'Tasa de aviso',
          value: `${metrics.successRate}%`,
          sub: `${metrics.sent} de ${metrics.total}`,
          accent: 'text-[#0057D9]',
          filter: 'Enviado' as ContactTableFilter,
        };
      case 'topReason': {
        const top = metrics.sortedReasons[0];
        return {
          label: 'Motivo principal',
          value: top ? String(top.count) : '0',
          sub: top ? top.label : 'Sin no envíos',
          accent: top ? 'text-[#E20015]' : 'text-neutral-500',
          filter: 'No enviado' as ContactTableFilter,
        };
      }
      case 'teamsSent':
        return {
          label: 'Avisos Teams',
          value: String(metrics.teamsSentCount),
          sub:
            metrics.teamsErrorCount > 0
              ? `${metrics.teamsErrorCount} con error`
              : 'Confirmados',
          accent: 'text-[#0057D9]',
          filter: undefined,
        };
      case 'sellersCount':
        return {
          label: 'Vendedores activos',
          value: String(metrics.activeSellersCount),
          sub:
            metrics.topSellerSent
              ? `Líder: ${metrics.topSellerSent.name}`
              : 'Sin vendedores asignados',
          accent: 'text-neutral-900',
          filter: undefined,
        };
      case 'topSellerSent': {
        const top = metrics.topSellerSent;
        return {
          label: 'Mayor envío (vendedor)',
          value: top ? String(top.sent) : '0',
          sub: top ? `${top.name} (${top.successRate}%)` : 'Sin envíos',
          accent: top ? 'text-emerald-700' : 'text-neutral-500',
          filter: 'Enviado' as ContactTableFilter,
        };
      }
      case 'topSellerNotSent': {
        const topNs = metrics.topSellerNotSent;
        return {
          label: 'Más no enviados (vendedor)',
          value: topNs ? String(topNs.notSent) : '0',
          sub: topNs
            ? `${topNs.name}${topNs.topReason ? ` · ${topNs.topReason}` : ''}`
            : 'Sin incidencias',
          accent: topNs ? 'text-[#E20015]' : 'text-neutral-500',
          filter: 'No enviado' as ContactTableFilter,
        };
      }
    }
  };

  const renderChart = () => {
    const hasValues =
      chartData.length > 0 &&
      (totalChartSum > 0 ||
        safePrefs.selectedDataset === 'status' ||
        safePrefs.selectedDataset === 'company');

    if (!hasValues) {
      return (
        <div className="h-56 flex flex-col items-center justify-center text-center px-4 border border-dashed border-neutral-200 rounded-md bg-neutral-50/40">
          <p className="text-xs font-medium text-neutral-700">
            {safePrefs.selectedDataset === 'reasons' ||
            safePrefs.selectedDataset === 'sellerNotSent'
              ? 'Aún no hay remitos marcados como no enviados'
              : safePrefs.selectedDataset === 'sellers'
              ? 'No hay vendedores registrados en los contactos actuales'
              : safePrefs.selectedDataset === 'timeline'
              ? 'Sin actividad horaria registrada todavía'
              : 'Sin datos disponibles para graficar'}
          </p>
          <p className="mt-1 text-[11px] text-neutral-400">
            Los gráficos se actualizan automáticamente en tiempo real con cada envío o registro.
          </p>
        </div>
      );
    }

    if (safePrefs.chartType === 'horizontalBar') {
      return (
        <div className="space-y-3 py-1">
          {chartData.map((d) => {
            const pct = totalChartSum > 0 ? Math.round((d.value / totalChartSum) * 100) : 0;
            const widthPct = maxChartVal > 0 ? Math.max(d.value > 0 ? 4 : 0, (d.value / maxChartVal) * 100) : 0;
            const isActive = hoveredId === d.id;

            return (
              <button
                key={d.id}
                type="button"
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => handleDatumClick(d)}
                className={`w-full text-left group space-y-1.5 rounded-md p-1.5 -mx-1.5 transition-colors ${
                  isActive ? 'bg-neutral-50' : 'hover:bg-neutral-50/60'
                } ${d.filterKey ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-neutral-800 truncate">{d.label}</span>
                  <span className="font-mono tabular-nums text-neutral-600 whitespace-nowrap shrink-0">
                    <strong className="text-neutral-900">{d.value}</strong>
                    <span className="ml-1.5 text-neutral-400">({pct}%)</span>
                  </span>
                </div>
                <div className="h-2.5 w-full bg-neutral-100 rounded-xs overflow-hidden">
                  <div
                    className="h-full transition-all duration-300 rounded-xs"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: d.color,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      );
    }

    if (safePrefs.chartType === 'donut') {
      const radius = 72;
      const circumference = 2 * Math.PI * radius;
      let cumulativeOffset = 0;

      return (
        <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-6 py-2">
          <div className="sm:col-span-5 flex justify-center">
            <svg viewBox="0 0 200 200" className="w-44 h-44 overflow-visible">
              <circle
                cx="100"
                cy="100"
                r={radius}
                fill="none"
                stroke="#F3F4F6"
                strokeWidth="24"
              />
              {totalChartSum > 0 &&
                chartData.map((d) => {
                  if (d.value <= 0) return null;
                  const fraction = d.value / totalChartSum;
                  const dashLength = Math.max(2, fraction * circumference - 2);
                  const strokeDashoffset = -cumulativeOffset;
                  cumulativeOffset += fraction * circumference;
                  const isActive = hoveredId === d.id;

                  return (
                    <circle
                      key={d.id}
                      cx="100"
                      cy="100"
                      r={radius}
                      fill="none"
                      stroke={d.color}
                      strokeWidth={isActive ? 28 : 24}
                      strokeDasharray={`${dashLength} ${circumference}`}
                      strokeDashoffset={strokeDashoffset}
                      transform="rotate(-90 100 100)"
                      onMouseEnter={() => setHoveredId(d.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onClick={() => handleDatumClick(d)}
                      className={`transition-all duration-200 ${
                        d.filterKey ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    />
                  );
                })}
              <text
                x="100"
                y="95"
                textAnchor="middle"
                className="fill-neutral-900 font-mono text-2xl font-semibold"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {hoveredId && activeDatum ? activeDatum.value : totalChartSum}
              </text>
              <text
                x="100"
                y="114"
                textAnchor="middle"
                className="fill-neutral-500 text-[10px] font-medium"
              >
                {hoveredId && activeDatum
                  ? activeDatum.shortLabel
                  : 'Total registros'}
              </text>
            </svg>
          </div>

          <div className="sm:col-span-7 divide-y divide-neutral-100">
            {chartData.map((d) => {
              const pct = totalChartSum > 0 ? Math.round((d.value / totalChartSum) * 100) : 0;
              return (
                <button
                  key={d.id}
                  type="button"
                  onMouseEnter={() => setHoveredId(d.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => handleDatumClick(d)}
                  className={`w-full py-2 px-2 flex items-center justify-between gap-3 text-xs rounded transition-colors ${
                    hoveredId === d.id ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
                  } ${d.filterKey ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: d.color }}
                      aria-hidden="true"
                    />
                    <span className="text-neutral-800 font-medium truncate">
                      {d.label}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-neutral-600 shrink-0">
                    <strong className="text-neutral-900">{d.value}</strong>
                    <span className="ml-1.5 text-neutral-400">{pct}%</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (safePrefs.chartType === 'area') {
      const width = 620;
      const height = 210;
      const padL = 34;
      const padR = 20;
      const padT = 22;
      const padB = 34;
      const innerW = width - padL - padR;
      const innerH = height - padT - padB;
      const strokeColor =
        safePrefs.selectedDataset === 'reasons' ? '#E20015' : '#0057D9';

      const points = chartData.map((d, i) => {
        const x =
          chartData.length === 1
            ? padL + innerW / 2
            : padL + (i / (chartData.length - 1)) * innerW;
        const y = padT + innerH - (d.value / maxChartVal) * innerH;
        return { x, y, d };
      });

      const linePath = points
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');
      const areaPath =
        points.length > 0
          ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(
              padT + innerH
            ).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
          : '';

      return (
        <div className="w-full">
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
            {[0, 0.5, 1].map((step) => {
              const y = padT + innerH * (1 - step);
              const tickVal = Math.round(maxChartVal * step);
              return (
                <g key={step}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={width - padR}
                    y2={y}
                    stroke="#E5E7EB"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-neutral-400 font-mono text-[10px]"
                  >
                    {tickVal}
                  </text>
                </g>
              );
            })}

            {points.length > 1 && (
              <>
                <path d={areaPath} fill={strokeColor} fillOpacity="0.1" />
                <path
                  d={linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2.25"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            )}

            {points.map(({ x, y, d }) => {
              const isActive = hoveredId === d.id;
              return (
                <g
                  key={d.id}
                  onMouseEnter={() => setHoveredId(d.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => handleDatumClick(d)}
                  className={d.filterKey ? 'cursor-pointer' : 'cursor-default'}
                >
                  <circle
                    cx={x}
                    cy={y}
                    r={isActive ? 6 : 4.5}
                    fill="#FFFFFF"
                    stroke={d.color}
                    strokeWidth="2.5"
                  />
                  <text
                    x={x}
                    y={y - 10}
                    textAnchor="middle"
                    className="fill-neutral-800 font-mono text-[10px] font-semibold"
                  >
                    {d.value}
                  </text>
                  <text
                    x={x}
                    y={height - 10}
                    textAnchor="middle"
                    className="fill-neutral-500 text-[10px] font-medium"
                  >
                    {d.shortLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      );
    }

    // Barras verticales (por defecto)
    return (
      <div className="h-56 flex flex-col justify-between pt-3">
        <div className="flex-1 flex items-end gap-3 sm:gap-5 border-b border-neutral-200 px-2 pb-1">
          {chartData.map((d) => {
            const heightPct =
              maxChartVal > 0
                ? Math.max(d.value > 0 ? 6 : 0, (d.value / maxChartVal) * 100)
                : 0;
            const isActive = hoveredId === d.id;

            return (
              <button
                key={d.id}
                type="button"
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => handleDatumClick(d)}
                className={`flex-1 min-w-0 h-full flex flex-col items-center justify-end group ${
                  d.filterKey ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                <span className="mb-1.5 text-xs font-mono tabular-nums font-semibold text-neutral-800">
                  {d.value}
                </span>
                <div className="w-full max-w-[52px] flex-1 flex items-end">
                  <div
                    className={`w-full rounded-t-sm transition-all duration-300 ${
                      isActive ? 'opacity-90 ring-2 ring-offset-1 ring-neutral-300' : 'group-hover:opacity-90'
                    }`}
                    style={{
                      height: `${heightPct}%`,
                      backgroundColor: d.color,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
        <div className="flex items-start gap-3 sm:gap-5 px-2 pt-2">
          {chartData.map((d) => (
            <div
              key={d.id}
              className="flex-1 min-w-0 text-center text-[11px] font-medium text-neutral-600 truncate"
              title={d.label}
            >
              {d.shortLabel}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <section
      id={id}
      className="bg-white border border-neutral-200 rounded-lg overflow-hidden"
    >
      {/* Cabecera plegable */}
      <div
        onClick={toggleExpanded}
        className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-neutral-50/70 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900 whitespace-nowrap">
            Dashboard analítico
          </h2>
          <span className="text-xs font-mono tabular-nums text-neutral-500 truncate">
            {metrics.total} remitos · {metrics.sent} avisados ({metrics.successRate}%) ·{' '}
            <span className={metrics.notSent > 0 ? 'text-[#E20015] font-medium' : ''}>
              {metrics.notSent} no enviados
            </span>
          </span>
        </div>

        <span className="text-neutral-400 shrink-0">
          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </div>

      {isExpanded && (
        <div className="px-5 pb-5 pt-4 border-t border-neutral-200 space-y-4">
          {/* Controles superiores: dataset, alcance empresa, tipo de gráfico y personalizar */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-md w-fit">
              {DATASET_OPTIONS.map((opt) => {
                const active = safePrefs.selectedDataset === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => updatePrefs({ selectedDataset: opt.key })}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white text-neutral-900 shadow-2xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={safePrefs.companyScope}
                onChange={(e) =>
                  updatePrefs({
                    companyScope: e.target.value as DashboardCompanyScope,
                  })
                }
                aria-label="Filtrar empresa en el dashboard"
                className="bg-white border border-neutral-300 rounded-md px-2.5 py-1.5 text-xs text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 cursor-pointer"
              >
                <option value="all">Todas las empresas</option>
                <option value="Juan Construye">Juan Construye</option>
                <option value="Bosch & Cia">Bosch & Cia</option>
              </select>

              {availableSellers.length > 0 && (
                <select
                  value={activeSellerScope}
                  onChange={(e) =>
                    updatePrefs({
                      sellerScope: e.target.value,
                    })
                  }
                  aria-label="Filtrar vendedor en el dashboard"
                  className="bg-white border border-neutral-300 rounded-md px-2.5 py-1.5 text-xs text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#0057D9]/25 cursor-pointer max-w-[180px]"
                >
                  <option value="all">Todos los vendedores</option>
                  {availableSellers.map((seller) => (
                    <option key={seller} value={seller}>
                      {seller}
                    </option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center gap-1 p-1 bg-neutral-100 rounded-md">
                {CHART_TYPE_OPTIONS.map((ct) => {
                  const active = safePrefs.chartType === ct.key;
                  return (
                    <button
                      key={ct.key}
                      type="button"
                      onClick={() => updatePrefs({ chartType: ct.key })}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-white text-[#0057D9] shadow-2xs'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                      title={`Gráfico: ${ct.label}`}
                    >
                      {ct.icon}
                      <span className="hidden sm:inline">{ct.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setIsCustomizing((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isCustomizing
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Personalizar</span>
              </button>
            </div>
          </div>

          {/* Selector de métricas visibles guardado por usuario */}
          {isCustomizing && (
            <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded-md space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-800">
                  Métricas visibles en tu panel
                </span>
                <button
                  type="button"
                  onClick={() => onChangePrefs(DEFAULT_DASHBOARD_PREFS)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 hover:text-neutral-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restablecer</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {METRIC_DEFINITIONS.map((m) => {
                  const selected = safePrefs.visibleMetrics.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleVisibleMetric(m.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'bg-white border-[#0057D9] text-[#0057D9]'
                          : 'bg-white/60 border-neutral-200 text-neutral-500 hover:text-neutral-800'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Cuadrícula de métricas seleccionadas por el usuario */}
          <div className="border border-neutral-200 rounded-md overflow-hidden bg-white">
            <div className="grid grid-cols-2 sm:grid-cols-4 -mr-px -mb-px">
              {safePrefs.visibleMetrics.map((metricId) => {
                const info = renderMetricValue(metricId);
                return (
                  <button
                    key={metricId}
                    type="button"
                    onClick={() => {
                      if (info.filter && onFilterTable) {
                        onFilterTable(info.filter);
                      }
                    }}
                    className={`bg-white px-4 py-3 text-left border-r border-b border-neutral-200 transition-colors ${
                      info.filter && onFilterTable
                        ? 'hover:bg-neutral-50 cursor-pointer'
                        : 'cursor-default'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-neutral-500 truncate">
                      {info.label}
                    </div>
                    <div
                      className={`mt-1 text-xl font-semibold font-mono tabular-nums ${info.accent}`}
                    >
                      {info.value}
                    </div>
                    <div
                      className="mt-0.5 text-[11px] text-neutral-500 truncate"
                      title={info.sub}
                    >
                      {info.sub}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Área de gráfico interactivo + detalle en tiempo real */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-1 items-start">
            <div className="lg:col-span-8 border border-neutral-200 rounded-md p-4 bg-white">
              {renderChart()}
            </div>

            {/* Panel lateral de lectura en tiempo real */}
            <div className="lg:col-span-4 border border-neutral-200 rounded-md p-4 bg-neutral-50/50 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-900">
                  Detalle en tiempo real
                </span>
                {activeSellerScope !== 'all' && (
                  <button
                    type="button"
                    onClick={() => updatePrefs({ sellerScope: 'all' })}
                    className="text-[11px] font-medium text-[#0057D9] hover:underline cursor-pointer"
                  >
                    Ver todos
                  </button>
                )}
              </div>

              {activeDatum ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-neutral-800 truncate">
                      {activeDatum.label}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-neutral-900">
                      {activeDatum.value}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500">{activeDatum.detail}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    {activeDatum.sellerName && (
                      <button
                        type="button"
                        onClick={() =>
                          updatePrefs({
                            sellerScope:
                              activeSellerScope === activeDatum.sellerName
                                ? 'all'
                                : activeDatum.sellerName,
                          })
                        }
                        className="mt-1 text-[11px] font-medium text-[#0057D9] hover:underline cursor-pointer"
                      >
                        {activeSellerScope === activeDatum.sellerName
                          ? 'Mostrar todos los vendedores'
                          : 'Filtrar este vendedor'}
                      </button>
                    )}
                    {activeDatum.filterKey && onFilterTable && (
                      <button
                        type="button"
                        onClick={() => onFilterTable(activeDatum.filterKey!)}
                        className="mt-1 text-[11px] font-medium text-[#0057D9] hover:underline cursor-pointer"
                      >
                        Filtrar en la tabla
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-neutral-400">
                  Sin datos activos para inspeccionar.
                </p>
              )}

              <div className="pt-2 border-t border-neutral-200 space-y-2">
                <div className="text-[11px] font-medium text-neutral-600">
                  Últimos no enviados ({metrics.notSent})
                </div>
                {metrics.notSentContacts.length === 0 ? (
                  <p className="text-[11px] text-neutral-400">
                    No hay remitos sin enviar registrados.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {metrics.notSentContacts.slice(0, 5).map((c) => {
                      const sellerLabel = extractVendedorFromContact(c, '');
                      return (
                        <div
                          key={c.id}
                          className="text-[11px] flex items-baseline justify-between gap-2"
                        >
                          <span className="text-neutral-800 font-medium truncate">
                            {c.pedido || c.nombre}
                            {sellerLabel && sellerLabel !== 'No especificado'
                              ? ` · ${sellerLabel}`
                              : ''}
                          </span>
                          <span className="text-[#E20015] truncate max-w-[50%] text-right shrink-0">
                            {c.motivoNoEnvio || 'Sin motivo'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Desempeño por vendedor: enviados, no enviados y motivos en tiempo real */}
          {metrics.sellerStats.length > 0 && (
            <div className="border border-neutral-200 rounded-md overflow-hidden bg-white">
              <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-xs font-semibold text-neutral-900">
                    Desempeño por vendedor
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums text-neutral-500">
                    {metrics.sellerStats.length} vendedor
                    {metrics.sellerStats.length === 1 ? '' : 'es'} · {metrics.sent} enviados ·{' '}
                    <span className={metrics.notSent > 0 ? 'text-[#E20015]' : ''}>
                      {metrics.notSent} no enviados
                    </span>
                  </span>
                </div>
                {activeSellerScope !== 'all' && (
                  <button
                    type="button"
                    onClick={() => updatePrefs({ sellerScope: 'all' })}
                    className="text-[11px] font-medium text-[#0057D9] hover:underline cursor-pointer"
                  >
                    Mostrar todos los vendedores
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-neutral-700">
                  <thead className="bg-white text-[11px] font-medium text-neutral-500 border-b border-neutral-200">
                    <tr>
                      <th className="px-4 py-2">Vendedor</th>
                      <th className="px-3 py-2 text-right">Asignados</th>
                      <th className="px-3 py-2 text-right">Enviados</th>
                      <th className="px-3 py-2 text-right">Pendientes</th>
                      <th className="px-3 py-2 text-right">No enviados</th>
                      <th className="px-4 py-2">Motivos de no envío</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {metrics.sellerStats.map((s) => {
                      const isScopedSeller = activeSellerScope === s.name;
                      return (
                        <tr
                          key={s.name}
                          onClick={() =>
                            updatePrefs({
                              sellerScope: isScopedSeller ? 'all' : s.name,
                            })
                          }
                          className={`transition-colors cursor-pointer ${
                            isScopedSeller ? 'bg-blue-50/40' : 'hover:bg-neutral-50/80'
                          }`}
                        >
                          <td className="px-4 py-2 font-medium text-neutral-900 whitespace-nowrap">
                            {s.name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-neutral-800">
                            {s.total}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                            {s.sent}{' '}
                            <span className="text-[10px] text-neutral-400">
                              ({s.successRate}%)
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                            {s.pending}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                              s.notSent > 0 ? 'text-[#E20015]' : 'text-neutral-400'
                            }`}
                          >
                            {s.notSent}
                          </td>
                          <td className="px-4 py-2 text-[11px] text-neutral-600">
                            {s.sortedReasons.length > 0 ? (
                              <span className="text-[#E20015]">
                                {s.sortedReasons
                                  .map((r) => `${r.label} (${r.count})`)
                                  .join(' · ')}
                              </span>
                            ) : (
                              <span className="text-neutral-400">Sin incidencias</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
