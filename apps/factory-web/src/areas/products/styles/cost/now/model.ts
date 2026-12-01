import type { ComponentsView } from '../versions/api'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh; prototype cost.js costParts, workOf, otherOf, stdCostOf, marginPct, floorPrice) — the Cost
 * tab's pure side: the 9 categories of the live cost (the revision's components, B-W2b-418) in the 4 parts the Owner reads — Materials
 * (MATERIAL + LEATHER) · Work (LABOUR) · Overhead (OVERHEAD) · Other costs (SUBCONTRACT, FREIGHT, DUTY, PACKAGING, COMMISSION) —, the
 * top line, the Keep window's rules, the price-against-cost flags and the margin bar, and who opens the tab at all (the cost grain).
 * "Known so far" stays honest: a size that misses an input has no total, only what is known. EUR only. No React, no API.
 */

/** Words of the `products-cost` catalogue: a key and its parameters. */
export interface Words {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

export type ComponentLine = ComponentsView['lines'][number]

export const COST_PARTS = ['materials', 'work', 'overhead', 'other'] as const
export type CostPart = (typeof COST_PARTS)[number]

/** The 9 categories → the 4 parts. */
export const PART_OF: Readonly<Record<string, CostPart>> = Object.freeze({
  MATERIAL: 'materials',
  LEATHER: 'materials',
  LABOUR: 'work',
  OVERHEAD: 'overhead',
  SUBCONTRACT: 'other',
  FREIGHT: 'other',
  DUTY: 'other',
  PACKAGING: 'other',
  COMMISSION: 'other',
})

/** A category's part; a category this web does not know yet counts as Other costs. */
export const partOf = (category: string): CostPart => (Object.hasOwn(PART_OF, category) ? PART_OF[category]! : 'other')

/** The Cost tab opens only with the cost grain (design § 5zh: "Only the owner sees this tab"): costing.view AND money.cost. */
export const costTabOpen = (can: { readonly costView: boolean }, grains: { readonly cost: boolean }): boolean => can.costView && grains.cost

/**
 * owb-pd8b (pd3 as landed): price against cost is read with the price, the cost AND the margin grain (what a price earns is a margin) —
 * without one of them the Cost tab does not ask: the card says why, and Keep (which counts with its cost now) says why too.
 */
/**
 * owb-pd8b (pd3 as landed): Keep keeps it alone only where the company's own switch is on AND the person may approve cost sheets
 * (costing.sheets.approve); else it goes to Finance (four eyes). The Keep window says which before the press.
 */
export const KEEP_ALONE_RIGHT = 'costing.sheets.approve'
export const keepsAlone = (oneKeeper: boolean, can: (permission: string) => boolean): boolean => oneKeeper && can(KEEP_ALONE_RIGHT)

export const priceAgainstCostOpen = (grains: { readonly price: boolean; readonly cost: boolean; readonly margin: boolean }): boolean => grains.price && grains.cost && grains.margin

const num = (value: string | null | undefined): number => (value === null || value === undefined || value === '' ? 0 : Number(value))
/** Two decimals, as every money column shows it. */
export const cents = (value: number): string => (Math.round(value * 100) / 100).toFixed(2)

export interface PartAmount {
  readonly part: CostPart
  /** For one piece, two decimals. */
  readonly amount: string
  /** Its share of what is known, in whole percent. */
  readonly share: number
}

export interface CostOfOne {
  readonly size: string
  readonly parts: readonly PartAmount[]
  /** What is known so far (always). */
  readonly knownTotal: string
  /** The cost of one piece; null while an input is missing. */
  readonly total: string | null
  readonly complete: boolean
}

/** The cost of one piece in a size, in its 4 parts; null: the components have no split for that size (or no figure: no grain). */
export function costOfOne(view: Pick<ComponentsView, 'split'>, size: string): CostOfOne | null {
  const cell = view.split.find((entry) => entry.size === size)
  if (!cell || cell.knownTotal === undefined) return null
  const sums = new Map<CostPart, number>(COST_PARTS.map((part): [CostPart, number] => [part, 0]))
  for (const category of cell.categories) sums.set(partOf(category.category), (sums.get(partOf(category.category)) ?? 0) + num(category.amount))
  const known = COST_PARTS.reduce((sum, part) => sum + (sums.get(part) ?? 0), 0)
  return {
    size,
    parts: COST_PARTS.map((part) => ({ part, amount: cents(sums.get(part) ?? 0), share: known > 0 ? Math.round(((sums.get(part) ?? 0) / known) * 100) : 0 })),
    knownTotal: cents(num(cell.knownTotal)),
    total: cell.complete && cell.total !== null && cell.total !== undefined ? cents(num(cell.total)) : null,
    complete: cell.complete,
  }
}

/** The size the cost is shown in: the asked one when costed, else the style's base size, else the first one. */
export function costSizeOf(view: Pick<ComponentsView, 'sizes'>, asked: string | null, baseSize: string | null): string | null {
  if (asked && view.sizes.includes(asked)) return asked
  if (baseSize && view.sizes.includes(baseSize)) return baseSize
  return view.sizes[0] ?? null
}

/** A part's lines in a size (every-size lines and the size's own), the biggest first. */
export function linesOfPart(view: Pick<ComponentsView, 'lines'>, size: string, part: CostPart): ComponentLine[] {
  return view.lines.filter((line) => (line.size === null || line.size === size) && partOf(line.category) === part).sort((a, b) => num(b.cost) - num(a.cost))
}

/** The minutes of the route in a size (the LABOUR lines costed by time: their quantity is minutes). */
export function minutesOf(view: Pick<ComponentsView, 'lines'>, size: string): number {
  return linesOfPart(view, size, 'work').reduce((sum, line) => sum + (line.uom === null ? num(line.quantity) : 0), 0)
}

/**
 * owr-s4-15c (look round 3 SP-15 b; prototype js/cost.js:62 "60 % on the work", :90 "overhead 60 % on the work") — the overhead the live
 * cost REALLY counts in a size, from its OVERHEAD lines (the ONE read the Overhead line and the rates card both say): the overhead
 * rules on the labour (a line with a percent, sheet-components `absorb` PERCENT_OF_LABOUR: one percent, or the lowest and the highest),
 * the costing settings' percent on the materials and the work (only while no rule is in force: source COSTING_SETTINGS), and the rules
 * with an amount (per minute, per machine hour, per piece: no percent), summed for one piece. null: no overhead line.
 */
export interface OverheadFacts {
  readonly onWork: { readonly low: number; readonly high: number } | null
  readonly onAll: number | null
  /** Two decimals; null: no overhead with an amount. */
  readonly fixed: string | null
}

export function overheadOf(view: Pick<ComponentsView, 'lines'>, size: string): OverheadFacts | null {
  const lines = linesOfPart(view, size, 'overhead')
  if (lines.length === 0) return null
  const has = (line: ComponentLine) => line.pct !== null && line.pct !== undefined
  const work = lines.filter((line) => has(line) && line.source !== 'COSTING_SETTINGS').map((line) => Number(line.pct))
  const all = lines.find((line) => has(line) && line.source === 'COSTING_SETTINGS')
  const fixed = lines.filter((line) => !has(line))
  return {
    onWork: work.length > 0 ? { low: Math.min(...work), high: Math.max(...work) } : null,
    onAll: all ? Number(all.pct) : null,
    fixed: fixed.length > 0 ? cents(fixed.reduce((sum, line) => sum + num(line.cost), 0)) : null,
  }
}

/**
 * owr-f1-b (owr-s4-15c open 2; honest UI): an overhead RULE is in force in the live cost — an overhead line with a percent on the work, or
 * one with an amount (overheadOf's `onWork` / `fixed`); the costing settings' percent then is not what this product counts. The same facts
 * the rates card reads (null / undefined: no overhead line, or the live cost not read — nothing to say).
 */
export const overheadRuleInForce = (facts: OverheadFacts | null | undefined): boolean => !!facts && (facts.onWork !== null || facts.fixed !== null)

const OVERHEAD_KEYS = {
  how: { all: 'now.how.overheadPct', work: 'now.how.overheadWork', plus: 'now.how.overheadWorkPlus', fixed: 'now.how.overheadFixed', none: 'now.how.overhead' },
  card: { all: 'ratesCard.overhead', work: 'ratesCard.overheadWork', plus: 'ratesCard.overheadWorkPlus', fixed: 'ratesCard.overheadFixed', none: 'ratesCard.noOverhead' },
} as const

/**
 * The overhead in words, the same facts for both places: `how` = the Overhead line's "How it is worked out" (`now.how.*`), `card` = the
 * rates card's part of its sentence (`ratesCard.*`). null facts: no overhead (the line keeps its general words, the card "no overhead").
 */
export function overheadWordsOf(facts: OverheadFacts | null, form: 'how' | 'card', money: (amount: string) => string = (amount) => amount): Words {
  const keys = OVERHEAD_KEYS[form]
  if (!facts) return { key: keys.none }
  const pctOf = (range: { readonly low: number; readonly high: number }) => (range.low === range.high ? range.low : `${range.low}–${range.high}`)
  if (facts.onAll !== null) return { key: keys.all, params: { pct: facts.onAll } }
  if (facts.onWork && facts.fixed !== null) return { key: keys.plus, params: { pct: pctOf(facts.onWork), amount: money(facts.fixed) } }
  if (facts.onWork) return { key: keys.work, params: { pct: pctOf(facts.onWork) } }
  if (facts.fixed !== null) return { key: keys.fixed, params: { amount: money(facts.fixed) } }
  return { key: keys.none }
}

/** How a part is worked out, in words (the table's second column). owr-s4-15c: `money` writes the overhead's amount (overheadWordsOf). */
export function howOf(view: Pick<ComponentsView, 'lines'>, size: string, part: CostPart, money?: (amount: string) => string): Words {
  const lines = linesOfPart(view, size, part)
  switch (part) {
    case 'materials':
      return { key: 'now.how.materials', params: { count: lines.length } }
    case 'work':
      return { key: 'now.how.work', params: { minutes: Math.round(minutesOf(view, size) * 10) / 10 } }
    case 'overhead':
      // owr-s4-15c (SP-15 b): what the overhead lines really are — a rule's percent is "on the work", the settings' "on the materials
      // and the work" (was: any percent said "on the materials and the work").
      return overheadWordsOf(overheadOf(view, size), 'how', money)
    case 'other':
      return lines.length > 0 ? { key: 'now.how.other', params: { count: lines.length } } : { key: 'now.how.otherNone' }
  }
}

// ---- the top line --------------------------------------------------------------------------------------------------------

export interface Kept {
  readonly amount: string
  readonly version: number
  readonly keptAt: string
}

/** One agreed price against the cost (`GET …/price-against-cost`). */
export interface PriceRow {
  readonly flag: 'OK' | 'UNDER_TARGET' | 'UNDER_COST' | null
}

/** owr-s4-6 (C11): the rough standard of a kind when no version is kept (price against cost `standard`, from ROUGH). */
export interface Rough {
  readonly amount: string
  /** The name of the type whose rough standard is in use ("Race suit"), as the server names it. */
  readonly kind: string
}

/** "Race suit" → "race suit" for "the rough standard of a race suit"; a name in capitals ("CE") stays. */
export const kindWord = (kind: string): string => (/^[A-Z][a-z]/.test(kind) ? kind.charAt(0).toLowerCase() + kind.slice(1) : kind)

/** owr-s4-6 (C11): the price against cost's `standard` as the rough one when it is the rough standard of its kind; else null. */
export function roughOf(standard: { readonly from: string | null; readonly amount: string | null; readonly kind: string } | null | undefined): Rough | null {
  return standard && standard.from === 'ROUGH' && standard.amount !== null ? { amount: standard.amount, kind: standard.kind } : null
}

/**
 * The line on top (design § 5zh; prototype cost.js:48): "Standard cost € 190 for one piece · version 1" (owr-s4-6 C11: or "· the rough
 * standard of its kind" with its amount; C9: "in <leather>" when the product has several) · "Cost now € 185.60: € 4.40 lower" · "n of m
 * agreed prices are under the target of t %". `money` writes an amount in the page's language.
 * owr-s4-20b (look round 4 SP-15 i, bug; prototype js/cost.js:48 and :86-87 read ONE `last`): the line and "Standard cost, kept" say ONE
 * state. The card lists the versions with their yes (kept/model keptVersionsOf); the standard the orders count with is the server's
 * (price against cost `kept`: the FROZEN standard Keep leaves — a version approved without Keep leaves none, as the seed's). So with
 * kept versions in the table and none in force, the line says the card's words "No kept version counts today, …" (`top.notInForce`),
 * never "No standard cost is kept yet" above two kept versions. `shownKept`: how many kept versions the card lists (absent: none).
 */
export function topLineOf(
  input: {
    /** undefined: not read (the price against cost could not be read: the sentence is left out). */
    readonly kept: Kept | null | undefined
    /** owr-s4-6 (C11): the rough standard of its kind, when none is kept; absent or null: none. */
    readonly rough?: Rough | null
    /** owr-s4-20b (SP-15 i): the kept versions "Standard cost, kept" lists — the same number its own answer reads (keptAnswerOf). */
    readonly shownKept?: number
    /** owr-s4-6 (C9): the leather the line speaks of (the product has several); absent or null: no leather named. */
    readonly leather?: string | null
    readonly costNow: string | null
    /** null: not read (the sentence of the agreed prices is left out). */
    readonly rows: readonly PriceRow[] | null
    readonly targetPct: string
  },
  money: (amount: string) => string,
): Words[] {
  const words: Words[] = []
  const leather = input.leather ?? null
  const rough = input.kept ? null : (input.rough ?? null)
  if (input.kept !== undefined) {
    if (input.kept) words.push(leather ? { key: 'top.keptIn', params: { amount: money(input.kept.amount), version: input.kept.version, leather } } : { key: 'top.kept', params: { amount: money(input.kept.amount), version: input.kept.version } })
    else if (rough) words.push(leather ? { key: 'top.roughAmountIn', params: { amount: money(rough.amount), leather } } : { key: 'top.roughAmount', params: { amount: money(rough.amount) } })
    else words.push({ key: (input.shownKept ?? 0) > 0 ? 'top.notInForce' : 'top.rough' })
  }
  // The cost now against the standard the orders count with: the kept one, else the rough one (the prototype's std).
  const standard = input.kept ? input.kept.amount : rough ? rough.amount : null
  if (input.costNow === null) words.push({ key: 'top.nowUnknown' })
  else if (standard === null) words.push({ key: 'top.now', params: { amount: money(input.costNow) } })
  else {
    const diff = Math.round((Number(input.costNow) - Number(standard)) * 100) / 100
    words.push(diff === 0 ? { key: 'top.nowSame', params: { amount: money(input.costNow) } } : { key: diff > 0 ? 'top.nowHigher' : 'top.nowLower', params: { amount: money(input.costNow), diff: money(cents(Math.abs(diff))) } })
  }
  if (input.rows === null) return words
  const target = Number(input.targetPct)
  const under = input.rows.filter((row) => row.flag === 'UNDER_TARGET' || row.flag === 'UNDER_COST').length
  if (input.rows.length === 0) words.push({ key: 'top.noPrices' })
  else if (under > 0) words.push({ key: 'top.under', params: { count: under, total: input.rows.length, target } })
  else words.push({ key: 'top.allKeep', params: { count: input.rows.length, target } })
  return words
}

// ---- price against cost ----------------------------------------------------------------------------------------------------

/** A row's flag in words and tone (never colour alone: the words say it). */
export function flagOf(flag: PriceRow['flag']): { readonly key: string; readonly tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  switch (flag) {
    case 'OK':
      return { key: 'price.flag.OK', tone: 'success' }
    case 'UNDER_TARGET':
      return { key: 'price.flag.UNDER_TARGET', tone: 'warning' }
    case 'UNDER_COST':
      return { key: 'price.flag.UNDER_COST', tone: 'danger' }
    default:
      return { key: 'price.flag.none', tone: 'neutral' }
  }
}

/** The margin bar: its fill (0–100 %) and where the target mark stands. */
export function marginBarOf(marginPct: string | null, targetPct: string): { readonly fill: number; readonly mark: number } {
  const clamp = (value: number) => Math.max(0, Math.min(100, value))
  return { fill: marginPct === null ? 0 : clamp(Number(marginPct)), mark: clamp(Number(targetPct)) }
}

// ---- Keep ----------------------------------------------------------------------------------------------------------------------

export const KEEP_REASON_MAX = 200

/** Why "Keep" is held: no cost now, the same as kept, no reason, a write running; null: it keeps. */
export function keepHeldOf(input: { readonly costNow: string | null; readonly kept: Kept | null; readonly reason: string; readonly busy: boolean }): Words | null {
  if (input.busy) return { key: 'keep.held.busy' }
  if (input.costNow === null) return { key: 'keep.held.unknown' }
  if (input.kept && Number(input.kept.amount) === Number(input.costNow)) return { key: 'keep.held.same' }
  if (!input.reason.trim()) return { key: 'keep.held.reason' }
  return null
}

/**
 * owb-pd-f4w: the cost now Keep keeps. With the garments per carton typed under More (the table's read counts with them) and the table
 * complete in the base size (the size Keep counts), it is the table's total, and Keep sends the number (the server counts with it and
 * keeps it); otherwise the server's cost now (with the newest kept number, if any), nothing sent.
 */
export function keepCostNowOf(input: {
  readonly serverCostNow: string | null
  readonly table: { readonly total: string | null; readonly complete: boolean; readonly size: string } | null
  readonly baseSize: string | null
  readonly carton: number | null
}): { readonly costNow: string | null; readonly piecesPerCarton?: number } {
  const { table, carton } = input
  if (carton !== null && table && table.complete && table.total !== null && input.baseSize !== null && table.size === input.baseSize) return { costNow: table.total, piecesPerCarton: carton }
  return { costNow: input.serverCostNow }
}

/** What happened after Keep: kept (version n) or sent for approval to Finance (four eyes, the company's default). */
export function keepDoneOf(answer: { readonly mode: 'KEPT' | 'SENT_FOR_APPROVAL'; readonly kept: Kept | null }, money: (amount: string) => string): Words {
  return answer.mode === 'KEPT' && answer.kept ? { key: 'keep.done.kept', params: { version: answer.kept.version, amount: money(answer.kept.amount) } } : { key: 'keep.done.sent' }
}

/** Keep's refusals (pd3 as landed, 409 at `refusal/<CODE>`): owb-pd8b adds KEPT_TODAY (a second Keep the same day) and NO_APPROVER. */
export const KEEP_REFUSALS = ['SAME_AS_KEPT', 'TOTAL_MOVED', 'MISSING_PARTS', 'KEPT_TODAY', 'NO_APPROVER'] as const

/** A refused write in words: a known refusal code (its own, an issue's, the end of an issue's path) first, else the kind of answer. */
export function refusalOf(error: unknown, known: readonly string[] = KEEP_REFUSALS): Words {
  const value = error as { kind?: string; code?: unknown; issues?: ReadonlyArray<{ code?: unknown; path?: unknown }> } | null
  const codes: string[] = []
  if (typeof value?.code === 'string') codes.push(value.code)
  for (const issue of value?.issues ?? []) {
    if (typeof issue.code === 'string') codes.push(issue.code)
    const path = typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('/') : ''
    const last = path.split(/[/.]/).pop()
    if (last) codes.push(last)
  }
  const hit = codes.find((code) => known.includes(code))
  return hit ? { key: `refusal.${hit}` } : { key: problemKeyOf(error) }
}

/**
 * owr-s4-15c (look round 3 SP-16): the API's answer "no active colourway to cost" — a 404 at the issue path `refusal/NO_COLOURWAY`
 * (factory-api costing/sheet-components/refusals). Nothing failed: the product has no colourway yet (Overview & variants adds one).
 */
export const NO_COLOURWAY_PATH = 'refusal/NO_COLOURWAY'
export function isNoColourway(error: unknown): boolean {
  const value = error as { kind?: string; issues?: ReadonlyArray<{ path?: unknown }> } | null
  if (value?.kind !== 'not_found') return false
  return (value.issues ?? []).some((issue) => (typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('/') : '') === NO_COLOURWAY_PATH)
}

/**
 * owr-s4-15c (SP-16): the live cost's failed read (a `cost-sheets` read problem, versions/model readProblem) as the card's state and
 * its words — no colourway = nothing to cost yet, with what is missing and where to add it (never "something went wrong on the
 * server"); every other kind its own words (was: always "Something went wrong on the server").
 */
export function nowReadOf(problem: string): { readonly state: 'empty' | 'failed'; readonly problem: string } {
  switch (problem) {
    case 'verProblem.read.noColourway':
      return { state: 'empty', problem: 'problem.noColourway' }
    case 'verProblem.read.forbidden':
      return { state: 'failed', problem: 'problem.forbidden' }
    case 'verProblem.read.notFound':
      return { state: 'failed', problem: 'problem.notFound' }
    case 'verProblem.read.invalid':
      return { state: 'failed', problem: 'problem.invalid' }
    // owr-s4-20b (look round 4 SP-16, the 429 words): a rate limit is no server fault — its own words.
    case 'verProblem.read.rateLimited':
      return { state: 'failed', problem: 'problem.rateLimited' }
    default:
      return { state: 'failed', problem: 'problem.unavailable' }
  }
}

/**
 * A failed call as a `problem.*` key of `products-cost` (the API's kind, never its English). owr-s4-20b (look round 4 SP-13 b, SP-16):
 * a 429 (`rate_limited`) says "Too many requests: wait a moment, then try again." — never "Something went wrong on the server".
 */
export function problemKeyOf(error: unknown): string {
  if (isNoColourway(error)) return 'problem.noColourway' // owr-s4-15c (SP-16)
  switch ((error as { kind?: string } | null)?.kind) {
    case 'rate_limited':
      return 'problem.rateLimited'
    case 'forbidden':
    case 'step_up':
      return 'problem.forbidden'
    case 'not_found':
      return 'problem.notFound'
    case 'conflict':
      return 'problem.conflict'
    case 'invalid':
      return 'problem.invalid'
    case 'signed_out':
      return 'problem.signedOut'
    case 'unavailable':
      return 'problem.offline'
    default:
      return 'problem.unavailable'
  }
}
