import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  AggregationType,
  ChartSpec,
  ColumnProfile,
  ColumnType,
  ComputedChartDatum,
  ComputedQueryResult,
  Dataset,
  StatisticalFinding,
} from '../types/analytics';

type RawRow = Record<string, unknown>;
type CleanRow = Record<string, string | number | boolean | null>;

const CURRENCY_HINT_RE = /revenue|sales|price|cost|profit|mrr|arr|spend|budget|income|amount|fee|salary|margin_usd|value/i;
const PERCENT_HINT_RE = /rate|margin|pct|percent|share|ratio|discount|churn|conversion|growth|roi/i;

export function parseNumericValue(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'boolean') return null;

  const str = String(val).trim();
  if (!str) return null;

  // Reject pure date-like strings such as 2025-01-15 or 01/15/2025
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(str) || /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(str)) {
    return null;
  }

  const isAccountingNeg = /^\(.*\)$/.test(str);
  const cleaned = str
    .replace(/[()]/g, '')
    .replace(/[$€£¥₹,\s]/g, '')
    .replace(/%$/, '');

  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isAccountingNeg ? -num : num;
}

export function parseDateValue(val: unknown): Date | null {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s || s.length < 6) return null;

  // Match common date patterns before calling Date.parse to avoid false positives on pure numbers
  const looksLikeDate =
    /^\d{4}[-/]\d{1,2}([-/]\d{1,2})?([T\s].*)?$/.test(s) ||
    /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s) ||
    /^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$/.test(s) ||
    /^\d{4}-Q[1-4]$/i.test(s);

  if (!looksLikeDate) return null;

  if (/^\d{4}-Q([1-4])$/i.test(s)) {
    const [, y, q] = s.match(/^(\d{4})-Q([1-4])$/i) || [];
    if (y && q) {
      return new Date(Number(y), (Number(q) - 1) * 3, 1);
    }
  }

  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getFullYear() < 1900 || parsed.getFullYear() > 2100) return null;
  return parsed;
}

function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

function normalizeRows(rawRows: RawRow[]): { headers: string[]; rows: CleanRow[] } {
  if (!rawRows.length) return { headers: [], rows: [] };

  const headerSet = new Set<string>();
  for (const row of rawRows) {
    for (const key of Object.keys(row)) {
      const cleanKey = key.trim();
      if (cleanKey && !cleanKey.startsWith('__EMPTY')) {
        headerSet.add(cleanKey);
      }
    }
  }
  const headers = Array.from(headerSet);

  const rows: CleanRow[] = rawRows
    .map((raw) => {
      const out: CleanRow = {};
      let hasAnyValue = false;
      for (const h of headers) {
        const val = raw[h];
        if (val === undefined || val === null || val === '') {
          out[h] = null;
        } else if (val instanceof Date) {
          out[h] = formatDateISO(val);
          hasAnyValue = true;
        } else if (typeof val === 'number') {
          out[h] = Number.isFinite(val) ? val : null;
          if (out[h] !== null) hasAnyValue = true;
        } else if (typeof val === 'boolean') {
          out[h] = val;
          hasAnyValue = true;
        } else {
          const s = String(val).trim();
          out[h] = s === '' ? null : s;
          if (out[h] !== null) hasAnyValue = true;
        }
      }
      return hasAnyValue ? out : null;
    })
    .filter((r): r is CleanRow => r !== null);

  return { headers, rows };
}

