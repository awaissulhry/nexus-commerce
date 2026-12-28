import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * G.2 — FX rate cache + fetcher.
 *
 * Single source of truth for currency conversion in the pricing engine.
 *
 *   getFxRate(from, to, asOf)  — cached lookup; falls back to most-recent
 *                                 rate when today's hasn't been fetched.
 *   refreshFxRates()           — daily cron pulls latest rates from
 *                                 frankfurter.app (free, ECB-backed,
 *                                 no auth required).
 *
 * Master prices on Nexus are stored in EUR by convention. We seed the
 * common conversions used by Xavia (EUR → GBP, USD, SEK, PLN, CAD, JPY,
 * AUD, MXN, NOK, CHF, DKK). frankfurter.app supports ~30 currencies; we
 * pull the ones that match active Marketplace.currency rows.
 *
 * Manual override: rows with `source = 'manual'` take precedence over
 * frankfurter rows on the same `asOf`. Lets the seller lock UK at a
 * fixed rate while EUR/GBP shifts.
 */

import type { PrismaClient } from '@prisma/client'
import { logger } from '../utils/logger.js'

const FRANKFURTER_BASE = 'https://api.frankfurter.app'
const FETCH_TIMEOUT_MS = 8_000
/** What the European Central Bank publishes a rate for. */
const ECB_CURRENCIES = new Set(['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR'])

// Master currency convention. Override via env if Xavia's primary
// changes (unlikely — Italian seller, EUR-priced catalog).
const MASTER_CURRENCY = process.env.NEXUS_MASTER_CURRENCY ?? 'EUR'

/** The currency Product.basePrice is kept in (NEXUS_MASTER_CURRENCY, default EUR) — read per call. */
export function masterCurrency(): string {
  return (process.env.NEXUS_MASTER_CURRENCY ?? 'EUR').trim().toUpperCase()
}

/**
 * Look up the exchange rate from `from` to `to` as of `asOf`. Falls back
 * to the most-recent rate when today's hasn't been fetched (e.g. weekend,
 * frankfurter outage). Returns 1.0 when from === to.
 *
 * Manual overrides win — `source = 'manual'` rows take precedence over
 * frankfurter rows on the same asOf date.
 */
export async function getFxRate(
  prisma: PrismaClient,
  from: string,
  to: string,
  asOf: Date = new Date(),
): Promise<number> {
  // No rate at all → 1, as before, for the callers that report in EUR (ads, revenue, fulfilment).
  // A PRICE must not do that: the pricing engine reads `storedFxRate` and refuses instead.
  return (await storedFxRate(prisma, from, to, asOf)) ?? 1
}

/**
 * CX (review 2026-09-26) — a missing rate is a refusal, not 1:1: priced at 1:1, a €19.90 master went out as
 * £19.90. Thrown by the pricing engine; its batch callers refuse that one cell and carry on.
 */
export class FxRateMissingError extends Error {
  readonly code = 'fx_rate_missing'
  readonly statusCode = 400
  constructor(readonly from: string, readonly to: string, where: string) {
    super(`No ${from}→${to} exchange rate is stored, so no ${to} price was computed for ${where} — a missing rate is never treated as 1:1. Add the rate, then price again.`)
    this.name = 'FxRateMissingError'
  }
}

/** The stored rate from → to (manual first; else the most recent up to `asOf`), 1 for the same currency, or null
 *  when no rate for the pair was EVER stored. */
export async function storedFxRate(
  prisma: PrismaClient,
  from: string,
  to: string,
  asOf: Date = new Date(),
): Promise<number | null> {
  if (from === to) return 1
  const day = startOfDay(asOf)

  // Try exact day first; manual overrides have first-match by ordering.
  const exact = await prisma.fxRate.findFirst({
    where: { fromCurrency: from, toCurrency: to, asOf: day },
    orderBy: [{ source: 'asc' }, { createdAt: 'desc' }],
    // 'asc' on source puts 'frankfurter' before 'manual'... we want
    // manual first. Reverse:
  })

  // Re-do in correct order — manual first.
  const exactPreferred = await prisma.fxRate.findFirst({
    where: { fromCurrency: from, toCurrency: to, asOf: day },
    orderBy: { source: 'desc' }, // 'manual' > 'frankfurter' alphabetically (m > f) — coincidentally correct
  })

  if (exactPreferred) return Number(exactPreferred.rate)
  if (exact) return Number(exact.rate)

  // Fallback to most-recent rate. Common case: weekend, holiday, or
  // before today's cron run.
  const latest = await prisma.fxRate.findFirst({
    where: { fromCurrency: from, toCurrency: to, asOf: { lte: day } },
    orderBy: [{ asOf: 'desc' }, { source: 'desc' }],
  })
  if (latest) return Number(latest.rate)

  // No rate at all.
  return null
}

