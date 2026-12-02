import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Database,
  FileSpreadsheet,
  History,
  Loader2,
  Menu,
  MessageSquare,
  Send,
  Upload,
  X,
} from 'lucide-react';
import type {
  AnomalyNarrative,
  ChartSpec,
  Dataset,
  ExecutiveReport,
  QueryAnalysisItem,
} from './types/analytics';
import {
  buildDatasetSummaryForAI,
  executeChartSpec,
  formatMetricValue,
  parseUploadedFile,
  parseWorkbookSheet,
} from './lib/dataEngine';
import { getSampleDatasets } from './lib/sampleDatasets';
import { InteractiveChart } from './components/InteractiveChart';
import { DataGridExplorer } from './components/DataGridExplorer';
import { AnomalyPanel } from './components/AnomalyPanel';
import { ExecutiveReportView } from './components/ExecutiveReportView';

type WorkspaceTab = 'ask' | 'grid' | 'anomalies' | 'report';

const STORAGE_KEY_HISTORY = 'meridian_analytics_recent_questions_v1';

export default function App() {
  const sampleDatasets = useMemo(() => getSampleDatasets(), []);

  const [datasets, setDatasets] = useState<Dataset[]>(sampleDatasets);
  const [activeDatasetId, setActiveDatasetId] = useState<string>(sampleDatasets[0].id);
  const [workbookBuffers, setWorkbookBuffers] = useState<Record<string, ArrayBuffer>>({});

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('ask');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Per-dataset cached state
  const [analysesByDataset, setAnalysesByDataset] = useState<Record<string, QueryAnalysisItem[]>>({});
  const [anomalyNotesByDataset, setAnomalyNotesByDataset] = useState<
    Record<string, Record<string, AnomalyNarrative>>
  >({});
  const [reportsByDataset, setReportsByDataset] = useState<Record<string, ExecutiveReport | null>>({});

  // Input & loading state
  const [questionInput, setQuestionInput] = useState('');
  const [queryStage, setQueryStage] = useState<'idle' | 'planning' | 'narrating'>('idle');
  const [queryError, setQueryError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [recentQuestions, setRecentQuestions] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const questionInputRef = useRef<HTMLInputElement | null>(null);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) || datasets[0],
    [datasets, activeDatasetId],
  );

  const activeAnalyses = analysesByDataset[activeDataset.id] || [];
  const activeAnomalyNotes = anomalyNotesByDataset[activeDataset.id] || {};
  const activeReport = reportsByDataset[activeDataset.id] || null;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(recentQuestions.slice(0, 12)));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentQuestions]);

  // Deterministic overview chart shown before any user question is asked
  const overviewResult = useMemo(() => {
    const numericCols = activeDataset.columns.filter(
      (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage',
    );
    const catCols = activeDataset.columns.filter((c) => c.type === 'category');
    const dateCols = activeDataset.columns.filter((c) => c.type === 'date');
    const metric = numericCols.find((c) => c.type === 'currency') || numericCols[0];
    const dim = catCols[0] || dateCols[0] || activeDataset.columns[0];
    if (!metric || !dim) return null;

    const spec: ChartSpec = {
      chartType: dim.type === 'date' ? 'area' : 'bar',
      title: `${metric.name} by ${dim.name}`,
      subtitle: `Instant dataset overview computed across all ${activeDataset.rowCount.toLocaleString()} rows`,
      xColumn: dim.name,
      yColumn: metric.name,
      aggregation: metric.type === 'percentage' ? 'avg' : 'sum',
      sortBy: dim.type === 'date' ? 'label_asc' : 'value_desc',
      limit: 10,
      highlightTopN: dim.type === 'date' ? undefined : 5,
      valueFormat:
        metric.type === 'currency'
          ? 'currency'
          : metric.type === 'percentage'
            ? 'percent'
            : 'number',
      xAxisLabel: dim.name,
      yAxisLabel: metric.name,
    };
    return executeChartSpec(activeDataset, spec);
  }, [activeDataset]);

  const handleFileSelected = async (file: File) => {
    setUploadError(null);
    try {
      const { dataset, workbookBuffer } = await parseUploadedFile(file);
      if (dataset.rowCount === 0 || dataset.columnCount === 0) {
        throw new Error('The uploaded file appears to be empty or has no readable columns.');
      }
      setDatasets((prev) => [dataset, ...prev]);
      if (workbookBuffer) {
        setWorkbookBuffers((prev) => ({ ...prev, [dataset.id]: workbookBuffer }));
      }
      setActiveDatasetId(dataset.id);
      setActiveTab('ask');
      setQueryError(null);
      setSidebarOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to parse the uploaded file.');
    }
  };

  const handleSheetChange = (sheetName: string) => {
    const buffer = workbookBuffers[activeDataset.id];
    if (!buffer) return;
    const nextDataset = parseWorkbookSheet(buffer, activeDataset.fileName, sheetName);
    setDatasets((prev) =>
      prev.map((d) => (d.id === activeDataset.id ? { ...nextDataset, id: activeDataset.id } : d)),
    );
    setWorkbookBuffers((prev) => ({ ...prev, [activeDataset.id]: buffer }));
    setAnalysesByDataset((prev) => ({ ...prev, [activeDataset.id]: [] }));
    setAnomalyNotesByDataset((prev) => ({ ...prev, [activeDataset.id]: {} }));
    setReportsByDataset((prev) => ({ ...prev, [activeDataset.id]: null }));
  };

  const runQuestion = async (rawQuestion: string, forcedSpec?: ChartSpec) => {
    const q = rawQuestion.trim();
    if (!q || queryStage !== 'idle') return;

    setActiveTab('ask');
    setQuestionInput('');
    setQueryError(null);

    setRecentQuestions((prev) => [q, ...prev.filter((item) => item !== q)].slice(0, 12));

    const datasetSummary = buildDatasetSummaryForAI(activeDataset);
    const conversationHistory = activeAnalyses.slice(0, 4).map((a) => ({
      question: a.question,
      headline: a.answerHeadline,
    }));

    try {
      let spec = forcedSpec;
      if (!spec) {
        setQueryStage('planning');
        const planRes = await fetch('/api/query-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: q,
            datasetSummary,
            conversationHistory,
          }),
        });
        const planJson = await planRes.json();
        if (!planRes.ok) {
          throw new Error(planJson.error || 'Failed to plan query.');
        }
        spec = planJson.chartSpec as ChartSpec;
      }

      // Deterministic computation over 100% of dataset rows
      const computedResult = executeChartSpec(activeDataset, spec);

      setQueryStage('narrating');
      const explainRes = await fetch('/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          datasetSummary,
          computedResult,
        }),
      });
      const explainJson = await explainRes.json();
      if (!explainRes.ok) {
        throw new Error(explainJson.error || 'Failed to generate analytical explanation.');
      }

      const newItem: QueryAnalysisItem = {
        id: `qa-${Date.now()}`,
        question: q,
        createdAt: new Date().toISOString(),
        computedResult,
        answerHeadline: explainJson.answerHeadline,
        answerNarrative: explainJson.answerNarrative,
        keyDrivers: explainJson.keyDrivers || [],
        anomaliesNoted: explainJson.anomaliesNoted || [],
        followUpQuestions: explainJson.followUpQuestions || [],
      };

      setAnalysesByDataset((prev) => ({
        ...prev,
        [activeDataset.id]: [newItem, ...(prev[activeDataset.id] || [])],
      }));
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Unable to complete analysis.');
    } finally {
      setQueryStage('idle');
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuestion(questionInput);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(true);
  };

  const handleDragLeave = () => {
    setIsDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileSelected(file);
    }
  };

  const primaryKpis = useMemo(() => {
    return activeDataset.columns
      .filter((c) => c.type === 'currency' || c.type === 'number' || c.type === 'percentage')
      .slice(0, 4);
  }, [activeDataset]);

  const navItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'ask', label: 'Ask Data' },
    { id: 'grid', label: 'Explore Grid' },
    { id: 'anomalies', label: 'Anomalies' },
    { id: 'report', label: 'Report' },
  ];

  return (
    <div
      className="flex min-h-screen flex-col bg-slate-50 text-slate-900"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden file input shared across header & sidebar */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileSelected(f);
          e.target.value = '';
        }}
      />

      {/* Full-window drag overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs">
          <div className="rounded-xl border border-blue-600 bg-white px-10 py-8 text-center shadow-lg">
            <Upload className="mx-auto h-8 w-8 text-blue-700" />
            <p className="mt-3 font-display text-lg font-semibold text-slate-900">
              Drop CSV or Excel file to analyze
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Supports .csv, .tsv, .xlsx, and .xls workbooks
            </p>
          </div>
        </div>
      )}

      {/* Top Navigation Bar — strict 3-zone contract */}
      <header className="sticky top-0 z-30 flex h-15 items-center justify-between gap-8 border-b border-slate-200 bg-white px-5 lg:px-7">
        {/* Zone 1: Single-line brand wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            aria-label="Toggle dataset sidebar"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Meridian Analytics
          </span>
        </div>

        {/* Zone 2: 4 single-line workspace view links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-4 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-blue-700 font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-700" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Dataset</span>
          </button>
        </div>
      </header>

      {/* Mobile Tab Bar */}
      <div className="no-print flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 md:hidden">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'bg-blue-50 text-blue-700 font-semibold'
                : 'text-slate-600'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Workspace Split */}
      <div className="flex flex-1">
        {/* Left Sidebar (264px desktop) */}
        <aside
          className={`${
            sidebarOpen ? 'fixed inset-y-0 left-0 z-40 block' : 'hidden'
          } w-68 shrink-0 border-r border-slate-200 bg-white lg:static lg:block`}
        >
          <div className="flex h-full flex-col overflow-y-auto px-4 py-5 space-y-6">
            <div className="flex items-center justify-between lg:hidden">
              <span className="font-display text-sm font-semibold text-slate-900">Datasets & Schema</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* File Dropzone */}
            <div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-4 text-center transition-colors hover:border-blue-600 hover:bg-blue-50/40"
              >
                <FileSpreadsheet className="h-5 w-5 text-blue-700" />
                <span className="mt-2 text-xs font-semibold text-slate-800">
                  Import CSV or Excel
                </span>
                <span className="mt-0.5 text-[11px] text-slate-500">
                  Drag & drop or click to browse
                </span>
              </button>
              {uploadError && (
                <p className="mt-2 text-xs text-red-700">{uploadError}</p>
              )}
            </div>

            {/* Dataset Switcher */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Loaded Datasets</span>
                <span className="tabular-nums">{datasets.length}</span>
              </div>
              <div className="space-y-1">
                {datasets.map((ds) => {
                  const isActive = ds.id === activeDataset.id;
                  return (
                    <button
                      key={ds.id}
                      type="button"
                      onClick={() => {
                        setActiveDatasetId(ds.id);
                        setQueryError(null);
                        setSidebarOpen(false);
                      }}
                      className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-blue-50 text-blue-900'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Database
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isActive ? 'text-blue-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate text-xs font-semibold">{ds.name}</span>
                      </div>
                      <div className="mt-0.5 pl-5.5 text-[11px] text-slate-500 tabular-nums">
                        {ds.rowCount.toLocaleString()} rows · {ds.columnCount} cols
                        {ds.isSample ? ' · Sample' : ''}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Multi-sheet Excel selector */}
              {activeDataset.availableSheets && activeDataset.availableSheets.length > 1 && (
                <div className="mt-3">
                  <label
                    htmlFor="sheet-select"
                    className="block text-[11px] font-medium text-slate-500"
                  >
                    Active Excel Sheet
                  </label>
                  <select
                    id="sheet-select"
                    value={activeDataset.sheetName}
                    onChange={(e) => handleSheetChange(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    {activeDataset.availableSheets.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Schema Inspector */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Detected Schema</span>
                <span className="tabular-nums">{activeDataset.columnCount} fields</span>
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/40">
                {activeDataset.columns.map((col) => (
                  <button
                    key={col.name}
                    type="button"
                    onClick={() => {
                      setActiveTab('ask');
                      setQuestionInput(`Analyze ${col.name} distribution and highlight top segments`);
                      questionInputRef.current?.focus();
                      setSidebarOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-white"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-800">{col.name}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {col.type} · {col.uniqueCount} unique
                      </div>
                    </div>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>
                ))}
              </div>
            </div>

            {/* Recent Questions */}
            {recentQuestions.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <History className="h-3.5 w-3.5" />
                  <span>Recent Queries</span>
                </div>
                <div className="space-y-1">
                  {recentQuestions.slice(0, 5).map((q, idx) => (
                    <button
                      key={`${q}-${idx}`}
                      type="button"
                      onClick={() => {
                        void runQuestion(q);
                        setSidebarOpen(false);
                      }}
                      className="block w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      title={q}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="min-w-0 flex-1 px-5 py-6 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-6">
            {/* Active Dataset Contextual Header */}
            <div className="no-print flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                  {activeDataset.name}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{activeDataset.fileName}</span>
                  {activeDataset.sheetName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Sheet: {activeDataset.sheetName}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{activeDataset.rowCount.toLocaleString()} rows</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{activeDataset.columnCount} columns</span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('anomalies')}
                    className="font-medium text-amber-700 hover:underline tabular-nums"
                  >
                    {activeDataset.findings.length} statistical signals detected
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('report')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <span>Auto-Generate Report</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Tab Views */}
            {activeTab === 'ask' && (
              <div className="space-y-6">
                {/* Natural Language Question Composer */}
                <section className="rounded-xl border border-slate-200 bg-white p-5">
                  <form onSubmit={handleFormSubmit} className="flex flex-col gap-3 sm:flex-row">
                    <div className="relative flex-1">
                      <MessageSquare className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        ref={questionInputRef}
                        type="text"
                        value={questionInput}
                        onChange={(e) => setQuestionInput(e.target.value)}
                        placeholder={`Ask a question about ${activeDataset.name} in plain English...`}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={queryStage !== 'idle' || !questionInput.trim()}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {queryStage !== 'idle' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>
                            {queryStage === 'planning' ? 'Querying Data...' : 'Writing Insight...'}
                          </span>
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          <span>Ask Gemini</span>
                        </>
                      )}
                    </button>
                  </form>

                  {/* Suggested Prompts */}
                  <div className="mt-4">
                    <div className="text-xs font-medium text-slate-500">Suggested questions</div>
                    <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                      {activeDataset.suggestedQuestions.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          disabled={queryStage !== 'idle'}
                          onClick={() => void runQuestion(prompt)}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900 disabled:opacity-50"
                        >
                          <span className="line-clamp-1">{prompt}</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  </div>
                </section>

                {queryError && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <div>
                      <span className="font-semibold">Analysis error: </span>
                      <span>{queryError}</span>
                    </div>
                  </div>
                )}

                {/* Query Results Stream */}
                {activeAnalyses.length > 0 ? (
                  <div className="space-y-8">
                    {activeAnalyses.map((item) => (
                      <section
                        key={item.id}
                        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                      >
                        {/* Question Header */}
                        <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-4">
                          <div className="text-xs text-slate-500">
                            Question · {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                          <h2 className="mt-1 font-display text-lg font-semibold text-slate-900">
                            {item.question}
                          </h2>
                        </div>

                        <div className="p-6 space-y-6">
                          {/* Split: Chart + Gemini Analytical Explanation */}
                          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
                            {item.computedResult && (
                              <div className="lg:col-span-7">
                                <InteractiveChart result={item.computedResult} />
                              </div>
                            )}

                            <div className={item.computedResult ? 'lg:col-span-5 space-y-4' : 'lg:col-span-12 space-y-4'}>
                              <div>
                                <div className="text-xs font-semibold text-blue-700">
                                  Analytical Takeaway
                                </div>
                                <h3 className="mt-1 font-display text-base font-semibold leading-snug text-slate-900">
                                  {item.answerHeadline}
                                </h3>
                                <p className="mt-2.5 text-sm leading-relaxed text-slate-700 whitespace-pre-line">
                                  {item.answerNarrative}
                                </p>
                              </div>

                              {item.keyDrivers.length > 0 && (
                                <div className="border-t border-slate-100 pt-3">
                                  <div className="text-xs font-semibold text-slate-900">
                                    Key Performance Drivers
                                  </div>
                                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700">
                                    {item.keyDrivers.map((drv, idx) => (
                                      <li key={idx} className="flex items-start gap-2">
                                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
                                        <span>{drv}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {item.anomaliesNoted.length > 0 && (
                                <div className="border-t border-slate-100 pt-3">
                                  <div className="text-xs font-semibold text-amber-800">
                                    Outliers & Signals Noted
                                  </div>
                                  <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-slate-700">
                                    {item.anomaliesNoted.map((anom, idx) => (
                                      <li key={idx} className="flex items-start gap-2">
                                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" />
                                        <span>{anom}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Exact Computed Data Slice Table */}
                          {item.computedResult && item.computedResult.data.length > 0 && (
                            <div className="border-t border-slate-200 pt-5">
                              <div className="mb-3 flex items-center justify-between text-xs">
                                <span className="font-semibold text-slate-800">
                                  Exact Computed Data Slice ({item.computedResult.data.length} groups)
                                </span>
                                <span className="text-slate-500 tabular-nums">
                                  Aggregation: {item.computedResult.spec.aggregation.toUpperCase()} of {item.computedResult.spec.yColumn}
                                </span>
                              </div>

                              <div className="overflow-x-auto rounded-lg border border-slate-200">
                                <table className="w-full border-collapse text-left text-xs">
                                  <thead>
                                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                                      <th className="px-3.5 py-2 font-medium">{item.computedResult.spec.xColumn}</th>
                                      <th className="px-3.5 py-2 text-right font-medium">
                                        {item.computedResult.spec.yAxisLabel}
                                      </th>
                                      <th className="px-3.5 py-2 text-right font-medium">Share</th>
                                      <th className="px-3.5 py-2 text-right font-medium">Records</th>
                                      {Object.keys(item.computedResult.data[0]?.contextMetrics || {}).map((k) => (
                                        <th key={k} className="px-3.5 py-2 text-right font-medium">
                                          {k}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {item.computedResult.data.map((row) => (
                                      <tr key={row.label} className="hover:bg-slate-50/80">
                                        <td className="px-3.5 py-2 font-medium text-slate-900">
                                          {row.label}
                                        </td>
                                        <td className="px-3.5 py-2 text-right font-mono font-medium text-slate-900 tabular-nums">
                                          {formatMetricValue(row.value, item.computedResult!.spec.valueFormat)}
                                        </td>
                                        <td className="px-3.5 py-2 text-right font-mono text-slate-600 tabular-nums">
                                          {row.sharePercent.toFixed(1)}%
                                        </td>
                                        <td className="px-3.5 py-2 text-right font-mono text-slate-500 tabular-nums">
                                          {row.count}
                                        </td>
                                        {Object.keys(item.computedResult!.data[0]?.contextMetrics || {}).map((k) => {
                                          const val = row.contextMetrics?.[k];
                                          return (
                                            <td
                                              key={k}
                                              className="px-3.5 py-2 text-right font-mono text-slate-600 tabular-nums"
                                            >
                                              {typeof val === 'number'
                                                ? val.toLocaleString()
                                                : val ?? '—'}
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                          {/* Follow-up Prompts */}
                          {item.followUpQuestions.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                              <span className="text-xs font-medium text-slate-500">Follow up:</span>
                              {item.followUpQuestions.map((fq) => (
                                <button
                                  key={fq}
                                  type="button"
                                  disabled={queryStage !== 'idle'}
                                  onClick={() => void runQuestion(fq)}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-900 disabled:opacity-50"
                                >
                                  {fq}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  /* First-paint Dataset Baseline Overview (KPIs + Instant Chart + Signal Highlights) */
                  <div className="space-y-6">
                    {primaryKpis.length > 0 && (
                      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        {primaryKpis.map((col) => (
                          <div key={col.name} className="rounded-xl border border-slate-200 bg-white px-4 py-4">
                            <div className="truncate text-xs font-medium text-slate-500">{col.name}</div>
                            <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                              {col.type === 'percentage'
                                ? formatMetricValue(col.mean ?? 0, 'percentage')
                                : formatMetricValue(col.sum ?? 0, col.type)}
                            </div>
                            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                              Mean {formatMetricValue(col.mean ?? 0, col.type)} · Max{' '}
                              {formatMetricValue(col.max ?? 0, col.type)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                      {overviewResult && (
                        <div className="lg:col-span-8">
                          <InteractiveChart result={overviewResult} />
                        </div>
                      )}

                      <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
                        <div className="flex items-center justify-between">
                          <h2 className="font-display text-base font-semibold text-slate-900">
                            Detected Signals
                          </h2>
                          <button
                            type="button"
                            onClick={() => setActiveTab('anomalies')}
                            className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                          >
                            View all
                          </button>
                        </div>
                        <div className="mt-4 divide-y divide-slate-100">
                          {activeDataset.findings.slice(0, 4).map((f) => (
                            <div key={f.id} className="py-3 first:pt-0 last:pb-0">
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <span
                                  className={`font-semibold ${
                                    f.severity === 'high'
                                      ? 'text-red-700'
                                      : f.severity === 'medium'
                                        ? 'text-amber-700'
                                        : 'text-slate-600'
                                  }`}
                                >
                                  {f.column}
                                </span>
                                <span className="font-mono text-slate-800 tabular-nums">
                                  {f.metricValue}
                                </span>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                {f.summary}
                              </p>
                            </div>
                          ))}
                          {activeDataset.findings.length === 0 && (
                            <p className="text-xs text-slate-500">
                              No statistical outliers or missing-value anomalies detected.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'grid' && <DataGridExplorer dataset={activeDataset} />}

            {activeTab === 'anomalies' && (
              <AnomalyPanel
                dataset={activeDataset}
                narratives={activeAnomalyNotes}
                onNarrativesLoaded={(map) =>
                  setAnomalyNotesByDataset((prev) => ({
                    ...prev,
                    [activeDataset.id]: map,
                  }))
                }
                onAskAboutFinding={(q, spec) => {
                  void runQuestion(q, spec);
                }}
              />
            )}

            {activeTab === 'report' && (
              <ExecutiveReportView
                dataset={activeDataset}
                report={activeReport}
                onReportGenerated={(rep) =>
                  setReportsByDataset((prev) => ({
                    ...prev,
                    [activeDataset.id]: rep,
                  }))
                }
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