function inferAndProfileColumns(headers: string[], rows: CleanRow[]): { columns: ColumnProfile[]; cleanRows: CleanRow[] } {
  const cleanRows: CleanRow[] = rows.map((r) => ({ ...r }));
  const columns: ColumnProfile[] = [];

  for (const col of headers) {
    const rawValues = rows.map((r) => r[col]);
    const nonNull = rawValues.filter((v) => v !== null && v !== undefined && v !== '');
    const nullCount = rawValues.length - nonNull.length;

    let numMatches = 0;
    let currencySymbolHits = 0;
    let percentSymbolHits = 0;
    let dateMatches = 0;
    let boolMatches = 0;

    for (const v of nonNull) {
      const str = String(v);
      if (typeof v === 'boolean' || /^(true|false|yes|no)$/i.test(str)) {
        boolMatches++;
      }
      if (/[$€£¥₹]/.test(str)) currencySymbolHits++;
      if (/%$/.test(str)) percentSymbolHits++;
      if (parseNumericValue(v) !== null) numMatches++;
      if (parseDateValue(v) !== null) dateMatches++;
    }

    const total = nonNull.length || 1;
    let colType: ColumnType = 'text';

    if (nonNull.length > 0) {
      if (numMatches / total >= 0.85) {
        if (currencySymbolHits / total >= 0.2 || CURRENCY_HINT_RE.test(col)) {
          colType = 'currency';
        } else if (percentSymbolHits / total >= 0.2 || PERCENT_HINT_RE.test(col)) {
          colType = 'percentage';
        } else {
          colType = 'number';
        }
      } else if (dateMatches / total >= 0.8) {
        colType = 'date';
      } else if (boolMatches / total >= 0.9) {
        colType = 'boolean';
      } else {
        const uniqueSet = new Set(nonNull.map((v) => String(v)));
        if (uniqueSet.size <= Math.max(40, rows.length * 0.35)) {
          colType = 'category';
        } else {
          colType = 'text';
        }
      }
    }

    // Normalize numeric & date values in cleanRows so downstream math is exact
    const numericValues: number[] = [];
    const dateStrings: string[] = [];
    const freqMap = new Map<string, number>();

    for (let i = 0; i < cleanRows.length; i++) {
      const val = cleanRows[i][col];
      if (val === null || val === undefined || val === '') continue;

      if (colType === 'number' || colType === 'currency' || colType === 'percentage') {
        const num = parseNumericValue(val);
        if (num !== null) {
          cleanRows[i][col] = num;
          numericValues.push(num);
        } else {
          cleanRows[i][col] = null;
        }
      } else if (colType === 'date') {
        const d = parseDateValue(val);
        if (d) {
          const iso = formatDateISO(d);
          cleanRows[i][col] = iso;
          dateStrings.push(iso);
        }
      } else {
        const s = String(val);
        freqMap.set(s, (freqMap.get(s) || 0) + 1);
      }
    }

    const uniqueValues = new Set(
      cleanRows
        .map((r) => r[col])
        .filter((v) => v !== null && v !== undefined)
        .map((v) => String(v)),
    );

    const profile: ColumnProfile = {
      name: col,
      type: colType,
      nonNullCount: nonNull.length,
      nullCount,
      uniqueCount: uniqueValues.size,
      sampleValues: Array.from(uniqueValues).slice(0, 5),
    };

    if (numericValues.length > 0) {
      const sorted = [...numericValues].sort((a, b) => a - b);
      const sum = numericValues.reduce((acc, v) => acc + v, 0);
      const mean = sum / numericValues.length;
      const variance =
        numericValues.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, numericValues.length);
      const stdDev = Math.sqrt(variance);
      const q1 = quantile(sorted, 0.25);
      const median = quantile(sorted, 0.5);
      const q3 = quantile(sorted, 0.75);
      const iqr = q3 - q1;
      const lowerFence = q1 - 1.5 * iqr;
      const upperFence = q3 + 1.5 * iqr;
      const outlierCount =
        iqr > 0
          ? numericValues.filter((v) => v < lowerFence || v > upperFence).length
          : numericValues.filter((v) => stdDev > 0 && Math.abs((v - mean) / stdDev) >= 2.5).length;

      profile.sum = sum;
      profile.mean = mean;
      profile.median = median;
      profile.stdDev = stdDev;
      profile.min = sorted[0];
      profile.max = sorted[sorted.length - 1];
      profile.q1 = q1;
      profile.q3 = q3;
      profile.iqr = iqr;
      profile.outlierCount = outlierCount;
    }

    if (dateStrings.length > 0) {
      const sortedDates = [...dateStrings].sort();
      profile.minDate = sortedDates[0];
      profile.maxDate = sortedDates[sortedDates.length - 1];
    }

    if (freqMap.size > 0) {
      profile.topValues = Array.from(freqMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([value, count]) => ({
          value,
          count,
          share: nonNull.length > 0 ? (count / nonNull.length) * 100 : 0,
        }));
    }

    columns.push(profile);
  }

  return { columns, cleanRows };
}

