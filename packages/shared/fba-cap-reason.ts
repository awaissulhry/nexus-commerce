/**
 * FBA v3 FB-13a — why a proposal line sends less than Amazon needs ("the capped proposal", boards X12 / X11 / X13 /
 * F39 / F40). Pure: the run (apps/api fba-automation/run.service.ts) hands in the numbers it used and stores the answer
 * on the proposal line (FbaAutomationProposal.lines[].cap), so the card shows the reason as it was at the run.
 *
 * The limits are taken in the order the run applies them, each one only for the units still left after the ones before:
 *   OWN_STOCK      the From warehouse's free stock: available − units in open drafts from it
 *   OWN_FLOOR      the own floor: units kept back for own channels (own channels a day × keep-back days)
 *   SKU_LIMIT      at most N units per SKU (the rule's and the business's, the smaller)
 *   SEND_LIMIT     at most N units of one SKU in one send (FBA_SEND_MAX_UNITS_PER_SKU)
 *   DAY_UNITS      the business sends at most N units a day (what was left of it when this line came)
 *   CASE_ROUNDING  whole cases only: what is left after the limits does not make whole cases
 * The units of the reasons add up to need − cappedTo. When the line sends what Amazon needs (or more), there is no cap.
 */

export const FBA_CAP_CODES = ['OWN_STOCK', 'OWN_FLOOR', 'SKU_LIMIT', 'SEND_LIMIT', 'DAY_UNITS', 'CASE_ROUNDING'] as const
export type FbaCapCode = (typeof FBA_CAP_CODES)[number]

export interface FbaCapReason {
  code: FbaCapCode
  /** Units this limit took off the line. */
  units: number
  /** One plain sentence, as the boards write it. */
  words: string
}

/** The earliest open purchase order (or inbound) that refills the own warehouse. */
export interface FbaCapRefill {
  poId: string | null
  poNumber: string | null
  /** Set when the refill is an inbound shipment (its PO, when it has one, in poId / poNumber). */
  inboundId: string | null
  /** Expected arrival, YYYY-MM-DD; null when nobody gave a date. */
  eta: string | null
  /** Units still to come on it. */
  units: number
  words: string
}

export interface FbaLineCap {
  /** What the line sends. */
  cappedTo: number
  /** What Amazon cover wants. */
  need: number
  reasons: FbaCapReason[]
  /** Only when own stock (or the own floor) is short; null when no open PO or inbound refills it. */
  refill: FbaCapRefill | null
}

export interface FbaCapInput {
  need: number
  own: {
    /** The From warehouse's code (IT-MAIN). */
    from: string
    available: number
    inOpenDrafts: number
    /** Units the own floor keeps back. */
    floorUnits: number
    floorDays: number
  }
  /** The per-SKU limit the line met (after the first From when a second sends the rest); null = none. */
  skuLimit?: { max: number; left: number } | null
  sendLimit?: number | null
  /** The daily limit and what was left of it when this line came; null = not cut by it. */
  dayUnits?: { max: number; left: number } | null
  /** The units the packer settled on after every limit; absent = no case rounding. */
  sends?: number
  /** The whole cases it sends (for the rounding words). */
  cases?: ReadonlyArray<{ unitsPerCase: number; cases: number }>
  refill?: Omit<FbaCapRefill, 'words'> | null
}

const whole = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "18 Dec" from YYYY-MM-DD. */
export function fbaCapDay(eta: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(eta)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]}` : eta
}

/** "PO-2662 lands 18 Dec (60)". */
export function fbaRefillWords(r: Omit<FbaCapRefill, 'words'>): string {
  const name = r.poNumber ?? (r.inboundId ? 'An inbound' : 'An open PO')
  return r.eta ? `${name} lands ${fbaCapDay(r.eta)} (${r.units})` : `${name} has no date yet (${r.units})`
}

/** Why the line sends less than its need; null when it sends the need (or more). */
export function fbaCapReason(i: FbaCapInput): FbaLineCap | null {
  const need = whole(i.need)
  const ownFree = Math.max(0, whole(i.own.available) - whole(i.own.inOpenDrafts))
  const floor = whole(i.own.floorUnits)
  const afterFloor = Math.max(0, ownFree - floor)
  const reasons: FbaCapReason[] = []
  let left = need
  const take = (code: FbaCapCode, limit: number, words: string) => {
    if (limit >= left) return
    reasons.push({ code, units: left - limit, words })
    left = limit
  }

  const floorNote = floor > 0 ? ` (the ${i.own.floorDays} d floor is kept for own channels)` : ''
  take('OWN_STOCK', ownFree, `Capped by own stock: ${i.own.from} has ${ownFree} free${ownFree === 0 ? floorNote : ''}`)
  take('OWN_FLOOR', afterFloor, `Own floor caps it: ${i.own.from} keeps ${floor} for own channels (${i.own.floorDays} d floor), so ${afterFloor} may go`)
  if (i.skuLimit) {
    const { max, left: skuLeft } = i.skuLimit
    take('SKU_LIMIT', whole(skuLeft), `Capped at ${max} units per SKU${skuLeft !== max ? ` (${whole(skuLeft)} left after the first From)` : ''}`)
  }
  if (typeof i.sendLimit === 'number') take('SEND_LIMIT', whole(i.sendLimit), `A send takes at most ${i.sendLimit} units of one SKU`)
  if (i.dayUnits) {
    take('DAY_UNITS', whole(i.dayUnits.left), `Cut by the daily cap: the business sends at most ${i.dayUnits.max} units a day, ${whole(i.dayUnits.left)} were left`)
  }
  const sends = i.sends === undefined ? left : whole(i.sends)
  if (sends < left) {
    const packed = (i.cases ?? []).filter((c) => c.cases > 0).map((c) => `${c.cases} × ${c.unitsPerCase}`)
    take('CASE_ROUNDING', sends, `Whole cases only${packed.length ? ` (${packed.join(' + ')} = ${sends})` : ''}: ${left - sends} units do not make a whole case`)
  }
  const cappedTo = Math.max(sends, 0)
  if (cappedTo >= need || reasons.length === 0) return null

  const own = reasons.filter((r) => r.code === 'OWN_STOCK' || r.code === 'OWN_FLOOR')
  let refill: FbaCapRefill | null = null
  if (own.length && i.refill) {
    refill = { ...i.refill, units: whole(i.refill.units), words: fbaRefillWords(i.refill) }
    own[own.length - 1].words += `. ${refill.words}`
  }
  for (const r of reasons) if (!r.words.endsWith('.')) r.words += '.'
  return { cappedTo, need, reasons, refill }
}
