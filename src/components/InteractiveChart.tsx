import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  LineChart as LineChartIcon,
  PieChart,
  TrendingUp,
  AlignLeft,
} from 'lucide-react';
import type { ChartType, ComputedChartDatum, ComputedQueryResult } from '../types/analytics';
import { formatMetricValue } from '../lib/dataEngine';

interface InteractiveChartProps {
  result: ComputedQueryResult;
  compact?: boolean;
}

const CHART_PALETTE = [
  '#1d4ed8', // Cobalt 700
  '#2563eb', // Blue 600
  '#0f766e', // Teal 700
  '#475569', // Slate 600
  '#64748b', // Slate 500
  '#0284c7', // Sky 600
  '#334155', // Slate 700
  '#94a3b8', // Slate 400
];

function formatCompactTick(val: number, format: ComputedQueryResult['spec']['valueFormat']): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  const prefix = format === 'currency' ? '$' : '';
  const suffix = format === 'percent' ? '%' : '';

  if (abs >= 1_000_000) return `${prefix}${(val / 1_000_000).toFixed(1)}M${suffix}`;
  if (abs >= 1_000) return `${prefix}${(val / 1_000).toFixed(1)}k${suffix}`;
  return `${prefix}${Number.isInteger(val) ? val : val.toFixed(1)}${suffix}`;
}