function detectStatisticalFindings(columns: ColumnProfile[], rows: CleanRow[]): StatisticalFinding[] {
  const findings: StatisticalFinding[] = [];
  const numericCols = columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
  );
  const categoryCols = columns.filter((c) => c.type === 'category');
  const dateCols = columns.filter((c) => c.type === 'date');
  const primaryDim = categoryCols[0]?.name || columns[0]?.name;
  const primaryMetric =
    numericCols.find((c) => c.type === 'currency') || numericCols[0];

  // 1. Numeric Outlier Detection (IQR + Z-score)
  for (const col of numericCols.slice(0, 5)) {
    if (
      col.mean === undefined ||
      col.stdDev === undefined ||
      col.q1 === undefined ||
      col.q3 === undefined ||
      col.iqr === undefined
    ) {
      continue;
    }

    const useIqr = col.iqr > 0;
    const lowerFence = useIqr ? col.q1 - 1.5 * col.iqr : col.mean - 2.5 * col.stdDev;
    const upperFence = useIqr ? col.q3 + 1.5 * col.iqr : col.mean + 2.5 * col.stdDev;

    const outliers: StatisticalFinding['affectedRows'] = [];
    for (let i = 0; i < rows.length; i++) {
      const val = rows[i][col.name];
      if (typeof val !== 'number') continue;
      if (val < lowerFence || val > upperFence) {
        const z = col.stdDev > 0 ? (val - col.mean) / col.stdDev : 0;
        const pctDiff = col.mean !== 0 ? ((val - col.mean) / Math.abs(col.mean)) * 100 : 0;
        const rowLabel =
          primaryDim && rows[i][primaryDim] != null
            ? `${String(rows[i][primaryDim])} (Row ${i + 1})`
            : `Row ${i + 1}`;
        outliers.push({
          rowIndex: i + 1,
          label: rowLabel,
          value: val,
          deviation: `${pctDiff >= 0 ? '+' : ''}${pctDiff.toFixed(0)}% vs avg (z=${z.toFixed(1)})`,
        });
      }
    }

    if (outliers.length > 0 && outliers.length <= Math.max(15, rows.length * 0.15)) {
      const sortedOutliers = [...outliers].sort(
        (a, b) => Math.abs(Number(b.value) - (col.mean || 0)) - Math.abs(Number(a.value) - (col.mean || 0)),
      );
      const topOutlier = sortedOutliers[0];
      const maxZ = col.stdDev > 0 ? Math.abs((Number(topOutlier.value) - col.mean) / col.stdDev) : 0;

      findings.push({
        id: `outlier-${col.name}`,
        kind: 'outlier',
        severity: maxZ >= 3 || outliers.length >= 3 ? 'high' : 'medium',
        title: `Statistical outliers detected in ${col.name}`,
        column: col.name,
        dimensionColumn: primaryDim,
        metricValue: `${outliers.length} outlier ${outliers.length === 1 ? 'record' : 'records'}`,
        expectedRange: `${formatMetricValue(lowerFence, col.type)} to ${formatMetricValue(upperFence, col.type)}`,
        summary: `Peak anomaly at ${topOutlier.label} (${formatMetricValue(Number(topOutlier.value), col.type)}, ${topOutlier.deviation}).`,
        affectedRows: sortedOutliers.slice(0, 6),
        suggestedChartSpec: primaryDim
          ? {
              chartType: 'bar',
              title: `${col.name} by ${primaryDim} (Outlier Distribution)`,
              subtitle: `Comparing ${col.name} across ${primaryDim} segments`,
              xColumn: primaryDim,
              yColumn: col.name,
              aggregation: 'avg',
              sortBy: 'value_desc',
              limit: 12,
              highlightTopN: 1,
              valueFormat: col.type === 'currency' ? 'currency' : col.type === 'percentage' ? 'percent' : 'number',
              xAxisLabel: primaryDim,
              yAxisLabel: `Avg ${col.name}`,
            }
          : undefined,
      });
    }
  }

  // 2. Time-series Trend & Period Inflection
  if (dateCols.length > 0 && primaryMetric) {
    const dateCol = dateCols[0];
    const monthlyTotals = new Map<string, number>();

    for (const row of rows) {
      const d = row[dateCol.name];
      const v = row[primaryMetric.name];
      if (typeof d === 'string' && typeof v === 'number') {
        const monthKey = d.slice(0, 7); // YYYY-MM
        monthlyTotals.set(monthKey, (monthlyTotals.get(monthKey) || 0) + v);
      }
    }

    const series = Array.from(monthlyTotals.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (series.length >= 3) {
      const firstVal = series[0][1];
      const lastVal = series[series.length - 1][1];
      const overallChange = firstVal !== 0 ? ((lastVal - firstVal) / Math.abs(firstVal)) * 100 : 0;

      // Find largest period-over-period jump or drop
      let maxDeltaPct = 0;
      let inflectionPeriod = '';
      let inflectionVal = 0;
      for (let i = 1; i < series.length; i++) {
        const prev = series[i - 1][1];
        const curr = series[i][1];
        if (prev !== 0) {
          const delta = ((curr - prev) / Math.abs(prev)) * 100;
          if (Math.abs(delta) > Math.abs(maxDeltaPct)) {
            maxDeltaPct = delta;
            inflectionPeriod = series[i][0];
            inflectionVal = curr;
          }
        }
      }

      findings.push({
        id: `trend-${primaryMetric.name}`,
        kind: 'trend',
        severity: Math.abs(overallChange) >= 20 || Math.abs(maxDeltaPct) >= 35 ? 'high' : 'medium',
        title: `${overallChange >= 0 ? 'Upward' : 'Downward'} trend in ${primaryMetric.name} over time`,
        column: primaryMetric.name,
        dimensionColumn: dateCol.name,
        metricValue: `${overallChange >= 0 ? '+' : ''}${overallChange.toFixed(1)}% net change`,
        expectedRange: `${series[0][0]} to ${series[series.length - 1][0]}`,
        summary: `Monthly ${primaryMetric.name} shifted ${overallChange >= 0 ? 'up' : 'down'} ${Math.abs(overallChange).toFixed(1)}% across ${series.length} periods, with the sharpest ${maxDeltaPct >= 0 ? 'surge' : 'drop'} (${maxDeltaPct >= 0 ? '+' : ''}${maxDeltaPct.toFixed(1)}%) in ${inflectionPeriod}.`,
        affectedRows: [
          {
            rowIndex: 0,
            label: `Inflection: ${inflectionPeriod}`,
            value: inflectionVal,
            deviation: `${maxDeltaPct >= 0 ? '+' : ''}${maxDeltaPct.toFixed(1)}% MoM`,
          },
        ],
        suggestedChartSpec: {
          chartType: 'area',
          title: `${primaryMetric.name} Monthly Trend`,
          subtitle: `Aggregated by month across ${dateCol.name}`,
          xColumn: dateCol.name,
          yColumn: primaryMetric.name,
          aggregation: 'sum',
          sortBy: 'label_asc',
          dateGranularity: 'month',
          valueFormat:
            primaryMetric.type === 'currency'
              ? 'currency'
              : primaryMetric.type === 'percentage'
              ? 'percent'
              : 'number',
          xAxisLabel: 'Month',
          yAxisLabel: primaryMetric.name,
        },
      });
    }
  }

  // 3. Pareto / Concentration Skew across primary categorical dimension
  if (primaryDim && primaryMetric && primaryMetric.sum && primaryMetric.sum > 0) {
    const groupTotals = new Map<string, number>();
    for (const row of rows) {
      const k = row[primaryDim];
      const v = row[primaryMetric.name];
      if (k != null && typeof v === 'number') {
        const key = String(k);
        groupTotals.set(key, (groupTotals.get(key) || 0) + v);
      }
    }

    const sortedGroups = Array.from(groupTotals.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedGroups.length >= 4) {
      const top2Sum = sortedGroups[0][1] + sortedGroups[1][1];
      const top2Share = (top2Sum / primaryMetric.sum) * 100;
      if (top2Share >= 45) {
        findings.push({
          id: `concentration-${primaryDim}`,
          kind: 'concentration',
          severity: top2Share >= 65 ? 'high' : 'low',
          title: `High segment concentration in ${primaryDim}`,
          column: primaryMetric.name,
          dimensionColumn: primaryDim,
          metricValue: `${top2Share.toFixed(1)}% in top 2`,
          summary: `${sortedGroups[0][0]} and ${sortedGroups[1][0]} account for ${top2Share.toFixed(1)}% of total ${primaryMetric.name} across ${sortedGroups.length} ${primaryDim} segments.`,
          affectedRows: sortedGroups.slice(0, 3).map(([label, val], idx) => ({
            rowIndex: idx + 1,
            label,
            value: val,
            deviation: `${((val / primaryMetric.sum!) * 100).toFixed(1)}% share`,
          })),
          suggestedChartSpec: {
            chartType: 'horizontal_bar',
            title: `${primaryMetric.name} Concentration by ${primaryDim}`,
            subtitle: `Top segments driving total ${primaryMetric.name}`,
            xColumn: primaryDim,
            yColumn: primaryMetric.name,
            aggregation: 'sum',
            sortBy: 'value_desc',
            limit: 8,
            highlightTopN: 2,
            valueFormat:
              primaryMetric.type === 'currency'
                ? 'currency'
                : primaryMetric.type === 'percentage'
                ? 'percent'
                : 'number',
            xAxisLabel: primaryMetric.name,
            yAxisLabel: primaryDim,
          },
        });
      }
    }
  }

  // 4. Data Quality / Missingness Flags
  for (const col of columns) {
    const missingPct = rows.length > 0 ? (col.nullCount / rows.length) * 100 : 0;
    if (missingPct >= 5) {
      findings.push({
        id: `quality-${col.name}`,
        kind: 'quality',
        severity: missingPct >= 20 ? 'high' : 'low',
        title: `Missing values in ${col.name}`,
        column: col.name,
        metricValue: `${missingPct.toFixed(1)}% empty`,
        summary: `${col.nullCount.toLocaleString()} of ${rows.length.toLocaleString()} rows have null or blank entries in "${col.name}".`,
        affectedRows: [],
      });
    }
  }

  return findings;
}