/**
 * Pull today's rates from frankfurter.app for every Marketplace.currency
 * that's not the master currency. Idempotent: re-running on the same day
 * upserts. Manual overrides are preserved (different source).
 *
 * frankfurter.app docs: https://www.frankfurter.app/docs/
 */
export async function refreshFxRates(prisma: PrismaClient): Promise<{
  fetched: number
  pairsWritten: number
  durationMs: number
  errors: string[]
}> {
  const startedAt = Date.now()
  const errors: string[] = []

  const marketplaces = await prisma.marketplace.findMany({
    where: { isActive: true },
    select: { currency: true },
    distinct: ['currency'],
  })
  // The currencies we BUY in too (2026-12-25): the rate of a dollar supplier was only there when a dollar market was. Only ones the
  // ECB knows: one unknown name would refuse the whole list.
  const suppliers = await prisma.supplier.findMany({ where: { isActive: true, defaultCurrency: { not: null } }, select: { defaultCurrency: true }, distinct: ['defaultCurrency'] })
  const targetCurrencies = [
    ...new Set(
      [...marketplaces.map((m) => m.currency), ...suppliers.map((s) => (s.defaultCurrency ?? '').toUpperCase()).filter((c) => ECB_CURRENCIES.has(c))]
        .filter((c) => c && c !== MASTER_CURRENCY),
    ),
  ]
  if (targetCurrencies.length === 0) {
    return { fetched: 0, pairsWritten: 0, durationMs: Date.now() - startedAt, errors }
  }

  const today = startOfDay(new Date())

  // frankfurter.app supports comma-separated 'to' currencies in one call.
  // Single GET handles every pair.
  const url = new URL(`${FRANKFURTER_BASE}/latest`)
  url.searchParams.set('from', MASTER_CURRENCY)
  url.searchParams.set('to', targetCurrencies.join(','))

  let payload: { rates?: Record<string, number>; date?: string } | null = null
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const res = await fetch(url.toString(), { signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) {
      errors.push(`frankfurter HTTP ${res.status}`)
    } else {
      payload = (await res.json()) as { rates?: Record<string, number>; date?: string }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err))
  }

  if (!payload?.rates) {
    return {
      fetched: 0,
      pairsWritten: 0,
      durationMs: Date.now() - startedAt,
      errors,
    }
  }

  // Upsert each pair. The `asOf` we use is today (UTC day boundary), even
  // when frankfurter returns yesterday's date — the cache key is "when we
  // observed it", not "when ECB published it".
  let pairsWritten = 0
  for (const [toCurrency, rate] of Object.entries(payload.rates)) {
    if (!Number.isFinite(rate) || rate <= 0) continue
    await prisma.fxRate.upsert({
      where: {
        fromCurrency_toCurrency_asOf: workspaceKey({
          fromCurrency: MASTER_CURRENCY,
          toCurrency,
          asOf: today,
        }),
      },
      create: {
        fromCurrency: MASTER_CURRENCY,
        toCurrency,
        rate: rate.toFixed(8),
        asOf: today,
        source: 'frankfurter',
      },
      update: {
        rate: rate.toFixed(8),
      },
    })
    pairsWritten++
  }

  // Goods that came in without a rate get their right cost now (supply/goods-cost.ts).
  if (pairsWritten) await (await import('./supply/goods-cost.js')).settleQuietly({}, { source: 'stored-rate' })

  const durationMs = Date.now() - startedAt
  logger.info('G.2 FX rate refresh complete', {
    masterCurrency: MASTER_CURRENCY,
    fetched: Object.keys(payload.rates).length,
    pairsWritten,
    durationMs,
  })

  return {
    fetched: Object.keys(payload.rates).length,
    pairsWritten,
    durationMs,
    errors,
  }
}

function startOfDay(d: Date): Date {
  const out = new Date(d)
  out.setUTCHours(0, 0, 0, 0)
  return out
}

/**
 * AU.10 — convert an amount-in-cents from `fromCurrency` to EUR-cents.
 *
 * Stored FX rows are EUR → X (master = EUR). For X → EUR we invert.
 * Returns the original cents when fromCurrency is already EUR or when
 * no rate exists (caller's choice — keeping legacy summation behavior
 * over silently zeroing).
 *
 * Used by: customer-cache.service to normalize Customer.totalSpentCents
 * across orders priced in non-EUR (Amazon UK GBP, Amazon US USD, etc.)
 * so LTV numbers in /customers and /risk-queue are comparable.
 */
export async function convertCentsToEur(
  prisma: PrismaClient,
  fromCurrency: string,
  cents: number,
  asOf: Date = new Date(),
): Promise<number> {
  if (!fromCurrency || fromCurrency === 'EUR') return cents
  // getFxRate('EUR', X) returns "1 EUR = X units of from-currency"; invert.
  const rate = await getFxRate(prisma, 'EUR', fromCurrency, asOf)
  if (!rate || rate <= 0) return cents
  return Math.round(cents / rate)
}
