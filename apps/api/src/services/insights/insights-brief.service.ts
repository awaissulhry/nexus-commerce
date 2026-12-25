/**
 * IH.11 — AI executive brief.
 *
 * Assembles a compact snapshot of the operator's last window
 * (summary + breakdown + ads + anomalies + product highlights),
 * feeds it to Claude via the existing AnthropicProvider, and
 * returns a structured narrative the hub renders as the operator's
 * morning briefing.
 *
 * Output shape is JSON so the UI can render distinct sections
 * (TL;DR, what went well, what's broken, top 3 actions, anomalies)
 * with consistent layout. The prompt asks for Italian output by
 * default since the operator reads in Italian; the
 * route accepts ?language=en for English.
 *
 * The brief is NOT cached longer than 5 minutes since it's an
 * explicit "what changed lately" surface — staleness here defeats
 * the purpose.
 */

import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { checkBudget, estimateCallCostUSD } from '../ai/budget.service.js'
import { getProviderForFeature, resolveModelForFeature } from '../ai/model-resolver.service.js'
import { logUsage } from '../ai/usage-logger.service.js'
import { euro, insightsBook } from './book.js'
import { total } from '../numbers/numbers.js'
import type { InsightsFilters } from './index.js'
import { computeInsightsSummary } from './insights-summary.service.js'
import { computeInsightsBreakdown } from './insights-breakdown.service.js'
import { computeWhatChanged } from './insights-what-changed.service.js'
import { computeAnomalies } from './insights-anomalies.service.js'

export interface BriefAction {
  title: string
  rationale: string
  area: 'pricing' | 'advertising' | 'inventory' | 'product' | 'customer' | 'fiscal' | 'other'
  urgency: 'today' | 'this_week' | 'this_month'
}

export interface BriefSection {
  heading: string
  bullets: string[]
}

export interface ExecutiveBrief {
  language: 'it' | 'en'
  generatedAt: string
  window: { from: string; to: string }
  tldr: string
  sections: BriefSection[]
  topActions: BriefAction[]
  watchlist: string[]
  modelUsed: string
  costUsd: number
}

interface PromptContext {
  summary: Awaited<ReturnType<typeof computeInsightsSummary>>
  breakdown: Awaited<ReturnType<typeof computeInsightsBreakdown>>
  whatChanged: Awaited<ReturnType<typeof computeWhatChanged>>
  anomalies: Awaited<ReturnType<typeof computeAnomalies>>
  profit: { sales: number; refunds: number; fees: number; shipping: number; ads: number; productCost: number; notCountedNoCost: number; profit: number | null; marginPct: number | null } | null
  business: string
}

function buildPrompt(
  ctx: PromptContext,
  language: 'it' | 'en',
): string {
  const langInstruction =
    language === 'it'
      ? "Rispondi SEMPRE in italiano. L'operatore è italiano e legge il brief al mattino con il caffè."
      : 'Respond ALWAYS in English. Be concise and direct.'

  const data = {
    window: ctx.summary.window,
    currency: ctx.summary.currency,
    totals: {
      revenue: ctx.summary.totals.revenue,
      orders: ctx.summary.totals.orders,
      units: ctx.summary.totals.units,
      aov: ctx.summary.totals.aov,
    },
    revenueByChannel: ctx.breakdown.byChannel.slice(0, 5),
    revenueByMarket: ctx.breakdown.byMarket.slice(0, 8),
    /** Everything without VAT, in euro; a size without a cost is in no profit. */
    profit: ctx.profit,
    whatChanged: ctx.whatChanged.items.slice(0, 10),
    anomalies: ctx.anomalies.items.slice(0, 8).map((a) => ({
      date: a.date,
      kind: a.kind,
      severity: a.severity,
      headline: a.headline,
    })),
  }

  return `You are the analytics co-pilot of ${ctx.business}, a business that sells on Amazon, eBay, Shopify and Etsy. The operator is reviewing their performance for the window below.

${langInstruction}

DATA:
\`\`\`json
${JSON.stringify(data, null, 2)}
\`\`\`

Write an executive brief as STRICT JSON matching this TypeScript type:

\`\`\`ts
{
  tldr: string,                                  // 1–2 sentence summary
  sections: Array<{ heading: string, bullets: string[] }>, // 2–4 sections
  topActions: Array<{
    title: string,                                // imperative, ≤ 8 words
    rationale: string,                            // ≤ 30 words
    area: "pricing"|"advertising"|"inventory"|"product"|"customer"|"fiscal"|"other",
    urgency: "today"|"this_week"|"this_month"
  }>,                                              // exactly 3 actions
  watchlist: string[]                              // 2–4 items to monitor
}
\`\`\`

Rules:
- Be specific. Reference channel/market/SKU/campaign names where useful.
- Sections should cover: what went well, what's broken, and 1–2 themed observations.
- topActions must be concrete decisions the operator can take this week, not platitudes.
- watchlist is metrics or events to keep an eye on, not advice.
- NO markdown fences. NO commentary outside the JSON. Output ONLY valid JSON.`
}