function buildSuggestedQuestions(columns: ColumnProfile[]): string[] {
  const numericCols = columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
  );
  const categoryCols = columns.filter((c) => c.type === 'category');
  const dateCols = columns.filter((c) => c.type === 'date');

  const metric = numericCols.find((c) => c.type === 'currency') || numericCols[0];
  const secondary = numericCols.find((c) => c.name !== metric?.name);
  const dim = categoryCols[0];
  const dim2 = categoryCols[1];
  const dateCol = dateCols[0];

  const questions: string[] = [];

  if (dim && metric) {
    questions.push(
      `Show me the top five ${dim.name.toLowerCase()}s based on ${metric.name.toLowerCase()} and explain why they are performing well.`,
    );
  }
  if (dateCol && metric) {
    questions.push(
      `How has ${metric.name.toLowerCase()} trended over time, and where are the biggest spikes or drops?`,
    );
  }
  if (dim2 && metric) {
    questions.push(
      `Compare ${metric.name.toLowerCase()} across ${dim2.name.toLowerCase()} segments and highlight underperformers.`,
    );
  }
  if (metric && secondary) {
    questions.push(
      `Which records show unusual outliers in ${metric.name.toLowerCase()} or ${secondary.name.toLowerCase()}?`,
    );
  }

  if (questions.length === 0) {
    questions.push('Summarize the key distributions and patterns in this dataset.');
  }

  return questions.slice(0, 4);
}

