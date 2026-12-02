import type { Dataset } from '../types/analytics';
import { buildDatasetFromRows } from './dataEngine';

function createRetailCitiesRows() {
  const cities = [
    { city: 'New York', region: 'North America', channel: 'Enterprise Direct', topCat: 'Cloud Suite', baseRev: 54000, margin: 38.4, aov: 2450, growth: 24 },
    { city: 'Tokyo', region: 'APAC', channel: 'Partner Network', topCat: 'Enterprise Hardware', baseRev: 48500, margin: 35.2, aov: 2180, growth: 31 },
    { city: 'London', region: 'EMEA', channel: 'Enterprise Direct', topCat: 'Cloud Suite', baseRev: 43200, margin: 36.1, aov: 1980, growth: 19 },
    { city: 'San Francisco', region: 'North America', channel: 'Self-Serve + AE', topCat: 'AI Analytics', baseRev: 39800, margin: 41.5, aov: 2620, growth: 27 },
    { city: 'Singapore', region: 'APAC', channel: 'Enterprise Direct', topCat: 'AI Analytics', baseRev: 35600, margin: 39.0, aov: 2310, growth: 29 },
    { city: 'Toronto', region: 'North America', channel: 'Partner Network', topCat: 'Cloud Suite', baseRev: 21400, margin: 29.8, aov: 1340, growth: 11 },
    { city: 'Berlin', region: 'EMEA', channel: 'Online Marketplace', topCat: 'Workflow Tools', baseRev: 18900, margin: 24.2, aov: 960, growth: 8 },
    { city: 'Sydney', region: 'APAC', channel: 'Online Marketplace', topCat: 'Workflow Tools', baseRev: 16800, margin: 27.5, aov: 1120, growth: 12 },
    { city: 'Chicago', region: 'North America', channel: 'Partner Network', topCat: 'Enterprise Hardware', baseRev: 15200, margin: 26.4, aov: 1210, growth: 6 },
    { city: 'Austin', region: 'North America', channel: 'Online Marketplace', topCat: 'Workflow Tools', baseRev: 12900, margin: 22.8, aov: 890, growth: 14 },
    { city: 'Paris', region: 'EMEA', channel: 'Partner Network', topCat: 'Cloud Suite', baseRev: 14100, margin: 28.0, aov: 1180, growth: 7 },
    { city: 'Seoul', region: 'APAC', channel: 'Online Marketplace', topCat: 'Enterprise Hardware', baseRev: 13400, margin: 25.6, aov: 1050, growth: 9 },
  ];

  const months = [
    '2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15',
    '2026-05-15', '2026-06-15', '2026-07-15', '2026-08-15',
    '2026-09-15', '2026-10-15', '2026-11-15', '2026-12-15',
  ];

  const rows: Record<string, string | number>[] = [];

  months.forEach((date, mIdx) => {
    cities.forEach((c, cIdx) => {
      const seasonality = 1 + Math.sin((mIdx / 11) * Math.PI) * 0.14 + (mIdx * c.growth) / 1200;
      const jitter = (((mIdx * 7 + cIdx * 13) % 11) - 5) * 0.018;
      let revenue = Math.round(c.baseRev * seasonality * (1 + jitter));
      let margin = Number((c.margin + (((mIdx + cIdx) % 5) - 2) * 0.6).toFixed(1));
      let refundRate = Number((1.6 + ((cIdx * 3 + mIdx) % 4) * 0.35).toFixed(1));

      // Realistic intentional anomalies for analytics & outlier detection
      if (c.city === 'Tokyo' && mIdx === 10) {
        revenue = Math.round(revenue * 2.45); // Q4 flagship enterprise contract surge
        margin = 44.2;
      }
      if (c.city === 'Berlin' && mIdx === 7) {
        refundRate = 11.8; // Fulfillment & localization refund spike
        margin = 14.5;
      }
      if (c.city === 'Austin' && mIdx === 5) {
        revenue = Math.round(revenue * 0.32); // Mid-year inventory stockout dip
      }

      const avgOrderValue = Math.round(c.aov * (1 + jitter * 0.5));
      const orders = Math.max(4, Math.round(revenue / avgOrderValue));
      const unitsSold = Math.round(orders * (c.region === 'APAC' ? 2.4 : 1.9));
      const profit = Math.round(revenue * (margin / 100));

      rows.push({
        Date: date,
        City: c.city,
        Region: c.region,
        Category: c.topCat,
        Sales_Channel: c.channel,
        Revenue: revenue,
        Profit: profit,
        Gross_Margin_Pct: margin,
        Orders: orders,
        Units_Sold: unitsSold,
        Avg_Order_Value: avgOrderValue,
        Refund_Rate_Pct: refundRate,
      });
    });
  });

  return rows;
}