function truncateLabel(label: string, maxLen = 16): string {
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

export const InteractiveChart: React.FC<InteractiveChartProps> = ({ result, compact = false }) => {
  const [chartType, setChartType] = useState<ChartType>(result.spec.chartType);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const { spec, data } = result;
  const format = spec.valueFormat || 'number';

  const stats = useMemo(() => {
    if (!data.length) return { maxVal: 1, minVal: 0 };
    const values = data.map((d) => d.value);
    const maxVal = Math.max(...values, 0);
    const minVal = Math.min(...values, 0);
    return {
      maxVal: maxVal === minVal ? (maxVal === 0 ? 1 : maxVal * 1.1) : maxVal * 1.08,
      minVal: minVal < 0 ? minVal * 1.08 : 0,
    };
  }, [data]);

  const handleDownloadCsv = () => {
    const headers = [spec.xColumn, `${spec.aggregation}(${spec.yColumn})`, 'Share (%)', 'Records'];
    const rows = data.map((d) => [
      `"${String(d.label).replace(/"/g, '""')}"`,
      d.value,
      d.sharePercent.toFixed(2),
      d.count,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!data.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-medium text-slate-700">No matching data points for this query.</p>
        <p className="mt-1 text-xs text-slate-500">Try broadening filters or selecting another column.</p>
      </div>
    );
  }

  const hoveredItem: ComputedChartDatum | null = hoveredIdx !== null ? data[hoveredIdx] ?? null : null;

  const switchableTypes: Array<{ id: ChartType; label: string; icon: React.ReactNode }> = [
    { id: 'bar', label: 'Bar', icon: <BarChart3 className="h-3.5 w-3.5" /> },
    { id: 'horizontal_bar', label: 'Ranked', icon: <AlignLeft className="h-3.5 w-3.5" /> },
    { id: 'line', label: 'Line', icon: <LineChartIcon className="h-3.5 w-3.5" /> },
    { id: 'area', label: 'Area', icon: <TrendingUp className="h-3.5 w-3.5" /> },
    { id: 'donut', label: 'Share', icon: <PieChart className="h-3.5 w-3.5" /> },
  ];

  // SVG dimensions
  const width = 760;
  const height = compact ? 280 : 340;
  const padLeft = chartType === 'horizontal_bar' ? 148 : 68;
  const padRight = 28;
  const padTop = 24;
  const padBottom = chartType === 'horizontal_bar' ? 32 : 58;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const valRange = stats.maxVal - stats.minVal || 1;
  const yToPx = (v: number) => padTop + plotH - ((v - stats.minVal) / valRange) * plotH;
  const zeroY = yToPx(Math.max(0, stats.minVal));

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => stats.minVal + t * valRange);

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      {/* Chart Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-base font-semibold tracking-tight text-slate-900">
            {spec.title}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {spec.subtitle}
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="tabular-nums">{result.matchedRowCount.toLocaleString()} source rows</span>
          </p>
        </div>

        <div className="no-print flex items-center gap-2 shrink-0">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {switchableTypes.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setChartType(t.id)}
                title={t.label}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  chartType === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {t.icon}
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Interactive Tooltip Strip (fixed height prevents layout shift) */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-1.5 text-xs">
        {hoveredItem ? (
          <div className="flex flex-wrap items-center gap-3 text-slate-700">
            <span className="font-semibold text-slate-900">{hoveredItem.label}</span>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <span className="font-mono font-medium text-blue-700 tabular-nums">
              {spec.yAxisLabel}: {formatMetricValue(hoveredItem.value, format)}
            </span>
            {hoveredItem.sharePercent > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {hoveredItem.sharePercent.toFixed(1)}% share
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono text-slate-500 tabular-nums">{hoveredItem.count} rows</span>
            {hoveredItem.isAnomaly && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="font-medium text-amber-700">Statistical outlier</span>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4 text-slate-500">
            <span>
              Total: <strong className="font-mono font-medium text-slate-800 tabular-nums">{formatMetricValue(result.totalValue, format)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Segment avg: <strong className="font-mono font-medium text-slate-800 tabular-nums">{formatMetricValue(result.averageValue, format)}</strong>
            </span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">Hover data points to inspect segment drivers</span>
          </div>
        )}
      </div>

      {/* SVG Canvas */}
      <div className="relative px-4 py-4">
        {chartType === 'donut' ? (
          <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
            <div className="flex justify-center md:col-span-6">
              <svg viewBox="0 0 280 280" className="h-60 w-60 overflow-visible">
                {(() => {
                  const sliceData = data.slice(0, 8);
                  const sum = sliceData.reduce((s, d) => s + Math.max(0, d.value), 0) || 1;
                  let startAngle = -Math.PI / 2;
                  const cx = 140;
                  const cy = 140;
                  const rOuter = 112;
                  const rInner = 68;

                  return sliceData.map((d, idx) => {
                    const angle = (Math.max(0, d.value) / sum) * Math.PI * 2;
                    const endAngle = startAngle + angle;
                    const largeArc = angle > Math.PI ? 1 : 0;

                    const x1 = cx + rOuter * Math.cos(startAngle);
                    const y1 = cy + rOuter * Math.sin(startAngle);
                    const x2 = cx + rOuter * Math.cos(endAngle);
                    const y2 = cy + rOuter * Math.sin(endAngle);

                    const ix1 = cx + rInner * Math.cos(endAngle);
                    const iy1 = cy + rInner * Math.sin(endAngle);
                    const ix2 = cx + rInner * Math.cos(startAngle);
                    const iy2 = cy + rInner * Math.sin(startAngle);

                    const pathD = [
                      `M ${x1} ${y1}`,
                      `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2} ${y2}`,
                      `L ${ix1} ${iy1}`,
                      `A ${rInner} ${rInner} 0 ${largeArc} 0 ${ix2} ${iy2}`,
                      'Z',
                    ].join(' ');

                    startAngle = endAngle;
                    const isHovered = hoveredIdx === idx;
                    const fill = d.isAnomaly ? '#d97706' : CHART_PALETTE[idx % CHART_PALETTE.length];

                    return (
                      <path
                        key={d.label}
                        d={pathD}
                        fill={fill}
                        stroke="#ffffff"
                        strokeWidth={2}
                        opacity={hoveredIdx === null || isHovered ? 1 : 0.45}
                        className="cursor-pointer transition-opacity duration-150"
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                      />
                    );
                  });
                })()}
                <text
                  x="140"
                  y="134"
                  textAnchor="middle"
                  className="fill-slate-500 text-[11px] font-medium"
                >
                  {hoveredItem ? truncateLabel(hoveredItem.label, 14) : 'Total'}
                </text>
                <text
                  x="140"
                  y="156"
                  textAnchor="middle"
                  className="fill-slate-900 font-mono text-sm font-semibold tabular-nums"
                >
                  {hoveredItem
                    ? formatMetricValue(hoveredItem.value, format)
                    : formatMetricValue(result.totalValue, format)}
                </text>
              </svg>
            </div>
            <div className="space-y-2 md:col-span-6">
              {data.slice(0, 8).map((d, idx) => (
                <button
                  key={d.label}
                  type="button"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs transition-colors ${
                    hoveredIdx === idx ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{ backgroundColor: d.isAnomaly ? '#d97706' : CHART_PALETTE[idx % CHART_PALETTE.length] }}
                    />
                    <span className="truncate font-medium text-slate-800">{d.label}</span>
                  </span>
                  <span className="ml-3 shrink-0 font-mono text-slate-600 tabular-nums">
                    {formatMetricValue(d.value, format)} ({d.sharePercent.toFixed(1)}%)
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : chartType === 'horizontal_bar' ? (
          <svg
            viewBox={`0 0 ${width} ${Math.max(height, data.length * 32 + 48)}`}
            className="w-full overflow-visible"
            role="img"
            aria-label={spec.title}
          >
            {(() => {
              const dynHeight = Math.max(height, data.length * 32 + 48);
              const dynPlotH = dynHeight - padTop - 32;
              const rowH = dynPlotH / data.length;
              const barH = Math.min(22, Math.max(12, rowH * 0.62));
              const maxPos = Math.max(...data.map((d) => d.value), 1);

              return (
                <>
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const gx = padLeft + t * plotW;
                    const tickVal = t * maxPos;
                    return (
                      <g key={t}>
                        <line
                          x1={gx}
                          y1={padTop}
                          x2={gx}
                          y2={padTop + dynPlotH}
                          stroke="#e2e8f0"
                          strokeDasharray={t === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={gx}
                          y={padTop + dynPlotH + 18}
                          textAnchor="middle"
                          className="fill-slate-500 font-mono text-[10px] tabular-nums"
                        >
                          {formatCompactTick(tickVal, format)}
                        </text>
                      </g>
                    );
                  })}

                  {data.map((d, idx) => {
                    const y = padTop + idx * rowH + (rowH - barH) / 2;
                    const barW = Math.max(2, (Math.max(0, d.value) / maxPos) * plotW);
                    const isHovered = hoveredIdx === idx;
                    const barColor = d.isAnomaly
                      ? '#d97706'
                      : d.isHighlighted || !spec.highlightTopN
                        ? '#1d4ed8'
                        : '#94a3b8';

                    return (
                      <g
                        key={d.label}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                      >
                        <rect
                          x={0}
                          y={padTop + idx * rowH}
                          width={width}
                          height={rowH}
                          fill={isHovered ? '#f8fafc' : 'transparent'}
                        />
                        <text
                          x={padLeft - 12}
                          y={y + barH / 2 + 4}
                          textAnchor="end"
                          className={`text-[11px] ${
                            isHovered || d.isHighlighted ? 'fill-slate-900 font-semibold' : 'fill-slate-600 font-medium'
                          }`}
                        >
                          {truncateLabel(d.label, 20)}
                        </text>
                        <rect
                          x={padLeft}
                          y={y}
                          width={barW}
                          height={barH}
                          rx={3}
                          fill={barColor}
                          opacity={hoveredIdx === null || isHovered ? 1 : 0.6}
                        />
                        <text
                          x={padLeft + barW + 8}
                          y={y + barH / 2 + 4}
                          className="fill-slate-700 font-mono text-[11px] font-medium tabular-nums"
                        >
                          {formatMetricValue(d.value, format)}
                        </text>
                      </g>
                    );
                  })}
                </>
              );
            })()}
          </svg>
        ) : chartType === 'scatter' ? (
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" role="img" aria-label={spec.title}>
            {(() => {
              const xVals = data.map((d) => d.secondaryValue ?? 0);
              const minX = Math.min(...xVals, 0);
              const maxX = Math.max(...xVals, 1);
              const xSpan = maxX - minX || 1;
              const xToPx = (vx: number) => padLeft + ((vx - minX) / xSpan) * plotW;

              return (
                <>
                  {yTicks.map((tv, i) => {
                    const py = yToPx(tv);
                    return (
                      <g key={i}>
                        <line x1={padLeft} y1={py} x2={width - padRight} y2={py} stroke="#e2e8f0" strokeDasharray="3 3" />
                        <text x={padLeft - 10} y={py + 4} textAnchor="end" className="fill-slate-500 font-mono text-[10px] tabular-nums">
                          {formatCompactTick(tv, format)}
                        </text>
                      </g>
                    );
                  })}
                  {data.map((d, idx) => {
                    const cx = xToPx(d.secondaryValue ?? 0);
                    const cy = yToPx(d.value);
                    const isHovered = hoveredIdx === idx;
                    return (
                      <circle
                        key={`${d.label}-${idx}`}
                        cx={cx}
                        cy={cy}
                        r={isHovered ? 7 : 5}
                        fill={d.isAnomaly ? '#d97706' : '#1d4ed8'}
                        fillOpacity={isHovered ? 1 : 0.72}
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                      />
                    );
                  })}
                </>
              );
            })()}
          </svg>
        ) : chartType === 'line' || chartType === 'area' ? (
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" role="img" aria-label={spec.title}>
            <defs>
              <linearGradient id="cobaltAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1d4ed8" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {yTicks.map((tv, i) => {
              const py = yToPx(tv);
              return (
                <g key={i}>
                  <line
                    x1={padLeft}
                    y1={py}
                    x2={width - padRight}
                    y2={py}
                    stroke={i === 0 ? '#cbd5e1' : '#e2e8f0'}
                    strokeDasharray={i === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 10}
                    y={py + 4}
                    textAnchor="end"
                    className="fill-slate-500 font-mono text-[10px] tabular-nums"
                  >
                    {formatCompactTick(tv, format)}
                  </text>
                </g>
              );
            })}

            {(() => {
              const stepX = data.length > 1 ? plotW / (data.length - 1) : plotW / 2;
              const pts = data.map((d, idx) => ({
                x: data.length === 1 ? padLeft + plotW / 2 : padLeft + idx * stepX,
                y: yToPx(d.value),
                d,
                idx,
              }));

              const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
              const areaPath = `${linePath} L ${pts[pts.length - 1].x} ${zeroY} L ${pts[0].x} ${zeroY} Z`;
              const labelEvery = data.length > 10 ? Math.ceil(data.length / 8) : 1;

              return (
                <>
                  {chartType === 'area' && <path d={areaPath} fill="url(#cobaltAreaFill)" />}
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#1d4ed8"
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />

                  {hoveredIdx !== null && pts[hoveredIdx] && (
                    <line
                      x1={pts[hoveredIdx].x}
                      y1={padTop}
                      x2={pts[hoveredIdx].x}
                      y2={padTop + plotH}
                      stroke="#94a3b8"
                      strokeDasharray="3 3"
                    />
                  )}

                  {pts.map((p) => {
                    const isHovered = hoveredIdx === p.idx;
                    return (
                      <g key={p.d.label}>
                        {p.idx % labelEvery === 0 && (
                          <text
                            x={p.x}
                            y={padTop + plotH + 22}
                            textAnchor="middle"
                            className="fill-slate-500 font-mono text-[10px]"
                          >
                            {truncateLabel(p.d.label, 12)}
                          </text>
                        )}
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={isHovered ? 6 : p.d.isAnomaly ? 5 : 3.5}
                          fill={p.d.isAnomaly ? '#d97706' : '#1d4ed8'}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                        <rect
                          x={p.x - Math.max(12, stepX / 2)}
                          y={padTop}
                          width={Math.max(24, stepX)}
                          height={plotH + 24}
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredIdx(p.idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                        />
                      </g>
                    );
                  })}
                </>
              );
            })()}
          </svg>
        ) : (
          /* Default Vertical Bar Chart */
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" role="img" aria-label={spec.title}>
            {yTicks.map((tv, i) => {
              const py = yToPx(tv);
              return (
                <g key={i}>
                  <line
                    x1={padLeft}
                    y1={py}
                    x2={width - padRight}
                    y2={py}
                    stroke={i === 0 ? '#cbd5e1' : '#e2e8f0'}
                    strokeDasharray={i === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 10}
                    y={py + 4}
                    textAnchor="end"
                    className="fill-slate-500 font-mono text-[10px] tabular-nums"
                  >
                    {formatCompactTick(tv, format)}
                  </text>
                </g>
              );
            })}

            {(() => {
              const colSlot = plotW / data.length;
              const barW = Math.min(48, Math.max(12, colSlot * 0.62));
              const needsAngledLabels = data.length > 8;

              return data.map((d, idx) => {
                const cx = padLeft + idx * colSlot + colSlot / 2;
                const x = cx - barW / 2;
                const valY = yToPx(d.value);
                const barH = Math.max(2, Math.abs(zeroY - valY));
                const barY = d.value >= 0 ? valY : zeroY;
                const isHovered = hoveredIdx === idx;
                const fill = d.isAnomaly
                  ? '#d97706'
                  : d.isHighlighted || !spec.highlightTopN
                    ? '#1d4ed8'
                    : '#94a3b8';

                return (
                  <g
                    key={d.label}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <rect
                      x={padLeft + idx * colSlot}
                      y={padTop}
                      width={colSlot}
                      height={plotH}
                      fill={isHovered ? '#f8fafc' : 'transparent'}
                    />
                    <rect
                      x={x}
                      y={barY}
                      width={barW}
                      height={barH}
                      rx={3}
                      fill={fill}
                      opacity={hoveredIdx === null || isHovered ? 1 : 0.65}
                    />
                    {(data.length <= 10 || isHovered) && (
                      <text
                        x={cx}
                        y={barY - 6}
                        textAnchor="middle"
                        className="fill-slate-700 font-mono text-[10px] font-medium tabular-nums"
                      >
                        {formatCompactTick(d.value, format)}
                      </text>
                    )}
                    <text
                      x={cx}
                      y={padTop + plotH + 16}
                      textAnchor={needsAngledLabels ? 'end' : 'middle'}
                      transform={needsAngledLabels ? `rotate(-28 ${cx} ${padTop + plotH + 16})` : undefined}
                      className={`text-[10.5px] ${
                        isHovered ? 'fill-slate-900 font-semibold' : 'fill-slate-600'
                      }`}
                    >
                      {truncateLabel(d.label, needsAngledLabels ? 12 : 14)}
                    </text>
                  </g>
                );
              });
            })()}
          </svg>
        )}
      </div>
    </div>
  );
};
