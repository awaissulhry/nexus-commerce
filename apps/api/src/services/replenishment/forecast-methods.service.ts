/**
 * Replenishment › Health › Forecast quality: which method forecasts which kind of SKU, a pin per kind, and a test of a method.
 *
 *   readForecastMethods()   the three kinds, how many SKUs each had in the last forecast, the method now, and how far each method
 *                           was off in the last 30 days (ForecastAccuracy)
 *   pinMethod()             a person pins a method for ONE kind, or takes the pin away (Nexus picks again). The next forecast run
 *                           uses it, and the suggestions after it. A pin that somebody changed meanwhile is refused (409)
 *   testMethod()            a method against the one of now, on the last 30 days that Nexus knows: both see only the days before
 *                           them. Nothing is saved and no forecast changes
 *
 * The list of methods is closed: the ones the code has (`holt-winters.service.ts`). The champion / challenger tables of R.16
 * (`ForecastModelAssignment`) are read by no forecast; the page does not show them any more.
 */
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { auditLogService } from '../audit-log.service.js'
import { getAccuracyAggregate } from '../forecast-accuracy.service.js'
import { AUTOMATIC_METHOD, SKU_KINDS, forecastDailyDemand, kindOf, type PinMethod, type SkuKind } from '../holt-winters.service.js'
import { userNames } from '../supply/inbound-user-names.js'
import { isKind, isMethod, readMethodPins } from './forecast-pins.js'
import { lastSoldDay } from './sales-pattern.service.js'

export class ForecastMethodError extends Error {
  constructor(readonly statusCode: 400 | 409, readonly code: string, message: string) { super(message) }
}

/** The method behind a stored generation tag, for rows from before the kind was written down. */
const KIND_OF_TAG: Record<string, SkuKind> = { HOLT_LINEAR: 'STEADY', CROSTON: 'NOW_AND_THEN', SBA: 'UNEVEN' }
/** ForecastAccuracy.modelRegime of a method. */
const REGIME_OF: Record<PinMethod, string> = { HOLT_LINEAR: 'HOLT_LINEAR', CROSTON: 'CROSTON', SBA: 'SBA', TRAILING_MEAN: 'TRAILING_MEAN_FALLBACK' }

export interface KindRow {
  kind: SkuKind
  /** SKUs of this kind in the last forecast (a SKU counts once for each market it sells in that way). */
  skus: number
  method: PinMethod
  automatic: PinMethod
  pin: { by: string | null; at: string } | null
  /** How far this method was off per day, over the last 30 days; null = not measured. */
  errorPercent: number | null
  samples: number
}
export interface ForecastMethods { kinds: KindRow[]; /** When the last forecast was made; null = none yet. */ forecastAt: string | null }

export async function readForecastMethods(): Promise<ForecastMethods> {
  const [pins, counted, accuracy] = await Promise.all([
    prisma.forecastMethodPin.findMany(),
    // One day ahead stands for the whole forecast of a series: the newest day that has rows.
    prisma.$queryRaw<Array<{ kind: string | null; tag: string | null; skus: number; at: Date }>>`
      SELECT signals->>'kind' AS kind, split_part(COALESCE("generationTag", ''), '+', 1) AS tag, COUNT(DISTINCT sku)::int AS skus, MAX("generatedAt") AS at
      FROM "ReplenishmentForecast"
      WHERE "workspaceId" = ${workspaceIdForQuery()} AND "horizonDay" = (SELECT MAX("horizonDay") FROM "ReplenishmentForecast" WHERE "workspaceId" = ${workspaceIdForQuery()})
      GROUP BY 1, 2`,
    getAccuracyAggregate({ windowDays: 30, groupBy: 'regime' }),
  ])
  const names = await userNames(pins.map((p) => p.pinnedBy))
  const skus = new Map<SkuKind, number>()
  for (const c of counted) { const kind = isKind(c.kind) ? c.kind : KIND_OF_TAG[c.tag ?? '']; if (kind) skus.set(kind, (skus.get(kind) ?? 0) + c.skus) }
  const at = counted.reduce<Date | null>((d, c) => (!d || c.at > d ? c.at : d), null)
  return {
    forecastAt: at ? new Date(at).toISOString() : null,
    kinds: SKU_KINDS.map((kind) => {
      const pin = pins.find((p) => p.kind === kind && isMethod(p.method))
      const method = (pin?.method as PinMethod | undefined) ?? AUTOMATIC_METHOD[kind]
      const seen = accuracy.groups?.find((g) => g.key === REGIME_OF[method])
      return { kind, skus: skus.get(kind) ?? 0, method, automatic: AUTOMATIC_METHOD[kind], pin: pin ? { by: names.get(pin.pinnedBy ?? '') ?? null, at: pin.updatedAt.toISOString() } : null, errorPercent: seen?.mape ?? null, samples: seen?.sampleCount ?? 0 }
    }),
  }
}