export function buildDatasetFromRows(params: {
  id: string;
  name: string;
  fileName: string;
  rawRows: RawRow[];
  sheetName?: string;
  availableSheets?: string[];
  isSample?: boolean;
  customQuestions?: string[];
}): Dataset {
  const { headers, rows } = normalizeRows(params.rawRows);
  const { columns, cleanRows } = inferAndProfileColumns(headers, rows);
  const findings = detectStatisticalFindings(columns, cleanRows);
  const suggestedQuestions = params.customQuestions || buildSuggestedQuestions(columns);

  return {
    id: params.id,
    name: params.name,
    fileName: params.fileName,
    sheetName: params.sheetName,
    availableSheets: params.availableSheets,
    rowCount: cleanRows.length,
    columnCount: columns.length,
    columns,
    rows: cleanRows,
    findings,
    suggestedQuestions,
    loadedAt: new Date().toISOString(),
    isSample: params.isSample,
  };
}

export async function parseUploadedFile(
  file: File,
  preferredSheet?: string,
): Promise<{ dataset: Dataset; workbookBuffer?: ArrayBuffer }> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const baseName = file.name.replace(/\.[^.]+$/, '');

  if (ext === 'csv' || ext === 'tsv') {
    const text = await file.text();
    const parsed = Papa.parse<RawRow>(text, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });

    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`Could not parse CSV: ${parsed.errors[0].message}`);
    }

    const dataset = buildDatasetFromRows({
      id: `upload-${Date.now()}`,
      name: baseName,
      fileName: file.name,
      rawRows: parsed.data,
    });
    return { dataset };
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    const sheets = workbook.SheetNames;
    if (!sheets.length) {
      throw new Error('The uploaded Excel workbook contains no sheets.');
    }

    const targetSheet = preferredSheet && sheets.includes(preferredSheet) ? preferredSheet : sheets[0];
    const worksheet = workbook.Sheets[targetSheet];
    const rawRows = XLSX.utils.sheet_to_json<RawRow>(worksheet, { defval: null });

    const dataset = buildDatasetFromRows({
      id: `upload-${Date.now()}`,
      name: baseName,
      fileName: file.name,
      rawRows,
      sheetName: targetSheet,
      availableSheets: sheets,
    });

    return { dataset, workbookBuffer: buffer };
  }

  throw new Error('Unsupported file type. Please upload a .csv, .tsv, .xlsx, or .xls file.');
}

