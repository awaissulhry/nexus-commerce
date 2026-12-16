/**
 * FBA v3 FB-11 — "Auto within limits": the business limits, a rule's narrower ones, and the ONE check a send passes before
 * Auto may spend (boards F32 limits card, F33 limits window, F34 rule window, F38 run log "Limits" column).
 *
 * Owner rulings (isr-v2/RULINGS.md O11, fba-v3/REVIEW-QUEUE.md FA 2/4/5): Auto is born OFF; money only inside the limits;
 * defaults €250 a send · €1,500 a month · 400 units · 120 a SKU · 20 boxes · 2 pallets · 14 d own floor · data ≤ 6 h,
 * editable per business; a rule may set lower limits, never higher; raising a € limit is the Owner's, the others the
 * FBA settings permission's; any Amazon fee above €0 stops (fixed, never a setting); pallets always go to a person.
 *
 * Money is whole euro cents. A fact this check needs but nobody has yet (the carrier quote, the Amazon fee, boxes,
 * pallets, capacity, an own-floor figure) is NOT a pass: its check is `pass: null` and the verdict NEEDS_PERSON.
 * Verdict: any check false → STOP; else any null → NEEDS_PERSON; else PASS. Only a PASS may ever spend (FB-17).
 * Pure: nothing here reads, writes, books or sends.
 */

/* ── the limits ───────────────────────────────────────────────────────────────────────────────── */

export const FBA_AUTO_LIMIT_KEYS = [
  'sendEurCents', 'monthEurCents', 'sendUnits', 'skuUnits', 'sendBoxes', 'sendPallets', 'ownFloorDays', 'dataMaxHours',
] as const
export type FbaAutoLimitKey = (typeof FBA_AUTO_LIMIT_KEYS)[number]
export type FbaAutoLimits = Record<FbaAutoLimitKey, number>

/** The business defaults (Owner, FA pick 2). */
export const FBA_AUTO_LIMIT_DEFAULTS: Readonly<FbaAutoLimits> = Object.freeze({
  sendEurCents: 25_000, monthEurCents: 150_000, sendUnits: 400, skuUnits: 120, sendBoxes: 20, sendPallets: 2, ownFloorDays: 14, dataMaxHours: 6,
})

/** The € limits: raising one is the Owner's alone (FA pick 4). Lowering is anyone's who may change FBA settings. */
export const FBA_AUTO_MONEY_KEYS: readonly FbaAutoLimitKey[] = ['sendEurCents', 'monthEurCents']

/** What each limit may be set to (whole numbers). */
export const FBA_AUTO_LIMIT_RANGE: Readonly<Record<FbaAutoLimitKey, { min: number; max: number }>> = Object.freeze({
  sendEurCents: { min: 0, max: 1_000_000 },
  monthEurCents: { min: 0, max: 10_000_000 },
  sendUnits: { min: 1, max: 10_000 },
  skuUnits: { min: 1, max: 10_000 },
  sendBoxes: { min: 0, max: 200 },
  sendPallets: { min: 0, max: 26 },
  ownFloorDays: { min: 0, max: 365 },
  dataMaxHours: { min: 1, max: 48 },
})

/** The words of each limit (F33). */
export const FBA_AUTO_LIMIT_WORDS: Readonly<Record<FbaAutoLimitKey, string>> = Object.freeze({
  sendEurCents: '€ per send', monthEurCents: '€ per month', sendUnits: 'Units per send', skuUnits: 'Units per SKU',
  sendBoxes: 'Boxes per send', sendPallets: 'Pallets per send', ownFloorDays: 'Own stock floor', dataMaxHours: 'FBA stock older than',
})

/** The Amazon fee stop: any fee above this stops Auto. Fixed at €0 (O11); never a setting, never raised. */
export const FBA_AUTO_FEE_STOP_CENTS = 0

