/**
 * FBA v3 FB-12 — the limits replay (board F33 "These limits on the last 30 nights · nothing saved"): the sends the run
 * stored (one FbaSendDecision per card) checked again with PROPOSED limits, night by night, with a running € per Rome
 * month. It answers what Auto would have let go, what would have stopped for a person and why, so the Owner sees a
 * change before saving it ("31 sends would have gone by themselves (€2,388, under €1,500 in every month) · 9 would have
 * stopped for you: 5 over € per send, 3 Amazon fee, 1 capacity").
 *
 * The facts of each send are the ones its stored decision holds (the check values and the money), never read again:
 * a fact the decision did not have stays unknown, and its check stays NEEDS_PERSON — exactly as `checkFbaLimits` does.
 * The month carry counts, like the live run, only the sends that would PASS (the upper bound of what Auto could spend).
 * Sends before `from` in the same Rome month only warm the carry up; they are not answered.
 * Pure: nothing here reads, writes, books or sends. The API loads the rows; the web may show the same words.
 */
import {
  FBA_LIMIT_CHECK_CODES, checkFbaLimits, effectiveFbaLimits, euros,
  type FbaAutoLimits, type FbaLimitCheck, type FbaLimitCheckCode, type FbaLimitFacts, type FbaLimitSend, type FbaSendVerdict,
} from './fba-limits.js'

/** One stored send to replay. `day` = the Rome night it was decided for (YYYY-MM-DD). */
export interface FbaReplaySend {
  decisionId: string
  proposalId: string | null
  ruleId: string
  day: string
  send: FbaLimitSend
  facts: FbaLimitFacts
  /** The rule's own limits (only ever lower); absent = the proposed business limits alone. */
  ruleLimits?: Partial<FbaAutoLimits>
}

export interface FbaReplaySendResult {
  decisionId: string
  proposalId: string | null
  ruleId: string
  verdict: FbaSendVerdict
  estimateCents: number | null
  /** The checks that would stop it (pass false). */
  stopCodes: string[]
  /** The checks a person would decide (pass null: a fact nobody had). */
  openCodes: string[]
}

export interface FbaLimitsReplay {
  /** Rome days, inclusive. */
  from: string
  to: string
  /** Every night of the window, oldest first (a night with no send has `sends: []`). */
  nights: Array<{ day: string; sends: FbaReplaySendResult[] }>
  wouldGo: { sends: number; cents: number }
  wouldStop: { sends: number; byCode: Record<string, number> }
  /** Sends a person would decide: no stop, but a fact missing (NEEDS_PERSON). */
  unknown: number
  /** Per Rome month the window touches ("YYYY-MM"): the most the month-to-date reached with these limits. */
  monthMaxCents: Record<string, number>
  /** The largest known estimate of the window's sends; null when none had a quote. */
  largestSendCents: number | null
  /** The month of `to`, as these limits would have left it. */
  monthUsedCents: number
  /** One sentence for the window (F33). */
  words: string
}

/** The words of a stop code in the replay sentence. */
export const FBA_REPLAY_CODE_WORDS: Readonly<Record<FbaLimitCheckCode, string>> = Object.freeze({
  EUR_PER_SEND: 'over € per send', EUR_PER_MONTH: 'over € per month', UNITS_PER_SEND: 'over units per send',
  UNITS_PER_SKU: 'over units per SKU', BOXES_PER_SEND: 'over boxes per send', PALLETS_PER_SEND: 'over pallets per send',
  AMAZON_FEE: 'Amazon fee', CAPACITY: 'capacity', OWN_FLOOR: 'below the own stock floor', DATA_FRESH: 'data not fresh',
})

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const isCode = (code: string): code is FbaLimitCheckCode => (FBA_LIMIT_CHECK_CODES as readonly string[]).includes(code)

/**
 * The send and facts a stored decision holds (FbaSendDecision.checks + .money), shaped for `checkFbaLimits` again.
 * A check the decision did not hold is a fact not known. Exception codes (FB-13) come back as exceptions.
 */
export function fbaReplaySendOf(stored: { checks: unknown; money: unknown }): { send: FbaLimitSend; facts: FbaLimitFacts } {
  const checks = (Array.isArray(stored.checks) ? stored.checks : []) as Array<Partial<FbaLimitCheck>>
  const money = (stored.money && typeof stored.money === 'object' && !Array.isArray(stored.money) ? stored.money : {}) as Record<string, unknown>
  const of = (code: FbaLimitCheckCode) => checks.find((c) => c && c.code === code)

  const estimateCents = num(money.estimateCents) ?? num(of('EUR_PER_SEND')?.value)
  const amazonFeeCents = num(money.feeCents) ?? num(of('AMAZON_FEE')?.value)
  const units = num(of('UNITS_PER_SEND')?.value) ?? 0

  const perSku = of('UNITS_PER_SKU')
  const largestUnits = num(perSku?.value) ?? 0
  const largestSku = perSku?.pass === false && typeof perSku.words === 'string' ? perSku.words.split(' ')[0] : 'largest SKU'

  const floor = of('OWN_FLOOR')
  const floorDays = num(floor?.value)
  const floorUnknown = !floor || floor.pass === null || floor.pass === undefined
  const skus: Array<{ sku: string; units: number; ownDaysAfter?: number | null }> = [
    floorUnknown ? { sku: largestSku, units: largestUnits } : { sku: largestSku, units: largestUnits, ownDaysAfter: null },
  ]
  if (floorDays !== null) {
    const floorSku = floor?.pass === false && typeof floor.words === 'string' ? floor.words.split(' ')[0] : 'lowest SKU'
    skus.push({ sku: floorSku, units: 0, ownDaysAfter: floorDays })
  }

  const capacity = of('CAPACITY')
  const fresh = of('DATA_FRESH')
  return {
    send: { units, skus, estimateCents, boxes: num(of('BOXES_PER_SEND')?.value), pallets: num(of('PALLETS_PER_SEND')?.value) },
    facts: {
      amazonFeeCents,
      dataAgeHours: num(fresh?.value),
      capacity: capacity && typeof capacity.pass === 'boolean' ? { fits: capacity.pass, words: typeof capacity.words === 'string' ? capacity.words : undefined } : null,
      exceptions: checks.filter((c) => c && typeof c.code === 'string' && !isCode(c.code)).map((c) => ({ code: c.code as string, words: typeof c.words === 'string' ? c.words : c.code as string })),
    },
  }
}

