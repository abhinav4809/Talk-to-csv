import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart2,
  Loader2,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type {
  AnomalyNarrative,
  ChartSpec,
  Dataset,
  StatisticalFinding,
} from '../types/analytics';
import {
  buildDatasetSummaryForAI,
  executeChartSpec,
  formatMetricValue,
} from '../lib/dataEngine';
import { InteractiveChart } from './InteractiveChart';

interface AnomalyPanelProps {
  dataset: Dataset;
  narratives: Record<string, AnomalyNarrative>;
  onNarrativesLoaded: (map: Record<string, AnomalyNarrative>) => void;
  onAskAboutFinding: (question: string, spec?: ChartSpec) => void;
}

export const AnomalyPanel: React.FC<AnomalyPanelProps> = ({
  dataset,
  narratives,
  onNarrativesLoaded,
  onAskAboutFinding,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeChartFindingId, setActiveChartFindingId] = useState<string | null>(
    dataset.findings.find((f) => f.suggestedChartSpec)?.id || null,
  );
  const [filterKind, setFilterKind] = useState<'all' | StatisticalFinding['kind']>('all');

  const findings = dataset.findings;
  const filteredFindings =
    filterKind === 'all' ? findings : findings.filter((f) => f.kind === filterKind);

  const hasAiNotes = Object.keys(narratives).length > 0;

  const handleSynthesize = async () => {
    if (!findings.length) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/anomalies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetSummary: buildDatasetSummaryForAI(dataset),
          findings: findings.map((f) => ({
            id: f.id,
            kind: f.kind,
            severity: f.severity,
            title: f.title,
            column: f.column,
            metricValue: f.metricValue,
            expectedRange: f.expectedRange,
            summary: f.summary,
            affectedRows: f.affectedRows,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to synthesize anomaly explanations.');
      }
      const nextMap: Record<string, AnomalyNarrative> = {};
      for (const item of json.interpretations || []) {
        nextMap[item.findingId] = item;
      }
      onNarrativesLoaded(nextMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach analysis service.');
    } finally {
      setLoading(false);
    }
  };

  const activeFinding = findings.find((f) => f.id === activeChartFindingId);
  const activeChartResult =
    activeFinding?.suggestedChartSpec ? executeChartSpec(dataset, activeFinding.suggestedChartSpec) : null;

  const severityLabel = (sev: StatisticalFinding['severity']) => {
    if (sev === 'high') return { text: 'High priority', cls: 'text-red-700' };
    if (sev === 'medium') return { text: 'Moderate signal', cls: 'text-amber-700' };
    return { text: 'Informational', cls: 'text-slate-600' };
  };

  const kindLabel = (kind: StatisticalFinding['kind']) => {
    switch (kind) {
      case 'outlier':
        return 'Statistical Outlier';
      case 'trend':
        return 'Time-Series Trend';
      case 'concentration':
        return 'Segment Concentration';
      case 'quality':
        return 'Data Quality';
      default:
        return 'Volatility';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Trends, Outliers & Statistical Diagnostics
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Automated IQR, Z-score, time-series inflection, and concentration scans across{' '}
            <span className="tabular-nums">{dataset.rowCount.toLocaleString()}</span> records
          </p>
        </div>

        <button
          type="button"
          onClick={handleSynthesize}
          disabled={loading || findings.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>{hasAiNotes ? 'Refresh Root-Cause Analysis' : 'Explain Causes with Gemini'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Segmented Kind Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
          {(
            [
              ['all', `All Signals (${findings.length})`],
              ['outlier', 'Outliers'],
              ['trend', 'Trends'],
              ['concentration', 'Concentration'],
              ['quality', 'Quality'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterKind(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filterKind === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filteredFindings.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <TrendingUp className="mx-auto h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-800">No signals in this category</p>
          <p className="mt-1 text-xs text-slate-500">
            All inspected columns in this view fall within normal statistical bounds.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Findings List */}
          <div className="space-y-4 xl:col-span-7">
            {filteredFindings.map((finding) => {
              const sev = severityLabel(finding.severity);
              const aiNote = narratives[finding.id];
              const isSelected = activeChartFindingId === finding.id;

              return (
                <div
                  key={finding.id}
                  className={`rounded-xl border bg-white p-5 transition-colors ${
                    isSelected ? 'border-blue-600' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          finding.severity === 'high'
                            ? 'text-red-600'
                            : finding.severity === 'medium'
                              ? 'text-amber-600'
                              : 'text-slate-500'
                        }`}
                      />
                      <span className={`font-semibold ${sev.cls}`}>{sev.text}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-500">{kindLabel(finding.kind)}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-slate-700">{finding.column}</span>
                    </div>

                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {finding.metricValue}
                    </span>
                  </div>

                  <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                    {finding.title}
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{finding.summary}</p>

                  {finding.expectedRange && (
                    <p className="mt-2 font-mono text-xs text-slate-500 tabular-nums">
                      Normal range: {finding.expectedRange}
                    </p>
                  )}

                  {finding.affectedRows.length > 0 && (
                    <div className="mt-3 overflow-x-auto border-t border-slate-100 pt-3">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-slate-400">
                            <th className="pb-1.5 font-medium">Record / Segment</th>
                            <th className="pb-1.5 text-right font-medium">Observed</th>
                            <th className="pb-1.5 text-right font-medium">Deviation</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {finding.affectedRows.slice(0, 4).map((r, i) => {
                            const colMeta = dataset.columns.find((c) => c.name === finding.column);
                            return (
                              <tr key={`${r.label}-${i}`}>
                                <td className="py-1.5 font-medium text-slate-800">{r.label}</td>
                                <td className="py-1.5 text-right font-mono text-slate-900 tabular-nums">
                                  {typeof r.value === 'number'
                                    ? formatMetricValue(r.value, colMeta?.type || 'number')
                                    : r.value}
                                </td>
                                <td className="py-1.5 text-right font-mono text-amber-700 tabular-nums">
                                  {r.deviation || '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {aiNote && (
                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-700">
                      <div>
                        <span className="font-semibold text-slate-900">Business Impact: </span>
                        {aiNote.businessImpact}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900">Probable Cause: </span>
                        {aiNote.probableCause}
                      </div>
                      <div>
                        <span className="font-semibold text-blue-800">Recommended Check: </span>
                        {aiNote.recommendedAction}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                    {finding.suggestedChartSpec && (
                      <button
                        type="button"
                        onClick={() => setActiveChartFindingId(finding.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                      >
                        <BarChart2 className="h-3.5 w-3.5" />
                        <span>Preview Chart</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onAskAboutFinding(
                          `Investigate "${finding.title}" in ${finding.column}: ${finding.summary} Explain what is driving these outlier records.`,
                          finding.suggestedChartSpec,
                        )
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      <span>Ask Follow-Up</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Sticky Right-Hand Signal Chart Preview */}
          <div className="xl:col-span-5">
            <div className="sticky top-6">
              {activeChartResult ? (
                <InteractiveChart result={activeChartResult} compact />
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                  <p className="text-sm font-medium text-slate-700">Select a signal to visualize</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Click Preview Chart on any outlier or trend card to inspect its distribution.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