const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
export const isFbaAutoLimitKey = (v: unknown): v is FbaAutoLimitKey => typeof v === 'string' && (FBA_AUTO_LIMIT_KEYS as readonly string[]).includes(v)
const inRange = (key: FbaAutoLimitKey, v: unknown): v is number =>
  isWhole(v) && v >= FBA_AUTO_LIMIT_RANGE[key].min && v <= FBA_AUTO_LIMIT_RANGE[key].max

/** The business limits as stored (`BrandSettings.fbaAutoLimits`): the defaults with every valid stored value laid over. */
export function fbaLimitsOf(stored: unknown): FbaAutoLimits {
  const s = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const out = { ...FBA_AUTO_LIMIT_DEFAULTS }
  for (const key of FBA_AUTO_LIMIT_KEYS) if (inRange(key, s[key])) out[key] = s[key] as number
  return out
}

/** A rule's own limits as stored (`FbaAutomationRule.limits`): the valid ones only; absent = the business's. */
export function fbaRuleLimitsOf(stored: unknown): Partial<FbaAutoLimits> {
  const s = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const out: Partial<FbaAutoLimits> = {}
  for (const key of FBA_AUTO_LIMIT_KEYS) if (inRange(key, s[key])) out[key] = s[key] as number
  return out
}

/** The limits a send of this rule keeps: per key the lower of the business and the rule (a rule only narrows). */
export function effectiveFbaLimits(business: FbaAutoLimits, rule: Partial<FbaAutoLimits> = {}): FbaAutoLimits {
  const out = { ...business }
  for (const key of FBA_AUTO_LIMIT_KEYS) {
    const own = rule[key]
    if (typeof own === 'number' && own < out[key]) out[key] = own
  }
  return out
}