export function parseWorkbookSheet(
  buffer: ArrayBuffer,
  fileName: string,
  sheetName: string,
): Dataset {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheets = workbook.SheetNames;
  const targetSheet = sheets.includes(sheetName) ? sheetName : sheets[0];
  const worksheet = workbook.Sheets[targetSheet];
  const rawRows = XLSX.utils.sheet_to_json<RawRow>(worksheet, { defval: null });
  const baseName = fileName.replace(/\.[^.]+$/, '');

  return buildDatasetFromRows({
    id: `upload-${Date.now()}`,
    name: baseName,
    fileName,
    rawRows,
    sheetName: targetSheet,
    availableSheets: sheets,
  });
}

function formatDateBucket(isoDate: string, granularity: ChartSpec['dateGranularity']): string {
  if (!isoDate || isoDate.length < 7) return isoDate;
  if (granularity === 'year') return isoDate.slice(0, 4);
  if (granularity === 'quarter') {
    const year = isoDate.slice(0, 4);
    const month = Number(isoDate.slice(5, 7));
    const q = Math.ceil(month / 3);
    return `${year}-Q${q}`;
  }
  if (granularity === 'month' || granularity === 'auto') {
    return isoDate.slice(0, 7);
  }
  return isoDate.slice(0, 10);
}

