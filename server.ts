import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please verify your API key in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  if (msg.includes('GEMINI_API_KEY is not configured')) {
    return { status: 500, message: msg };
  }
  return {
    status: 500,
    message: msg || 'An unexpected error occurred while analyzing your dataset.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, model: MODEL_NAME });
  });

  // Step 1: Translate a plain-English business question into a deterministic ChartSpec
  app.post('/api/query-plan', async (req: Request, res: Response) => {
    try {
      const { question, datasetSummary, conversationHistory } = req.body as {
        question: string;
        datasetSummary: Record<string, unknown>;
        conversationHistory?: Array<{ question: string; headline: string }>;
      };

      if (!question || !datasetSummary) {
        res.status(400).json({ error: 'Missing question or datasetSummary.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt = `You are a senior business intelligence architect. Convert the user's natural language question into an exact chart and aggregation specification using ONLY column names that exist in the provided dataset schema.

Dataset Profile:
${JSON.stringify(datasetSummary, null, 2)}

Recent Conversation Context:
${JSON.stringify(conversationHistory || [], null, 2)}

User Question: "${question}"

Rules:
1. xColumn and yColumn MUST be exact column names from datasetSummary.columns.
2. Choose chartType carefully:
   - "horizontal_bar" or "bar" for ranked categories (e.g. top 5 cities, channels, products).
   - "line" or "area" when xColumn is a Date column or sequential time trend.
   - "donut" for share/proportion breakdown with <= 8 categories.
   - "scatter" when comparing correlation between two numeric columns.
3. If the user asks for "top N" (e.g. "top five cities"), set sortBy="value_desc", limit=5 (or N), and highlightTopN=5.
4. For bottom/lowest queries, set sortBy="value_asc".
5. Set valueFormat to "currency" for monetary columns, "percent" for rates/margins/percentages, "integer" for counts/orders/units, or "number" otherwise.
6. Only include filters if the user explicitly filters by a specific region, category, channel, or value.`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              chartType: {
                type: Type.STRING,
                description: 'One of: bar, horizontal_bar, line, area, scatter, donut',
              },
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              xColumn: { type: Type.STRING },
              yColumn: { type: Type.STRING },
              secondaryYColumn: { type: Type.STRING },
              aggregation: {
                type: Type.STRING,
                description: 'One of: sum, avg, count, min, max',
              },
              sortBy: {
                type: Type.STRING,
                description: 'One of: value_desc, value_asc, label_asc, label_desc, none',
              },
              limit: { type: Type.INTEGER },
              highlightTopN: { type: Type.INTEGER },
              valueFormat: {
                type: Type.STRING,
                description: 'One of: currency, number, percent, integer',
              },
              xAxisLabel: { type: Type.STRING },
              yAxisLabel: { type: Type.STRING },
              dateGranularity: {
                type: Type.STRING,
                description: 'One of: day, month, quarter, year, auto',
              },
              filters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    column: { type: Type.STRING },
                    operator: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['column', 'operator', 'value'],
                },
              },
            },
            required: [
              'chartType',
              'title',
              'subtitle',
              'xColumn',
              'yColumn',
              'aggregation',
              'sortBy',
              'valueFormat',
              'xAxisLabel',
              'yAxisLabel',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ chartSpec: parsed });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Step 2: Explain the exact deterministically computed results in clear executive prose
  app.post('/api/explain', async (req: Request, res: Response) => {
    try {
      const { question, datasetSummary, computedResult } = req.body as {
        question: string;
        datasetSummary: Record<string, unknown>;
        computedResult: Record<string, unknown>;
      };

      if (!question || !computedResult) {
        res.status(400).json({ error: 'Missing question or computedResult.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt = `You are a sharp, candid business analytics advisor. The user asked a question about their uploaded dataset, and our query engine computed the exact numbers across 100% of the rows.

User Question: "${question}"

Dataset Schema & Context:
${JSON.stringify(datasetSummary, null, 2)}

Exact Computed Query Output (including contextual driver metrics per segment):
${JSON.stringify(computedResult, null, 2)}

Instructions:
1. Base EVERY number, percentage, and entity name strictly on the Exact Computed Query Output and Dataset Context above. Never invent figures.
2. Explain WHY the leaders, trends, or patterns are happening using the contextual metrics (such as Gross Margin, Avg Order Value, Units Sold, Top Category, Sales Channel, or statistical anomalies).
3. Keep the headline concise (1 sentence), the narrative clear and scannable (2-3 short paragraphs), list 3-4 concrete data-backed keyDrivers, note any anomalies if relevant, and suggest 3 helpful followUpQuestions the user can click next.`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answerHeadline: { type: Type.STRING },
              answerNarrative: { type: Type.STRING },
              keyDrivers: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              anomaliesNoted: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              followUpQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'answerHeadline',
              'answerNarrative',
              'keyDrivers',
              'anomaliesNoted',
              'followUpQuestions',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Automated interpretation of statistical anomalies, outliers, and trends
  app.post('/api/anomalies', async (req: Request, res: Response) => {
    try {
      const { datasetSummary, findings } = req.body as {
        datasetSummary: Record<string, unknown>;
        findings: Array<Record<string, unknown>>;
      };

      if (!datasetSummary || !findings) {
        res.status(400).json({ error: 'Missing datasetSummary or findings.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt = `You are a data quality and operational risk analyst. Review the statistical anomalies, trends, and concentration signals detected in this dataset and provide practical business interpretations for each finding ID.

Dataset Context:
${JSON.stringify(datasetSummary, null, 2)}

Detected Statistical Findings:
${JSON.stringify(findings, null, 2)}

For each finding, explain:
- businessImpact: why this signal matters financially or operationally
- probableCause: realistic, dataset-grounded hypothesis
- recommendedAction: concrete next check or decision`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              interpretations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    findingId: { type: Type.STRING },
                    businessImpact: { type: Type.STRING },
                    probableCause: { type: Type.STRING },
                    recommendedAction: { type: Type.STRING },
                  },
                  required: ['findingId', 'businessImpact', 'probableCause', 'recommendedAction'],
                },
              },
            },
            required: ['interpretations'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"interpretations":[]}').trim());
      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Automated Executive Analytical Report
  app.post('/api/report', async (req: Request, res: Response) => {
    try {
      const { datasetSummary, precomputedBreakdowns } = req.body as {
        datasetSummary: Record<string, unknown>;
        precomputedBreakdowns: Array<Record<string, unknown>>;
      };

      if (!datasetSummary) {
        res.status(400).json({ error: 'Missing datasetSummary.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt = `You are a Chief Data Officer preparing an automated executive analytical report from a newly uploaded business dataset.

Dataset Profile & Statistics:
${JSON.stringify(datasetSummary, null, 2)}

Precomputed Segment & Trend Aggregations (100% exact figures):
${JSON.stringify(precomputedBreakdowns || [], null, 2)}

Instructions:
1. Synthesize a crisp, executive-ready report grounded strictly in the provided exact figures.
2. Produce 3 to 4 analytical sections (e.g., Segment Performance Leaders, Temporal Trajectory & Inflections, Margin & Operational Efficiency). For each section, you may optionally specify a chartSpec using exact column names from the dataset so the report embeds live interactive charts.
3. Highlight verified risks & anomalies and provide 3-4 prioritized recommendations.`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              executiveSummary: { type: Type.STRING },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    heading: { type: Type.STRING },
                    body: { type: Type.STRING },
                    bullets: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    chartSpec: {
                      type: Type.OBJECT,
                      properties: {
                        chartType: { type: Type.STRING },
                        title: { type: Type.STRING },
                        subtitle: { type: Type.STRING },
                        xColumn: { type: Type.STRING },
                        yColumn: { type: Type.STRING },
                        aggregation: { type: Type.STRING },
                        sortBy: { type: Type.STRING },
                        limit: { type: Type.INTEGER },
                        highlightTopN: { type: Type.INTEGER },
                        valueFormat: { type: Type.STRING },
                        xAxisLabel: { type: Type.STRING },
                        yAxisLabel: { type: Type.STRING },
                        dateGranularity: { type: Type.STRING },
                      },
                      required: [
                        'chartType',
                        'title',
                        'subtitle',
                        'xColumn',
                        'yColumn',
                        'aggregation',
                        'sortBy',
                        'valueFormat',
                        'xAxisLabel',
                        'yAxisLabel',
                      ],
                    },
                  },
                  required: ['heading', 'body', 'bullets'],
                },
              },
              risksAndAnomalies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    priority: { type: Type.STRING },
                    action: { type: Type.STRING },
                    expectedImpact: { type: Type.STRING },
                  },
                  required: ['priority', 'action', 'expectedImpact'],
                },
              },
            },
            required: [
              'title',
              'executiveSummary',
              'sections',
              'risksAndAnomalies',
              'recommendations',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ report: parsed });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Analytics server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
