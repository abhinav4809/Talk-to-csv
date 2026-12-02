import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
} from 'lucide-react';
import type { ChartSpec, Dataset, ExecutiveReport } from '../types/analytics';
import {
  buildDatasetSummaryForAI,
  executeChartSpec,
  formatMetricValue,
} from '../lib/dataEngine';
import { InteractiveChart } from './InteractiveChart';

interface ExecutiveReportViewProps {
  dataset: Dataset;
  report: ExecutiveReport | null;
  onReportGenerated: (report: ExecutiveReport) => void;
}

export const ExecutiveReportView: React.FC<ExecutiveReportViewProps> = ({
  dataset,
  report,
  onReportGenerated,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const generateReport = async () => {
    setLoading(true);
    setError(null);
    try {
      // Precompute exact deterministic breakdowns across top dimensions and dates
      const numericCols = dataset.columns.filter(
        (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
      );
      const categoryCols = dataset.columns.filter((c) => c.type === 'category');
      const dateCols = dataset.columns.filter((c) => c.type === 'date');
      const primaryMetric = numericCols.find((c) => c.type === 'currency') || numericCols[0];

      const precomputedBreakdowns: Array<Record<string, unknown>> = [];

      if (primaryMetric) {
        for (const cat of categoryCols.slice(0, 2)) {
          const spec: ChartSpec = {
            chartType: 'horizontal_bar',
            title: `${primaryMetric.name} by ${cat.name}`,
            subtitle: `Top ${cat.name} segments`,
            xColumn: cat.name,
            yColumn: primaryMetric.name,
            aggregation: primaryMetric.type === 'percentage' ? 'avg' : 'sum',
            sortBy: 'value_desc',
            limit: 8,
            valueFormat:
              primaryMetric.type === 'currency'
                ? 'currency'
                : primaryMetric.type === 'percentage'
                  ? 'percent'
                  : 'number',
            xAxisLabel: cat.name,
            yAxisLabel: primaryMetric.name,
          };
          const computed = executeChartSpec(dataset, spec);
          precomputedBreakdowns.push({
            dimension: cat.name,
            metric: primaryMetric.name,
            aggregation: spec.aggregation,
            topSegments: computed.data,
          });
        }

        if (dateCols[0]) {
          const timeSpec: ChartSpec = {
            chartType: 'area',
            title: `${primaryMetric.name} Over Time`,
            subtitle: `Monthly trajectory across ${dateCols[0].name}`,
            xColumn: dateCols[0].name,
            yColumn: primaryMetric.name,
            aggregation: primaryMetric.type === 'percentage' ? 'avg' : 'sum',
            sortBy: 'label_asc',
            dateGranularity: 'month',
            valueFormat:
              primaryMetric.type === 'currency'
                ? 'currency'
                : primaryMetric.type === 'percentage'
                  ? 'percent'
                  : 'number',
            xAxisLabel: dateCols[0].name,
            yAxisLabel: primaryMetric.name,
          };
          const timeComputed = executeChartSpec(dataset, timeSpec);
          precomputedBreakdowns.push({
            dimension: dateCols[0].name,
            metric: primaryMetric.name,
            timeSeries: timeComputed.data,
          });
        }
      }

      const res = await fetch('/api/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetSummary: buildDatasetSummaryForAI(dataset),
          precomputedBreakdowns,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to generate automated report.');
      }

      onReportGenerated({
        id: `report-${Date.now()}`,
        generatedAt: new Date().toISOString(),
        ...json.report,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate report.');
    } finally {
      setLoading(false);
    }
  };

  const buildMarkdown = (rep: ExecutiveReport): string => {
    const lines: string[] = [
      `# ${rep.title}`,
      ``,
      `*Source: ${dataset.fileName} · ${dataset.rowCount.toLocaleString()} rows · Generated ${new Date(rep.generatedAt).toLocaleString()}*`,
      ``,
      `## Executive Summary`,
      rep.executiveSummary,
      ``,
    ];

    for (const sec of rep.sections) {
      lines.push(`## ${sec.heading}`);
      lines.push(sec.body);
      if (sec.bullets.length) {
        lines.push('');
        for (const b of sec.bullets) {
          lines.push(`- ${b}`);
        }
      }
      lines.push('');
    }

    if (rep.risksAndAnomalies.length) {
      lines.push(`## Risks & Anomalies`);
      for (const r of rep.risksAndAnomalies) {
        lines.push(`- ${r}`);
      }
      lines.push('');
    }

    if (rep.recommendations.length) {
      lines.push(`## Prioritized Recommendations`);
      for (const rec of rep.recommendations) {
        lines.push(`- **[${rec.priority}]** ${rec.action} — *Expected Impact:* ${rec.expectedImpact}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  };

  const handleCopyMarkdown = async () => {
    if (!report) return;
    await navigator.clipboard.writeText(buildMarkdown(report));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadMarkdown = () => {
    if (!report) return;
    const md = buildMarkdown(report);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_report.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const numericCols = dataset.columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
  );

  return (
    <div className="space-y-6">
      {/* Control Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Automated Executive Analytical Report
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Synthesized by Gemini directly from verified dataset aggregations and anomaly scans
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {report && (
            <>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .md</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print / PDF</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={generateReport}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : report ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            <span>{report ? 'Regenerate Report' : 'Generate Analytical Report'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading && !report && (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-blue-700" />
          <p className="mt-3 text-sm font-medium text-slate-800">
            Compiling segment breakdowns, anomaly diagnostics, and executive narrative...
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Ground-truth totals are calculated across all {dataset.rowCount.toLocaleString()} rows.
          </p>
        </div>
      )}

      {!loading && !report && (
        <div className="rounded-xl border border-slate-200 bg-white px-8 py-14 text-center">
          <FileText className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="mt-3 font-display text-lg font-semibold text-slate-900">
            Ready to build your analytical report
          </h3>
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-slate-600">
            Generate a structured brief covering top performing segments, time-series trajectory, statistical outliers, and strategic recommendations for <strong className="font-medium text-slate-900">{dataset.name}</strong>.
          </p>
          <button
            type="button"
            onClick={generateReport}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
          >
            <FileText className="h-4 w-4" />
            <span>Generate Analytical Report</span>
          </button>
        </div>
      )}

      {report && (
        <article className="mx-auto max-w-5xl rounded-xl border border-slate-200 bg-white px-8 py-9">
          {/* Report Masthead */}
          <div className="border-b border-slate-200 pb-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{dataset.fileName}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{dataset.rowCount.toLocaleString()} rows</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{dataset.columnCount} columns</span>
              <span aria-hidden="true">·</span>
              <span>Generated {new Date(report.generatedAt).toLocaleDateString()}</span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              {report.title}
            </h1>
          </div>

          {/* Dataset Snapshot Metrics */}
          {numericCols.length > 0 && (
            <div className="grid grid-cols-2 gap-4 border-b border-slate-200 py-6 sm:grid-cols-4">
              {numericCols.slice(0, 4).map((col) => (
                <div key={col.name}>
                  <div className="truncate text-xs font-medium text-slate-500">{col.name}</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                    {col.type === 'percentage'
                      ? formatMetricValue(col.mean ?? 0, 'percentage')
                      : formatMetricValue(col.sum ?? 0, col.type)}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    {col.type === 'percentage' ? 'Dataset average' : `Avg ${formatMetricValue(col.mean ?? 0, col.type)}`}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Executive Summary */}
          <section className="border-b border-slate-200 py-6">
            <h2 className="font-display text-base font-semibold text-slate-900">Executive Summary</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-700 whitespace-pre-line">
              {report.executiveSummary}
            </p>
          </section>

          {/* Analytical Sections with Live Embedded Charts */}
          <div className="divide-y divide-slate-200">
            {report.sections.map((section, idx) => {
              const chartResult = section.chartSpec
                ? executeChartSpec(dataset, section.chartSpec)
                : null;
              return (
                <section key={`${section.heading}-${idx}`} className="py-7 space-y-5">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900">
                      0{idx + 1}. {section.heading}
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-slate-700 whitespace-pre-line">
                      {section.body}
                    </p>
                    {section.bullets.length > 0 && (
                      <ul className="mt-3 space-y-1.5 text-sm text-slate-700">
                        {section.bullets.map((b, bIdx) => (
                          <li key={bIdx} className="flex items-start gap-2.5">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {chartResult && chartResult.data.length > 0 && (
                    <InteractiveChart result={chartResult} compact />
                  )}
                </section>
              );
            })}
          </div>

          {/* Risks & Anomalies */}
          {report.risksAndAnomalies.length > 0 && (
            <section className="border-t border-slate-200 py-6">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Risks, Outliers & Watchlist
              </h2>
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                {report.risksAndAnomalies.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Recommendations Table */}
          {report.recommendations.length > 0 && (
            <section className="border-t border-slate-200 pt-6">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Recommended Next Actions
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2 pr-4">Priority</th>
                      <th className="py-2 pr-4">Action</th>
                      <th className="py-2">Expected Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.recommendations.map((rec, idx) => (
                      <tr key={idx}>
                        <td className="py-3 pr-4 align-top font-mono text-xs font-semibold whitespace-nowrap">
                          <span
                            className={
                              rec.priority === 'High'
                                ? 'text-red-700'
                                : rec.priority === 'Medium'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                            }
                          >
                            {rec.priority}
                          </span>
                        </td>
                        <td className="py-3 pr-4 align-top font-medium text-slate-900">
                          {rec.action}
                        </td>
                        <td className="py-3 align-top text-slate-600">{rec.expectedImpact}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </article>
      )}
    </div>
  );
};