export function executeChartSpec(dataset: Dataset, rawSpec: ChartSpec): ComputedQueryResult {
  // Ensure columns exist in dataset, falling back gracefully
  const numericCols = dataset.columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
  );
  const dimCols = dataset.columns.filter((c) => c.type === 'category' || c.type === 'date' || c.type === 'text');

  const xColProfile =
    dataset.columns.find((c) => c.name.toLowerCase() === rawSpec.xColumn?.toLowerCase()) ||
    dimCols[0] ||
    dataset.columns[0];

  const yColProfile =
    dataset.columns.find((c) => c.name.toLowerCase() === rawSpec.yColumn?.toLowerCase()) ||
    numericCols[0] ||
    dataset.columns[0];

  const secondaryColProfile = rawSpec.secondaryYColumn
    ? dataset.columns.find((c) => c.name.toLowerCase() === rawSpec.secondaryYColumn?.toLowerCase())
    : undefined;

  const spec: ChartSpec = {
    ...rawSpec,
    xColumn: xColProfile.name,
    yColumn: yColProfile.name,
    secondaryYColumn: secondaryColProfile?.name,
    aggregation:
      yColProfile.type === 'number' || yColProfile.type === 'currency' || yColProfile.type === 'percentage'
        ? rawSpec.aggregation || 'sum'
        : 'count',
  };

  // Apply filters
  let filteredRows = dataset.rows;
  if (spec.filters && spec.filters.length > 0) {
    filteredRows = dataset.rows.filter((row) => {
      return spec.filters!.every((f) => {
        const colMatch = dataset.columns.find((c) => c.name.toLowerCase() === f.column.toLowerCase());
        if (!colMatch) return true;
        const cellVal = row[colMatch.name];
        if (cellVal === null || cellVal === undefined) return false;
        const fValLower = String(f.value).toLowerCase();
        const cellLower = String(cellVal).toLowerCase();

        switch (f.operator) {
          case 'eq':
            return cellLower === fValLower;
          case 'neq':
            return cellLower !== fValLower;
          case 'contains':
            return cellLower.includes(fValLower);
          case 'gt':
            return Number(cellVal) > Number(f.value);
          case 'lt':
            return Number(cellVal) < Number(f.value);
          default:
            return true;
        }
      });
    });
  }

  // Fallback if filter eliminated all rows
  if (filteredRows.length === 0) {
    filteredRows = dataset.rows;
  }

  // Supporting columns for rich contextual drilldown
  const supportingNumCols = numericCols
    .filter((c) => c.name !== spec.yColumn)
    .slice(0, 2)
    .map((c) => c.name);
  const supportingCatCols = dataset.columns
    .filter((c) => c.type === 'category' && c.name !== spec.xColumn)
    .slice(0, 2)
    .map((c) => c.name);

  // Scatter plot executes row-level pairs (capped at 120 points)
  if (spec.chartType === 'scatter') {
    const points: ComputedChartDatum[] = [];
    for (const row of filteredRows) {
      const xv = parseNumericValue(row[spec.xColumn]);
      const yv = parseNumericValue(row[spec.yColumn]);
      if (xv !== null && yv !== null) {
        const labelCol = dimCols[0]?.name;
        const label = labelCol && row[labelCol] != null ? String(row[labelCol]) : `Point ${points.length + 1}`;
        points.push({
          label,
          value: yv,
          secondaryValue: xv,
          count: 1,
          sharePercent: 0,
          contextMetrics: { [spec.xColumn]: xv, [spec.yColumn]: yv },
        });
      }
      if (points.length >= 120) break;
    }

    const total = points.reduce((s, p) => s + p.value, 0);
    return {
      spec,
      data: points,
      totalValue: total,
      averageValue: points.length ? total / points.length : 0,
      matchedRowCount: filteredRows.length,
      supportingColumns: [spec.xColumn, spec.yColumn],
    };
  }

  // Grouped aggregation
  interface Bucket {
    values: number[];
    secondaryValues: number[];
    count: number;
    supportingSums: Record<string, number>;
    supportingCounts: Record<string, number>;
    catCounts: Record<string, Map<string, number>>;
  }

  const buckets = new Map<string, Bucket>();
  const isDateX = xColProfile.type === 'date';

  for (const row of filteredRows) {
    const rawX = row[spec.xColumn];
    if (rawX === null || rawX === undefined || rawX === '') continue;

    const label = isDateX
      ? formatDateBucket(String(rawX), spec.dateGranularity || 'month')
      : String(rawX);

    let bucket = buckets.get(label);
    if (!bucket) {
      bucket = {
        values: [],
        secondaryValues: [],
        count: 0,
        supportingSums: {},
        supportingCounts: {},
        catCounts: {},
      };
      buckets.set(label, bucket);
    }

    bucket.count += 1;

    const yNum = typeof row[spec.yColumn] === 'number' ? (row[spec.yColumn] as number) : parseNumericValue(row[spec.yColumn]);
    if (yNum !== null) {
      bucket.values.push(yNum);
    }

    if (spec.secondaryYColumn) {
      const secNum = parseNumericValue(row[spec.secondaryYColumn]);
      if (secNum !== null) bucket.secondaryValues.push(secNum);
    }

    for (const sCol of supportingNumCols) {
      const sVal = parseNumericValue(row[sCol]);
      if (sVal !== null) {
        bucket.supportingSums[sCol] = (bucket.supportingSums[sCol] || 0) + sVal;
        bucket.supportingCounts[sCol] = (bucket.supportingCounts[sCol] || 0) + 1;
      }
    }

    for (const cCol of supportingCatCols) {
      const cVal = row[cCol];
      if (cVal !== null && cVal !== undefined && cVal !== '') {
        if (!bucket.catCounts[cCol]) bucket.catCounts[cCol] = new Map();
        const key = String(cVal);
        bucket.catCounts[cCol].set(key, (bucket.catCounts[cCol].get(key) || 0) + 1);
      }
    }
  }

  const aggregateValues = (vals: number[], count: number, mode: AggregationType): number => {
    if (mode === 'count') return count;
    if (vals.length === 0) return 0;
    switch (mode) {
      case 'sum':
        return vals.reduce((a, b) => a + b, 0);
      case 'avg':
        return vals.reduce((a, b) => a + b, 0) / vals.length;
      case 'min':
        return Math.min(...vals);
      case 'max':
        return Math.max(...vals);
      default:
        return vals.reduce((a, b) => a + b, 0);
    }
  };

  let items: ComputedChartDatum[] = Array.from(buckets.entries()).map(([label, bucket]) => {
    const val = aggregateValues(bucket.values, bucket.count, spec.aggregation);
    const secVal =
      spec.secondaryYColumn && bucket.secondaryValues.length > 0
        ? aggregateValues(bucket.secondaryValues, bucket.count, spec.aggregation)
        : undefined;

    const contextMetrics: Record<string, number | string> = {};
    for (const sCol of supportingNumCols) {
      const cnt = bucket.supportingCounts[sCol] || 0;
      if (cnt > 0) {
        const colMeta = dataset.columns.find((c) => c.name === sCol);
        if (colMeta?.type === 'percentage') {
          contextMetrics[`Avg ${sCol}`] = `${(bucket.supportingSums[sCol] / cnt).toFixed(1)}%`;
        } else if (colMeta?.type === 'currency') {
          contextMetrics[sCol] = Math.round(bucket.supportingSums[sCol]);
        } else {
          contextMetrics[sCol] = Math.round(bucket.supportingSums[sCol]);
        }
      }
    }
    for (const cCol of supportingCatCols) {
      const map = bucket.catCounts[cCol];
      if (map && map.size > 0) {
        const top = Array.from(map.entries()).sort((a, b) => b[1] - a[1])[0];
        contextMetrics[`Top ${cCol}`] = top[0];
      }
    }

    return {
      label,
      value: Number(val.toFixed(2)),
      secondaryValue: secVal !== undefined ? Number(secVal.toFixed(2)) : undefined,
      count: bucket.count,
      sharePercent: 0,
      contextMetrics,
    };
  });

  // Sort
  if (spec.sortBy === 'value_desc') {
    items.sort((a, b) => b.value - a.value);
  } else if (spec.sortBy === 'value_asc') {
    items.sort((a, b) => a.value - b.value);
  } else if (spec.sortBy === 'label_asc' || isDateX) {
    items.sort((a, b) => a.label.localeCompare(b.label));
  } else if (spec.sortBy === 'label_desc') {
    items.sort((a, b) => b.label.localeCompare(a.label));
  }

  const grandTotal = items.reduce((s, d) => s + d.value, 0);

  if (spec.limit && spec.limit > 0 && items.length > spec.limit) {
    items = items.slice(0, spec.limit);
  } else if (!spec.limit && items.length > 24 && !isDateX) {
    items = items.slice(0, 15);
  }

  // Compute share & highlight/anomaly markers
  const vals = items.map((i) => i.value);
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  const stdDev = Math.sqrt(
    vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, vals.length),
  );

  items = items.map((item, idx) => ({
    ...item,
    sharePercent: grandTotal !== 0 ? (item.value / grandTotal) * 100 : 0,
    isHighlighted: spec.highlightTopN ? idx < spec.highlightTopN : false,
    isAnomaly: stdDev > 0 && Math.abs((item.value - mean) / stdDev) >= 2.0,
  }));

  const sliceTotal = items.reduce((s, d) => s + d.value, 0);

  return {
    spec,
    data: items,
    totalValue: grandTotal,
    averageValue: items.length ? sliceTotal / items.length : 0,
    matchedRowCount: filteredRows.length,
    supportingColumns: [...supportingNumCols, ...supportingCatCols],
  };
}