function createSaasMetricsRows() {
  const segments = [
    { plan: 'Enterprise', region: 'North America', baseMrr: 142000, seats: 48, nps: 64, churn: 0.9, tickets: 19 },
    { plan: 'Enterprise', region: 'EMEA', baseMrr: 94000, seats: 36, nps: 61, churn: 1.1, tickets: 15 },
    { plan: 'Growth', region: 'North America', baseMrr: 78000, seats: 14, nps: 52, churn: 2.4, tickets: 42 },
    { plan: 'Growth', region: 'APAC', baseMrr: 54000, seats: 12, nps: 49, churn: 2.8, tickets: 38 },
    { plan: 'Starter', region: 'North America', baseMrr: 31000, seats: 4, nps: 41, churn: 5.2, tickets: 64 },
    { plan: 'Starter', region: 'EMEA', baseMrr: 22500, seats: 4, nps: 38, churn: 5.8, tickets: 57 },
  ];
  const months = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01'];

  const rows: Record<string, string | number>[] = [];
  months.forEach((date, mIdx) => {
    segments.forEach((s, sIdx) => {
      const growthFactor = 1 + mIdx * (s.plan === 'Enterprise' ? 0.038 : 0.021);
      let mrr = Math.round(s.baseMrr * growthFactor);
      let churn = Number((s.churn + ((mIdx + sIdx) % 3 - 1) * 0.25).toFixed(2));
      let tickets = Math.round(s.tickets * (1 + mIdx * 0.02));

      if (s.plan === 'Starter' && s.region === 'EMEA' && mIdx === 6) {
        churn = 13.4; // Billing gateway outage churn spike
        tickets = 165;
      }
      if (s.plan === 'Enterprise' && s.region === 'North America' && mIdx === 8) {
        mrr = Math.round(mrr * 1.48); // Annual multi-year expansion wave
      }

      rows.push({
        Month: date,
        Plan_Tier: s.plan,
        Region: s.region,
        MRR: mrr,
        Expansion_MRR: Math.round(mrr * (s.plan === 'Enterprise' ? 0.18 : 0.08)),
        Active_Accounts: Math.round(mrr / (s.plan === 'Enterprise' ? 2800 : s.plan === 'Growth' ? 480 : 79)),
        Avg_Seats: s.seats,
        Monthly_Churn_Pct: churn,
        Support_Tickets: tickets,
        NPS_Score: s.nps + (mIdx % 4) - 1,
      });
    });
  });
  return rows;
}

export function getSampleDatasets(): Dataset[] {
  return [
    buildDatasetFromRows({
      id: 'sample-retail-cities',
      name: 'Global City Revenue & Channel Performance',
      fileName: 'global_city_revenue_2026.csv',
      rawRows: createRetailCitiesRows(),
      isSample: true,
      customQuestions: [
        'Show me the top five cities based on revenue and explain why they are performing well.',
        'Which month and city experienced unusual revenue or refund rate anomalies?',
        'How does gross margin vary across sales channels and regions?',
        'Plot the monthly revenue trend for 2026 and explain the Q4 acceleration.',
      ],
    }),
    buildDatasetFromRows({
      id: 'sample-saas-metrics',
      name: 'B2B SaaS Subscription & Retention Ledger',
      fileName: 'saas_subscription_metrics_2026.csv',
      rawRows: createSaasMetricsRows(),
      isSample: true,
      customQuestions: [
        'Which plan tiers generate the highest MRR and expansion revenue?',
        'Identify any abnormal spikes in monthly churn rate or support tickets.',
        'Compare NPS score and churn across regions.',
        'Show monthly MRR growth from January to October 2026.',
      ],
    }),
  ];
}
