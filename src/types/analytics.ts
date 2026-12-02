export type ColumnType = 'number' | 'currency' | 'percentage' | 'date' | 'category' | 'boolean' | 'text';

export interface TopCategoryValue {
  value: string;
  count: number;
  share: number;
}

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  nonNullCount: number;
  nullCount: number;
  uniqueCount: number;
  sampleValues: string[];
  // Numeric metrics
  sum?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  min?: number;
  max?: number;
  q1?: number;
  q3?: number;
  iqr?: number;
  outlierCount?: number;
  // Date metrics
  minDate?: string;
  maxDate?: string;
  // Categorical metrics
  topValues?: TopCategoryValue[];
}

export interface StatisticalFinding {
  id: string;
  kind: 'outlier' | 'trend' | 'concentration' | 'quality' | 'volatility';
  severity: 'high' | 'medium' | 'low';
  title: string;
  column: string;
  dimensionColumn?: string;
  metricValue: string;
  expectedRange?: string;
  summary: string;
  affectedRows: Array<{
    rowIndex: number;
    label: string;
    value: number | string;
    deviation?: string;
  }>;
  suggestedChartSpec?: ChartSpec;
}

export interface Dataset {
  id: string;
  name: string;
  fileName: string;
  sheetName?: string;
  availableSheets?: string[];
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  rows: Record<string, string | number | boolean | null>[];
  findings: StatisticalFinding[];
  suggestedQuestions: string[];
  loadedAt: string;
  isSample?: boolean;
}

export type ChartType = 'bar' | 'horizontal_bar' | 'line' | 'area' | 'scatter' | 'donut';
export type AggregationType = 'sum' | 'avg' | 'count' | 'min' | 'max';
export type ValueFormatType = 'currency' | 'number' | 'percent' | 'integer';

export interface ChartFilter {
  column: string;
  operator: 'eq' | 'neq' | 'contains' | 'gt' | 'lt';
  value: string;
}

export interface ChartSpec {
  chartType: ChartType;
  title: string;
  subtitle: string;
  xColumn: string;
  yColumn: string;
  secondaryYColumn?: string;
  aggregation: AggregationType;
  sortBy: 'value_desc' | 'value_asc' | 'label_asc' | 'label_desc' | 'none';
  limit?: number;
  highlightTopN?: number;
  filters?: ChartFilter[];
  valueFormat: ValueFormatType;
  xAxisLabel: string;
  yAxisLabel: string;
  dateGranularity?: 'day' | 'month' | 'quarter' | 'year' | 'auto';
}

export interface ComputedChartDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  count: number;
  sharePercent: number;
  isHighlighted?: boolean;
  isAnomaly?: boolean;
  contextMetrics?: Record<string, number | string>;
}

export interface ComputedQueryResult {
  spec: ChartSpec;
  data: ComputedChartDatum[];
  totalValue: number;
  averageValue: number;
  matchedRowCount: number;
  supportingColumns: string[];
}

export interface QueryAnalysisItem {
  id: string;
  question: string;
  createdAt: string;
  computedResult: ComputedQueryResult | null;
  answerHeadline: string;
  answerNarrative: string;
  keyDrivers: string[];
  anomaliesNoted: string[];
  followUpQuestions: string[];
  error?: string;
}

export interface AnomalyNarrative {
  findingId: string;
  businessImpact: string;
  probableCause: string;
  recommendedAction: string;
}

export interface ExecutiveReport {
  id: string;
  title: string;
  generatedAt: string;
  executiveSummary: string;
  sections: Array<{
    heading: string;
    body: string;
    bullets: string[];
    chartSpec?: ChartSpec;
  }>;
  risksAndAnomalies: string[];
  recommendations: Array<{
    priority: 'High' | 'Medium' | 'Low';
    action: string;
    expectedImpact: string;
  }>;
}