function extractJson(text: string): unknown {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  const raw = fenced ? fenced[1]! : trimmed
  return JSON.parse(raw)
}

const briefs = new WorkspaceCache<string, ExecutiveBrief>(30)

interface ClaudeBriefShape {
  tldr?: string
  sections?: Array<{ heading?: string; bullets?: string[] }>
  topActions?: BriefAction[]
  watchlist?: string[]
}

export async function computeExecutiveBrief(
  filters: InsightsFilters,
  options: { language?: 'it' | 'en'; money?: boolean } = {},
): Promise<ExecutiveBrief> {
  const language: 'it' | 'en' = options.language ?? 'it'

  const [summary, breakdown, whatChanged, anomalies, book] =
    await Promise.all([
      computeInsightsSummary(filters),
      computeInsightsBreakdown(filters),
      computeWhatChanged(filters),
      computeAnomalies(filters),
      insightsBook(filters, { costs: true }),
    ])

  // One paid text for the same days and language in a day: until 24 December 2026 every opening and every new order paid for one.
  // A person without the right for money gets a text that never saw the profit.
  const money = options.money !== false
  const key = JSON.stringify([language, money, summary.window.from.slice(0, 10), new Date().toISOString().slice(0, 10), filters.channels, filters.markets, filters.brands])
  const held = briefs.get(key)
  if (held) return held

  const t = total(book.current)
  const settings = await prisma.accountSettings.findFirst({ select: { businessName: true } })
  const prompt = buildPrompt(
    {
      summary, breakdown, whatChanged, anomalies, business: settings?.businessName?.trim() || 'an online shop',
      profit: !money ? null : { sales: euro(t.sales), refunds: euro(t.refunds), fees: euro(t.fees.eur), shipping: euro(t.shipping.eur), ...(t.returnLabels.eur ? { returnLabels: euro(t.returnLabels.eur) } : {}), ads: euro(t.ads.eur), productCost: euro(t.goods.eur), notCountedNoCost: euro(t.notCounted), profit: t.profit === null ? null : euro(t.profit), marginPct: t.margin },
    },
    language,
  )

  const unavailable = (why: string): ExecutiveBrief => ({ language, generatedAt: new Date().toISOString(), window: summary.window, tldr: why, sections: [], topActions: [], watchlist: [], modelUsed: 'unavailable', costUsd: 0 })
  // The switch, the key, the budget and the use log, as every other AI text has them.
  const provider = await getProviderForFeature('insights-brief')
  if (!provider) return unavailable(language === 'it' ? "L'IA è spenta o non configurata." : 'The AI is switched off or not set up.')
  const model = await resolveModelForFeature('insights-brief', provider)
  const budget = await checkBudget(estimateCallCostUSD({ prompt, maxOutputTokens: 2048, provider: provider.name, model }), { feature: 'insights-brief' })
  if (!budget.allowed) return unavailable(language === 'it' ? "Il budget dell'IA è finito." : 'The AI budget is used up.')
  const result = await provider.generate({
    prompt,
    model,
    jsonMode: true,
    maxOutputTokens: 2048,
    temperature: 0.5,
  })
  logUsage({ provider: provider.name, model: result.usage.model, feature: 'insights-brief', inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, costUSD: result.usage.costUSD, ok: true })

  let parsed: ClaudeBriefShape
  try {
    parsed = extractJson(result.text) as ClaudeBriefShape
  } catch {
    parsed = { tldr: result.text, sections: [], topActions: [], watchlist: [] }
  }

  const brief: ExecutiveBrief = {
    language,
    generatedAt: new Date().toISOString(),
    window: summary.window,
    tldr: parsed.tldr ?? '',
    sections: (parsed.sections ?? [])
      .filter((s) => s.heading && Array.isArray(s.bullets))
      .map((s) => ({ heading: s.heading!, bullets: s.bullets ?? [] })),
    topActions: (parsed.topActions ?? []).slice(0, 3),
    watchlist: parsed.watchlist ?? [],
    modelUsed: result.usage.model,
    costUsd: result.usage.costUSD,
  }
  briefs.set(key, brief)
  return brief
}