/** The rule values above the business limit, each in words — a rule may set lower limits, never higher. */
export function ruleLimitsAboveBusiness(rule: Partial<FbaAutoLimits>, business: FbaAutoLimits): Array<{ key: FbaAutoLimitKey; value: number; limit: number; words: string }> {
  return FBA_AUTO_LIMIT_KEYS.flatMap((key) => {
    const value = rule[key]
    if (typeof value !== 'number' || value <= business[key]) return []
    return [{ key, value, limit: business[key], words: `${FBA_AUTO_LIMIT_WORDS[key]}: ${limitWords(key, value)} is above the business limit ${limitWords(key, business[key])}. A rule may set lower limits, never higher.` }]
  })
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

/** €250 · €86.40 · €1,500 · €2,388.40 (whole euros without cents). */
export function euros(cents: number): string {
  const sign = cents < 0 ? '−' : ''
  const abs = Math.abs(Math.round(cents))
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const rest = abs % 100
  return `${sign}€${whole}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`
}

const hours = (h: number) => `${Math.round(h * 10) / 10} h`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** One limit's value in words: €250, 400 u, 20 boxes, 2 pallets, 14 d, 6 h. */
export function limitWords(key: FbaAutoLimitKey, value: number): string {
  switch (key) {
    case 'sendEurCents': case 'monthEurCents': return euros(value)
    case 'sendUnits': case 'skuUnits': return `${value} u`
    case 'sendBoxes': return plural(value, 'box', 'boxes')
    case 'sendPallets': return plural(value, 'pallet')
    case 'ownFloorDays': return `${value} d`
    case 'dataMaxHours': return `${value} h`
  }
}

/* ── the check ────────────────────────────────────────────────────────────────────────────────── */

export const FBA_LIMIT_CHECK_CODES = [
  'EUR_PER_SEND', 'EUR_PER_MONTH', 'UNITS_PER_SEND', 'UNITS_PER_SKU', 'BOXES_PER_SEND', 'PALLETS_PER_SEND',
  'AMAZON_FEE', 'CAPACITY', 'OWN_FLOOR', 'DATA_FRESH',
] as const
export type FbaLimitCheckCode = (typeof FBA_LIMIT_CHECK_CODES)[number]

export const FBA_SEND_VERDICTS = ['PASS', 'STOP', 'NEEDS_PERSON'] as const
export type FbaSendVerdict = (typeof FBA_SEND_VERDICTS)[number]

/** Who may let a send through past this check: the Owner (€), anyone with the role, or nobody (the Amazon fee). */
export type FbaLimitOverride = 'OWNER' | 'ROLE' | 'NEVER'

/** One line of a decision (FbaSendDecision.checks). `pass: null` = not known / a person decides → NEEDS_PERSON. */
export interface FbaLimitCheck {
  code: FbaLimitCheckCode | string
  limit: number | null
  value: number | null
  pass: boolean | null
  words: string
  override: FbaLimitOverride
}

/** The send as the run knows it. A field left out is a fact nobody has yet (never a pass). */
export interface FbaLimitSend {
  /** Units on the send (active lines). */
  units: number
  /** Per SKU: units, and the own stock left at the From warehouse after the send in days of own sales (null = no own sales). */
  skus: ReadonlyArray<{ sku: string; units: number; ownDaysAfter?: number | null }>
  /** The carrier quote, euro cents (FB-17 / the quote). */
  estimateCents?: number | null
  /** Boxes and pallets (FB-9 carton builder). */
  boxes?: number | null
  pallets?: number | null
}

/** Facts built by other parts; each optional. */
export interface FbaLimitFacts {
  /** How old the FBA stock read is, in hours. */
  dataAgeHours?: number | null
  /** Amazon's fees on the plan (prep, label, manual count, placement), euro cents. Missing → NEEDS_PERSON. */
  amazonFeeCents?: number | null
  /** The send fits the capacity left this month (FB-10 / FB-17b). fits null = not known (words name what is missing). */
  capacity?: { fits: boolean | null; words?: string } | null
  /** Exception codes found for the send (FB-13): each one needs a person. */
  exceptions?: ReadonlyArray<{ code: string; words: string }>
}

export interface FbaLimitResult {
  verdict: FbaSendVerdict
  checks: FbaLimitCheck[]
  /** Checks that held, of all ("8 of 9 held"). */
  held: number
  total: number
  /** One sentence: the first stop, else the first open fact, else "Inside every limit". */
  words: string
}

const known = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** How bad a check is: held, then not known, then stopped. */
const rank = (c: Pick<FbaLimitCheck, 'pass'>): number => (c.pass === true ? 0 : c.pass === false ? 2 : 1)

/** One line per code, at its first place: the worst state wins with its words; a figure it does not have stays the other's. */
function onePerCode(checks: readonly FbaLimitCheck[]): FbaLimitCheck[] {
  const out = new Map<string, FbaLimitCheck>()
  for (const c of checks) {
    const had = out.get(c.code)
    if (!had) { out.set(c.code, c); continue }
    const [worst, other] = rank(c) > rank(had) ? [c, had] : [had, c]
    out.set(c.code, { ...worst, limit: worst.limit ?? other.limit, value: worst.value ?? other.value })
  }
  return [...out.values()]
}

/**
 * The checks of a stored decision (FbaSendDecision.checks), one line per code. Decisions stored before 2026-12-15 may hold
 * CAPACITY twice (the limit that held, and the exception on it), so every reader of stored checks reads them here.
 */
export function fbaChecksOf(stored: unknown): FbaLimitCheck[] {
  if (!Array.isArray(stored)) return []
  return onePerCode((stored as FbaLimitCheck[]).filter((c) => c && typeof c === 'object' && typeof c.code === 'string'))
}

/**
 * The one check: does this send stay inside every limit? `monthToDateCents` = what Auto has already been allowed this
 * Rome month. A value over a limit even by €0.01 stops.
 */
export function checkFbaLimits(send: FbaLimitSend, limits: FbaAutoLimits, monthToDateCents: number, facts: FbaLimitFacts = {}): FbaLimitResult {
  const lines: FbaLimitCheck[] = []
  const add = (c: FbaLimitCheck) => lines.push(c)

  // € per send.
  if (known(send.estimateCents)) {
    const pass = send.estimateCents <= limits.sendEurCents
    add({ code: 'EUR_PER_SEND', limit: limits.sendEurCents, value: send.estimateCents, pass, override: 'OWNER',
      words: pass ? `${euros(send.estimateCents)} within ${euros(limits.sendEurCents)} a send` : `${euros(send.estimateCents)} over ${euros(limits.sendEurCents)} a send` })
  } else {
    add({ code: 'EUR_PER_SEND', limit: limits.sendEurCents, value: null, pass: null, override: 'OWNER', words: 'No carrier quote yet: € per send not known' })
  }

  // € per month.
  const used = Math.max(0, Math.round(monthToDateCents))
  if (known(send.estimateCents)) {
    const total = used + send.estimateCents
    const pass = total <= limits.monthEurCents
    add({ code: 'EUR_PER_MONTH', limit: limits.monthEurCents, value: total, pass, override: 'OWNER',
      words: `${euros(used)} used + ${euros(send.estimateCents)} ${pass ? 'within' : 'over'} ${euros(limits.monthEurCents)} a month` })
  } else {
    add({ code: 'EUR_PER_MONTH', limit: limits.monthEurCents, value: used, pass: null, override: 'OWNER', words: `${euros(used)} used this month; this send's € not known` })
  }

  // Units per send.
  {
    const pass = send.units <= limits.sendUnits
    add({ code: 'UNITS_PER_SEND', limit: limits.sendUnits, value: send.units, pass, override: 'ROLE',
      words: `${send.units} u ${pass ? 'within' : 'over'} ${limits.sendUnits} a send` })
  }

  // Units per SKU: the largest line.
  {
    const largest = send.skus.reduce<{ sku: string; units: number } | null>((big, s) => (!big || s.units > big.units ? { sku: s.sku, units: s.units } : big), null)
    const value = largest?.units ?? 0
    const pass = value <= limits.skuUnits
    add({ code: 'UNITS_PER_SKU', limit: limits.skuUnits, value, pass, override: 'ROLE',
      words: pass ? `largest SKU ${value} u within ${limits.skuUnits} a SKU` : `${largest!.sku} ${value} u over ${limits.skuUnits} a SKU` })
  }

  // Boxes per send.
  if (known(send.boxes)) {
    const pass = send.boxes <= limits.sendBoxes
    add({ code: 'BOXES_PER_SEND', limit: limits.sendBoxes, value: send.boxes, pass, override: 'ROLE',
      words: `${plural(send.boxes, 'box', 'boxes')} ${pass ? 'within' : 'over'} ${limits.sendBoxes} a send` })
  } else {
    add({ code: 'BOXES_PER_SEND', limit: limits.sendBoxes, value: null, pass: null, override: 'ROLE', words: 'Boxes not counted yet' })
  }

  // Pallets per send: over the limit stops; within it, pallets always go to a person (O11).
  if (known(send.pallets)) {
    if (send.pallets > limits.sendPallets) {
      add({ code: 'PALLETS_PER_SEND', limit: limits.sendPallets, value: send.pallets, pass: false, override: 'ROLE', words: `${plural(send.pallets, 'pallet')} over ${limits.sendPallets} a send` })
    } else if (send.pallets > 0) {
      add({ code: 'PALLETS_PER_SEND', limit: limits.sendPallets, value: send.pallets, pass: null, override: 'ROLE', words: `${plural(send.pallets, 'pallet')}: pallets always go to a person` })
    } else {
      add({ code: 'PALLETS_PER_SEND', limit: limits.sendPallets, value: 0, pass: true, override: 'ROLE', words: 'No pallet' })
    }
  } else {
    add({ code: 'PALLETS_PER_SEND', limit: limits.sendPallets, value: null, pass: null, override: 'ROLE', words: 'Pallets not known yet' })
  }

  // The Amazon fee: fixed at €0, never raised.
  if (known(facts.amazonFeeCents)) {
    const pass = facts.amazonFeeCents <= FBA_AUTO_FEE_STOP_CENTS
    add({ code: 'AMAZON_FEE', limit: FBA_AUTO_FEE_STOP_CENTS, value: facts.amazonFeeCents, pass, override: 'NEVER',
      words: pass ? 'Amazon fee €0' : `Amazon fee ${euros(facts.amazonFeeCents)} above €0 stops (fixed)` })
  } else {
    add({ code: 'AMAZON_FEE', limit: FBA_AUTO_FEE_STOP_CENTS, value: null, pass: null, override: 'NEVER', words: 'Amazon fee not known yet: a person decides' })
  }

  // Capacity left this month at Amazon.
  if (facts.capacity && facts.capacity.fits !== null) {
    add({ code: 'CAPACITY', limit: null, value: null, pass: facts.capacity.fits, override: 'ROLE',
      words: facts.capacity.words ?? (facts.capacity.fits ? 'Fits the capacity left this month' : 'Does not fit the capacity left this month') })
  } else {
    add({ code: 'CAPACITY', limit: null, value: null, pass: null, override: 'ROLE', words: facts.capacity?.words ?? 'Capacity left this month not known yet' })
  }

  // Own stock floor: every SKU keeps at least the floor's days of own sales at the From warehouse.
  {
    const unknown = send.skus.filter((s) => s.ownDaysAfter === undefined)
    const figured = send.skus.filter((s): s is typeof s & { ownDaysAfter: number } => known(s.ownDaysAfter))
    const lowest = figured.reduce<{ sku: string; days: number } | null>((low, s) => (!low || s.ownDaysAfter < low.days ? { sku: s.sku, days: s.ownDaysAfter } : low), null)
    const days = lowest ? Math.floor(lowest.days * 10) / 10 : null
    if (lowest && lowest.days < limits.ownFloorDays) {
      add({ code: 'OWN_FLOOR', limit: limits.ownFloorDays, value: days, pass: false, override: 'ROLE', words: `${lowest.sku} keeps ${days} d of own sales, below the ${limits.ownFloorDays} d floor` })
    } else if (unknown.length) {
      add({ code: 'OWN_FLOOR', limit: limits.ownFloorDays, value: days, pass: null, override: 'ROLE', words: `Own stock after the send not known for ${unknown.map((s) => s.sku).slice(0, 3).join(', ')}${unknown.length > 3 ? ` +${unknown.length - 3}` : ''}` })
    } else {
      add({ code: 'OWN_FLOOR', limit: limits.ownFloorDays, value: days, pass: true, override: 'ROLE',
        words: days === null ? `No own sales: the ${limits.ownFloorDays} d floor holds` : `Own stock keeps ${days} d or more (floor ${limits.ownFloorDays} d)` })
    }
  }

  // Data fresh.
  if (known(facts.dataAgeHours)) {
    const pass = facts.dataAgeHours <= limits.dataMaxHours
    add({ code: 'DATA_FRESH', limit: limits.dataMaxHours, value: Math.round(facts.dataAgeHours * 10) / 10, pass, override: 'ROLE',
      words: pass ? `FBA stock read ${hours(facts.dataAgeHours)} ago, within ${limits.dataMaxHours} h` : `FBA stock read ${hours(facts.dataAgeHours)} ago, older than ${limits.dataMaxHours} h` })
  } else {
    add({ code: 'DATA_FRESH', limit: limits.dataMaxHours, value: null, pass: null, override: 'ROLE', words: 'Age of the FBA stock read not known' })
  }

  // Exceptions (FB-13): each one is a person's. One on a limit above (capacity typed too long ago) takes that limit's line.
  for (const e of facts.exceptions ?? []) add({ code: e.code, limit: null, value: null, pass: null, override: 'ROLE', words: e.words })

  const checks = onePerCode(lines)
  const stop = checks.find((c) => c.pass === false)
  const open = checks.find((c) => c.pass === null)
  const verdict: FbaSendVerdict = stop ? 'STOP' : open ? 'NEEDS_PERSON' : 'PASS'
  const held = checks.filter((c) => c.pass === true).length
  return { verdict, checks, held, total: checks.length, words: stop?.words ?? open?.words ?? 'Inside every limit' }
}