/** `to` = the method, null = no pin. `from` = the pin the person saw (null = none). */
export async function pinMethod(kind: unknown, input: { to: unknown; from: unknown }, actor: string | null): Promise<ForecastMethods> {
  if (!isKind(kind)) throw new ForecastMethodError(400, 'BAD_KIND', 'This kind of SKU does not exist.')
  if (input.to !== null && !isMethod(input.to)) throw new ForecastMethodError(400, 'BAD_METHOD', 'Nexus does not have this method.')
  if (input.from !== null && !isMethod(input.from)) throw new ForecastMethodError(400, 'BAD_METHOD', 'Say which pin you saw.')
  const to = input.to as PinMethod | null, from = input.from as PinMethod | null
  const before = await prisma.$transaction(async (tx) => {
    const now = await tx.forecastMethodPin.findFirst({ where: { kind } })
    const stale = () => new ForecastMethodError(409, 'STALE_PIN', 'Somebody changed this pin after you opened the page. Nothing was changed: look at it again.')
    if ((now?.method ?? null) !== from) throw stale()
    if (now?.method === to) return now?.method ?? null
    if (!now) {
      if (to) await tx.forecastMethodPin.create({ data: { kind, method: to, pinnedBy: actor } }).catch((error: { code?: string }) => { throw error?.code === 'P2002' ? stale() : error })
    } else {
      const done = to
        ? await tx.forecastMethodPin.updateMany({ where: { id: now.id, method: now.method }, data: { method: to, pinnedBy: actor } })
        : await tx.forecastMethodPin.deleteMany({ where: { id: now.id, method: now.method } })
      if (!done.count) throw stale()
    }
    return now?.method ?? null
  })
  if (before !== to) await auditLogService.write({ userId: actor, entityType: 'ForecastMethodPin', entityId: kind, action: to ? 'pin' : 'unpin', before: { method: before }, after: { method: to } })
  return readForecastMethods()
}

export const TEST_DAYS = 30
const HISTORY_DAYS = 365
const TEST_SERIES = 400

export interface MethodTest {
  kind: SkuKind
  method: PinMethod
  /** The method this kind has now. */
  now: PinMethod
  /** The days that were hidden: "2026-11-28" to "2026-12-27". */
  from: string | null
  to: string | null
  /** Series (SKU × market) of this kind that sold in the last year, the biggest first, at most `TEST_SERIES`. */
  series: number
  /** More of them exist than were tested. */
  more: boolean
  sold: number
  /** Σ|forecast − sold| ÷ Σ sold over the series, in %; null = nothing was sold in these days. */
  errorNow: number | null
  errorTested: number | null
  /** Forecast above (+) or below (−) what sold, in %. */
  biasNow: number | null
  biasTested: number | null
  /** Series that the tested method hit better / worse. */
  better: number
  worse: number
}

export async function testMethod(kind: unknown, method: unknown, now = new Date()): Promise<MethodTest> {
  if (!isKind(kind)) throw new ForecastMethodError(400, 'BAD_KIND', 'Pick a kind of SKU.')
  if (!isMethod(method)) throw new ForecastMethodError(400, 'BAD_METHOD', 'Pick a method that Nexus has.')
  const current = (await readMethodPins())[kind] ?? AUTOMATIC_METHOD[kind]
  const empty: MethodTest = { kind, method, now: current, from: null, to: null, series: 0, more: false, sold: 0, errorNow: null, errorTested: null, biasNow: null, biasTested: null, better: 0, worse: 0 }
  const last = await lastSoldDay(now)
  if (!last) return empty
  const start = new Date(last.getTime() - (HISTORY_DAYS + TEST_DAYS - 1) * 86_400_000)
  const top = await prisma.dailySalesAggregate.groupBy({ by: ['sku', 'channel', 'marketplace'], where: { day: { gte: start, lte: last }, unitsSold: { gt: 0 } }, _sum: { unitsSold: true }, orderBy: { _sum: { unitsSold: 'desc' } } })
  const key = (s: { sku: string; channel: string; marketplace: string }) => `${s.sku}\u0000${s.channel}\u0000${s.marketplace}`
  const day = (d: Date) => new Date(last.getTime() - d.getTime()).getTime() / 86_400_000

  const out = { ...empty, from: new Date(last.getTime() - (TEST_DAYS - 1) * 86_400_000).toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) }
  let missNow = 0, missTested = 0, sumNow = 0, sumTested = 0
  // The biggest series first, some hundred at a time, until enough of this kind are found.
  for (let at = 0; at < top.length; at += 200) {
    const chunk = top.slice(at, at + 200)
    const rows = await prisma.dailySalesAggregate.findMany({ where: { day: { gte: start, lte: last }, unitsSold: { gt: 0 }, sku: { in: [...new Set(chunk.map((c) => c.sku))] } }, select: { sku: true, channel: true, marketplace: true, day: true, unitsSold: true } })
    const series = new Map(chunk.map((c) => [key(c), new Array<number>(HISTORY_DAYS + TEST_DAYS).fill(0)]))
    for (const r of rows) { const line = series.get(key(r)); if (line) line[HISTORY_DAYS + TEST_DAYS - 1 - Math.round(day(r.day))] = r.unitsSold }
    for (const line of series.values()) {
      const past = line.slice(0, HISTORY_DAYS)
      if (!past.some((v) => v > 0) || kindOf(past) !== kind) continue
      if (out.series === TEST_SERIES) { out.more = true; break }
      const total = (m: PinMethod) => forecastDailyDemand(past, TEST_DAYS, {}, { [kind]: m }).points.reduce((n, p) => n + p.value, 0)
      const sold = line.slice(HISTORY_DAYS).reduce((a, b) => a + b, 0), a = total(current), b = total(method)
      out.series++; out.sold += sold; sumNow += a; sumTested += b; missNow += Math.abs(a - sold); missTested += Math.abs(b - sold)
      const diff = Math.abs(a - sold) - Math.abs(b - sold)
      if (diff > 0.05) out.better++
      else if (diff < -0.05) out.worse++
    }
    if (out.more) break
  }
  const share = (n: number) => (out.sold > 0 ? Math.round((n / out.sold) * 1000) / 10 : null)
  return { ...out, errorNow: share(missNow), errorTested: share(missTested), biasNow: share(sumNow - out.sold), biasTested: share(sumTested - out.sold) }
}
