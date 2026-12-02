import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Search } from 'lucide-react';
import type { Dataset } from '../types/analytics';
import { formatMetricValue } from '../lib/dataEngine';

interface DataGridExplorerProps {
  dataset: Dataset;
}

const PAGE_SIZE = 50;

export const DataGridExplorer: React.FC<DataGridExplorerProps> = ({ dataset }) => {
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  const filteredAndSorted = useMemo(() => {
    const query = search.trim().toLowerCase();
    let rows = dataset.rows;

    if (query) {
      rows = rows.filter((row) =>
        dataset.columns.some((col) => {
          const val = row[col.name];
          return val !== null && val !== undefined && String(val).toLowerCase().includes(query);
        }),
      );
    }

    if (sortCol) {
      rows = [...rows].sort((a, b) => {
        const av = a[sortCol];
        const bv = b[sortCol];
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        if (typeof av === 'number' && typeof bv === 'number') {
          return sortDir === 'asc' ? av - bv : bv - av;
        }
        return sortDir === 'asc'
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av));
      });
    }

    return rows;
  }, [dataset.rows, dataset.columns, search, sortCol, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filteredAndSorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleSort = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colName);
      setSortDir('desc');
    }
    setPage(0);
  };

  const handleExportCsv = () => {
    const headers = dataset.columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(',');
    const lines = filteredAndSorted.map((row) =>
      dataset.columns
        .map((c) => {
          const val = row[c.name];
          if (val === null || val === undefined) return '';
          if (typeof val === 'number') return String(val);
          return `"${String(val).replace(/"/g, '""')}"`;
        })
        .join(','),
    );
    const blob = new Blob([[headers, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_filtered.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const numericCols = dataset.columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
  );

  return (
    <div className="space-y-5">
      {/* Top KPI Summary Strip */}
      {numericCols.length > 0 && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {numericCols.slice(0, 4).map((col) => (
            <div key={col.name} className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
              <div className="truncate text-xs font-medium text-slate-500">{col.name}</div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {col.type === 'percentage'
                  ? formatMetricValue(col.mean ?? 0, 'percentage')
                  : formatMetricValue(col.sum ?? 0, col.type)}
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>
                  {col.type === 'percentage' ? 'Mean' : 'Total'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Avg {formatMetricValue(col.mean ?? 0, col.type)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Search & Export Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Filter rows across all columns..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="tabular-nums">
              Showing {filteredAndSorted.length.toLocaleString()} of {dataset.rowCount.toLocaleString()} rows
            </span>
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* High-Density Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80">
                <th className="w-12 px-4 py-2.5 font-mono text-[11px] font-medium text-slate-400">#</th>
                {dataset.columns.map((col) => {
                  const isNumeric = col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                  const isSorted = sortCol === col.name;
                  return (
                    <th
                      key={col.name}
                      className={`px-3 py-2.5 font-medium text-slate-700 ${isNumeric ? 'text-right' : 'text-left'}`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(col.name)}
                        className={`inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap ${
                          isNumeric ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span>{col.name}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="h-3 w-3 text-blue-700" />
                          ) : (
                            <ArrowDown className="h-3 w-3 text-blue-700" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 text-slate-300" />
                        )}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={dataset.columns.length + 1} className="px-4 py-10 text-center text-sm text-slate-500">
                    No rows match "{search}".
                  </td>
                </tr>
              ) : (
                pageRows.map((row, idx) => (
                  <tr key={safePage * PAGE_SIZE + idx} className="h-9.5 transition-colors hover:bg-slate-50/80">
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
                      {safePage * PAGE_SIZE + idx + 1}
                    </td>
                    {dataset.columns.map((col) => {
                      const val = row[col.name];
                      const isNumeric = col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                      return (
                        <td
                          key={col.name}
                          className={`max-w-[220px] truncate px-3 py-2 ${
                            isNumeric
                              ? 'text-right font-mono text-slate-800 tabular-nums'
                              : 'text-slate-700'
                          }`}
                        >
                          {val === null || val === undefined ? (
                            <span className="text-slate-300">—</span>
                          ) : typeof val === 'number' && isNumeric ? (
                            formatMetricValue(val, col.type)
                          ) : (
                            String(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs text-slate-600">
            <span className="tabular-nums">
              Page {safePage + 1} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-md border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="rounded-md border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