const dayMs = 86_400_000
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) + dayMs).toISOString().slice(0, 10)

/**
 * Replay the stored sends with `limits` (the proposed business limits; each send keeps its rule's lower ones) over the
 * Rome nights `from`…`to`. Sends are taken in the order given within a night (oldest first is the run's order).
 */
export function replayFbaLimits(sends: readonly FbaReplaySend[], limits: FbaAutoLimits, window: { from: string; to: string }): FbaLimitsReplay {
  const { from, to } = window
  const ordered = [...sends].filter((s) => s.day <= to).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  const month = new Map<string, number>()
  const byDay = new Map<string, FbaReplaySendResult[]>()
  const wouldGo = { sends: 0, cents: 0 }
  const wouldStop = { sends: 0, byCode: {} as Record<string, number> }
  let unknown = 0
  let largest: number | null = null

  for (const s of ordered) {
    const key = s.day.slice(0, 7)
    const used = month.get(key) ?? 0
    const result = checkFbaLimits(s.send, effectiveFbaLimits(limits, s.ruleLimits ?? {}), used, s.facts)
    const estimate = num(s.send.estimateCents)
    if (result.verdict === 'PASS') month.set(key, used + (estimate ?? 0))
    else if (!month.has(key)) month.set(key, used)
    if (s.day < from) continue

    const stopCodes = result.checks.filter((c) => c.pass === false).map((c) => String(c.code))
    const openCodes = result.checks.filter((c) => c.pass === null).map((c) => String(c.code))
    if (result.verdict === 'PASS') { wouldGo.sends += 1; wouldGo.cents += estimate ?? 0 }
    else if (result.verdict === 'STOP') {
      wouldStop.sends += 1
      for (const code of stopCodes) wouldStop.byCode[code] = (wouldStop.byCode[code] ?? 0) + 1
    } else unknown += 1
    if (estimate !== null && (largest === null || estimate > largest)) largest = estimate
    const list = byDay.get(s.day) ?? []
    list.push({ decisionId: s.decisionId, proposalId: s.proposalId, ruleId: s.ruleId, verdict: result.verdict, estimateCents: estimate, stopCodes, openCodes })
    byDay.set(s.day, list)
  }

  const nights: FbaLimitsReplay['nights'] = []
  const monthMaxCents: Record<string, number> = {}
  for (let day = from; day <= to; day = nextDay(day)) {
    nights.push({ day, sends: byDay.get(day) ?? [] })
    monthMaxCents[day.slice(0, 7)] = month.get(day.slice(0, 7)) ?? 0
  }
  const answer = { from, to, nights, wouldGo, wouldStop, unknown, monthMaxCents, largestSendCents: largest, monthUsedCents: month.get(to.slice(0, 7)) ?? 0 }
  return { ...answer, words: fbaReplayWords(answer, limits) }
}

/** "31 sends would have gone by themselves (€2,388.40, under €1,500 in every month) · 9 would have stopped for you: …". */
export function fbaReplayWords(r: Pick<FbaLimitsReplay, 'wouldGo' | 'wouldStop' | 'unknown' | 'monthMaxCents'>, limits: Pick<FbaAutoLimits, 'monthEurCents'>): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const go = `${plural(r.wouldGo.sends, 'send', 'sends')} would have gone by themselves (${euros(r.wouldGo.cents)}, `
    + `${Object.values(r.monthMaxCents).every((c) => c <= limits.monthEurCents) ? 'under' : 'over'} ${euros(limits.monthEurCents)} in every month)`
  const parts = [go]
  if (r.wouldStop.sends > 0) {
    const why = Object.entries(r.wouldStop.byCode).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([code, n]) => `${n} ${isCode(code) ? FBA_REPLAY_CODE_WORDS[code] : code}`).join(', ')
    parts.push(`${r.wouldStop.sends} would have stopped for you: ${why}`)
  }
  if (r.unknown > 0) parts.push(`${plural(r.unknown, 'send', 'sends')} a person would decide: a fact was not known yet`)
  return `${parts.join(' · ')}.`
}