export function formatMetricValue(val: number, format: ColumnType | ChartSpec['valueFormat'] = 'number'): string {
  if (!Number.isFinite(val)) return '—';
  if (format === 'currency') {
    if (Math.abs(val) >= 1_000_000) {
      return `$${(val / 1_000_000).toFixed(2)}M`;
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: Math.abs(val) >= 100 ? 0 : 2,
    }).format(val);
  }
  if (format === 'percentage' || format === 'percent') {
    return `${val.toFixed(1)}%`;
  }
  if (format === 'integer') {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(val);
  }
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Math.abs(val) >= 100 ? 0 : 2,
  }).format(val);
}

export function buildDatasetSummaryForAI(dataset: Dataset) {
  return {
    name: dataset.name,
    fileName: dataset.fileName,
    sheetName: dataset.sheetName,
    rowCount: dataset.rowCount,
    columnCount: dataset.columnCount,
    columns: dataset.columns.map((c) => ({
      name: c.name,
      type: c.type,
      uniqueCount: c.uniqueCount,
      nullCount: c.nullCount,
      sampleValues: c.sampleValues,
      ...(c.mean !== undefined
        ? {
            sum: Number(c.sum?.toFixed(2)),
            mean: Number(c.mean.toFixed(2)),
            median: Number(c.median?.toFixed(2)),
            min: c.min,
            max: c.max,
            outlierCount: c.outlierCount,
          }
        : {}),
      ...(c.minDate ? { minDate: c.minDate, maxDate: c.maxDate } : {}),
      ...(c.topValues ? { topValues: c.topValues.slice(0, 5) } : {}),
    })),
    sampleRows: dataset.rows.slice(0, 8),
    statisticalFindings: dataset.findings.map((f) => ({
      id: f.id,
      kind: f.kind,
      severity: f.severity,
      title: f.title,
      column: f.column,
      metricValue: f.metricValue,
      summary: f.summary,
    })),
  };
}
