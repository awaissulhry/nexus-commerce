import { hidesOfText, troubleText, type DeliveryAsk, type DeliveryTell, type NotGoodFault, type NotGoodLine, type TroubleLine } from '@nexus/factory-domain/inventory/deliveries/came'
import { asDecimal, isDecimal, multiplyDecimals, sumDecimals, compareDecimals, subtractDecimals } from './numbers'
import type { Came, CameBody, Coming, Deliveries, DeliveryFacts, DueLine, FromCustomer } from './api'
import { quantityInField, readQuantity, readTwoWays } from '../../../../lib/typed-quantity'

/** Stock › Deliveries: what the list shows and what the window "It came…" sends. Pure. */

// ---- the list ----
export const DELIVERY_SHOWS = ['all', 'late', 'bad', 'customers'] as const
export type DeliveryShow = (typeof DELIVERY_SHOWS)[number]

export interface DeliveryGroups {
  readonly late: readonly Coming[]
  readonly today: readonly Coming[]
  readonly next: readonly Coming[]
  readonly customers: readonly FromCustomer[]
  /** Goods without an order, and deliveries that need somebody's yes. */
  readonly waits: readonly Came[]
  readonly came: readonly Came[]
}
/** The list in its groups; a chip keeps only what it names. */
export function groupsOf(list: Deliveries, show: DeliveryShow): DeliveryGroups {
  const comes = show === 'all' || show === 'late' ? list.coming : []
  const waits = list.came.filter((row) => row.state === 'NO_ORDER' || row.state === 'WAITS_YES')
  const came = list.came.filter((row) => !waits.includes(row))
  return {
    late: comes.filter((row) => row.daysLate > 0),
    today: show === 'late' ? [] : comes.filter((row) => row.daysLate <= 0 && row.day <= list.today),
    next: show === 'late' ? [] : comes.filter((row) => row.daysLate <= 0 && row.day > list.today),
    customers: show === 'all' || show === 'customers' ? list.fromCustomers : [],
    waits: show === 'all' ? waits : [],
    came: show === 'all' ? came : show === 'bad' ? came.filter((row) => row.state === 'NOT_GOOD') : show === 'customers' ? came.filter((row) => row.fromCustomer) : [],
  }
}
export const isEmptyList = (list: Deliveries): boolean => list.coming.length + list.fromCustomers.length + list.came.length === 0
export const nothingComes = (list: Deliveries): boolean => list.coming.length + list.fromCustomers.length === 0

// ---- the window ----
/** How the hides of a line are written down; NONE: a person said that none of them came. */
export type LeatherWay = 'EACH' | 'LIST' | 'SUM' | 'NONE'
export interface HideDraft {
  readonly key: string
  readonly supplierCode: string
  readonly area: string
  readonly grade: string | null
  readonly notGood: { readonly fault: NotGoodFault; readonly word: string } | null
}
export interface CameLineDraft {
  readonly id: string
  /** As typed, in the person's way of writing. Leather: not used. */
  readonly came: string
  /** Null: its usual place. */
  readonly placeId: string | null
  readonly theirLot: string
  readonly moreReason: string
  readonly notGood: { readonly fault: NotGoodFault; readonly quantity: string; readonly word: string } | null
  readonly way: LeatherWay
  readonly hides: readonly HideDraft[]
  readonly sum: { readonly area: string; readonly hides: string }
  /** A person looked at a size no hide has, and said that it is right: of these very numbers. */
  readonly sure?: string | null
}
export interface CameDraft {
  readonly lines: readonly CameLineDraft[]
  readonly paper: string
  readonly tell: DeliveryTell
  readonly ask: DeliveryAsk
  readonly word: string
}

/** A quantity as its field shows it, in the way `numberOf` reads it back. */
export const typed = (value: string, comma: boolean): string => quantityInField(value, comma ? 'it' : 'en')
/** A typed number as the server reads it; null: no number, or one that could be two. Zero is a number here: nothing of it came. */
export const numberOf = (text: string): string | null => {
  const value = readQuantity(text)
  return value !== null && isDecimal(value) ? asDecimal(value) : null
}
/** Why a typed number is none: it could be two (how to write each), else what the window says. */
export const unread = (text: string, otherwise: Phrase, thing?: string): Phrase => {
  const two = readTwoWays(text)
  return two === null ? otherwise : thing === undefined ? { key: 'twoWays', params: two } : { key: 'twoWaysOf', params: { thing, ...two } }
}
let hideKeys = 0
export const newHide = (over: Partial<HideDraft> = {}): HideDraft => ({ key: `h${++hideKeys}`, supplierCode: '', area: '', grade: null, notGood: null, ...over })
/** At most so many empty lines stand ready for leather: a delivery of a hundred hides is read from their list, or summed. */
const HIDES_READY = 20

/** The window as the order fills it in: everything came, at its usual place; the person changes only what is different. */
export function draftOf(facts: DeliveryFacts, comma: boolean): CameDraft {
  return {
    lines: facts.lines.map((line) => ({
      id: line.purchaseOrderLineId,
      came: typed(line.open, comma),
      placeId: null,
      theirLot: '',
      moreReason: '',
      notGood: null,
      way: 'EACH',
      hides: line.item.tracking === 'HIDE' ? Array.from({ length: Math.min(HIDES_READY, Math.max(1, line.hides ?? 1)) }, () => newHide()) : [],
      sum: { area: typed(line.open, comma), hides: line.hides ? String(line.hides) : '' },
    })),
    paper: facts.notice?.ddtNumber ?? '',
    // Nobody is said to have told them before a person says it: without a mail that can go, nobody did yet.
    tell: facts.may.tell && facts.mail.ready ? 'MAIL' : 'LATER',
    ask: 'REPLACEMENT',
    word: '',
  }
}

const isLeather = (line: DueLine): boolean => line.item.tracking === 'HIDE'
const filled = (hide: HideDraft): boolean => hide.area.trim() !== ''
/** A place as people call it, with the code on its label. */
export const placeSaid = (place: { readonly code: string; readonly name: string }): string => (place.name.trim() && place.name !== place.code ? `${place.name} (${place.code})` : place.code)
export const nameOf = (line: Pick<DueLine, 'item' | 'colour'>): string => [line.item.name, line.colour?.name].filter(Boolean).join(', ')

/** How much of a line came, in the order's unit; null: a number is missing or wrong. Hides nobody wrote down are not "missing": nobody said yet whether they came. */
export function cameOf(line: DueLine, draft: CameLineDraft): string | null {
  if (!isLeather(line)) return numberOf(draft.came)
  if (draft.way === 'SUM') return numberOf(draft.sum.area)
  if (draft.way === 'NONE') return '0'
  if (!draft.hides.some(filled)) return null
  const areas = draft.hides.filter(filled).map((hide) => numberOf(hide.area))
  return areas.some((area) => area === null) ? null : sumDecimals(areas as string[])
}
export const hidesCame = (draft: CameLineDraft): number => (draft.way === 'SUM' ? Number(numberOf(draft.sum.hides) ?? '0') : draft.way === 'NONE' ? 0 : draft.hides.filter(filled).length)

export interface LineState {
  readonly came: string | null
  /** Less than is still to come, beyond what is no difference; `missingUom`: in this unit (hides an order counts are missing by the hide). */
  readonly missing: string | null
  readonly missingUom: string
  /** Less than was ordered, but within what may differ: the line is complete all the same, and the window says why. */
  readonly within: string | null
  /** More than was ordered, beyond what is no difference: the person says why it is kept. */
  readonly more: string | null
  /** How much is not good. */
  readonly bad: string | null
}
export function stateOf(line: DueLine, draft: CameLineDraft): LineState {
  const came = cameOf(line, draft)
  if (came === null) return { came: null, missing: null, missingUom: line.uom, within: null, more: null, bad: null }
  const open = asDecimal(line.open)
  const all = sumDecimals([open, asDecimal(line.cameBefore)])
  const share = (pct: string | null) => multiplyDecimals(all, pct ?? '0', 100)
  const under = subtractDecimals(open, share(line.underPct))
  const over = sumDecimals([open, share(line.overPct)])
  const bad = isLeather(line) ? (draft.way === 'SUM' || draft.way === 'NONE' ? '0' : sumDecimals(draft.hides.filter((hide) => filled(hide) && hide.notGood).map((hide) => numberOf(hide.area) ?? '0'))) : (draft.notGood ? (numberOf(draft.notGood.quantity) ?? '0') : '0')
  const notGood = compareDecimals(bad, '0') > 0 ? bad : null
  // Hides an order counts: the last one makes it complete, whatever it measures (the server's own rule, receipts/rules expectedBaseOf).
  if (line.countsHides && line.hides) {
    const each = Number(line.open) / line.hides
    const left = line.hides - hidesCame(draft)
    const expected = Number(came) + Number(line.cameBefore) + left * each
    const beyond = (pct: string | null): boolean => Math.abs(left) * each > (expected * Number(pct ?? '0')) / 100
    return { came, missing: left > 0 && beyond(line.underPct) ? String(left) : null, missingUom: 'HIDE', within: null, more: left < 0 && beyond(line.overPct) ? String(-left) : null, bad: notGood }
  }
  return {
    came,
    missing: compareDecimals(came, under) < 0 ? subtractDecimals(open, came) : null,
    missingUom: line.uom,
    within: compareDecimals(came, '0') > 0 && compareDecimals(came, open) < 0 && compareDecimals(came, under) >= 0 ? subtractDecimals(open, came) : null,
    more: compareDecimals(came, over) > 0 ? subtractDecimals(came, open) : null,
    bad: notGood,
  }
}

const SQUARE_FEET: Readonly<Record<string, number>> = { FT2: 1, M2: 10.7639, DM2: 0.107639 }
/** No hide is as small or as large as this, in square feet: a lamb has more, a bull has less. */
const HIDE_FROM = 3
const HIDE_TO = 100
/** So many times smaller or larger than the hides the order speaks of: a digit too few or too many, not another hide. */
const HIDE_TIMES = 3
export interface OddHide {
  /** What one hide would measure, in the line's unit. */
  readonly each: string
  /** The numbers it was worked out from: a person's "that is right" is for these. */
  readonly of: string
}
/** The size of a hide that no hide has (the number of hides typed as their area, a point too much): asked once. Null: none. */
export function oddHideOf(line: DueLine, draft: CameLineDraft): OddHide | null {
  const feet = SQUARE_FEET[line.uom]
  if (!isLeather(line) || feet === undefined || draft.way === 'NONE') return null
  const usual = line.hides ? Number(line.open) / line.hides : 0
  const odd = (area: number): boolean => area > 0 && (area * feet < HIDE_FROM || area * feet > HIDE_TO || (usual > 0 && (area * HIDE_TIMES < usual || area > usual * HIDE_TIMES)))
  if (draft.way === 'SUM') {
    const [area, hides] = [Number(numberOf(draft.sum.area) ?? '0'), Number(numberOf(draft.sum.hides) ?? '0')]
    return area > 0 && hides > 0 && odd(area / hides) ? { each: String(Math.round((area / hides) * 100) / 100), of: `${area}/${hides}` } : null
  }
  const areas = draft.hides.filter(filled).map((hide) => Number(numberOf(hide.area) ?? '0')).filter(odd)
  return areas.length > 0 ? { each: String(areas[0]), of: areas.join('/') } : null
}

export interface Trouble {
  readonly notGood: readonly NotGoodLine[]
  readonly missing: readonly TroubleLine[]
}
/** What is wrong with the delivery, as the supplier reads it. */
export function troubleOf(facts: DeliveryFacts, draft: CameDraft): Trouble {
  const notGood: NotGoodLine[] = []
  const missing: TroubleLine[] = []
  for (const line of facts.lines) {
    const own = draft.lines.find((entry) => entry.id === line.purchaseOrderLineId)!
    const state = stateOf(line, own)
    const said = { name: line.item.name, colour: line.colour?.name ?? null, code: line.supplierCode, uom: line.uom }
    if (state.bad) {
      if (isLeather(line)) {
        const bad = own.hides.filter((hide) => filled(hide) && hide.notGood)
        for (const key of new Set(bad.map((hide) => `${hide.notGood!.fault}|${hide.notGood!.word.trim()}`))) {
          const same = bad.filter((hide) => `${hide.notGood!.fault}|${hide.notGood!.word.trim()}` === key)
          notGood.push({ ...said, quantity: sumDecimals(same.map((hide) => numberOf(hide.area) ?? '0')), fault: same[0]!.notGood!.fault, word: same[0]!.notGood!.word.trim() || null })
        }
      } else notGood.push({ ...said, quantity: state.bad, fault: own.notGood!.fault, word: own.notGood!.word.trim() || null })
    }
    if (state.missing) missing.push({ ...said, uom: state.missingUom, quantity: state.missing })
  }
  return { notGood, missing }
}

/** The very text the supplier gets; null: nothing is wrong. */
export function supplierReads(facts: DeliveryFacts, draft: CameDraft): string | null {
  const trouble = troubleOf(facts, draft)
  return troubleText({ language: facts.language, orderNumber: facts.order.number, paper: draft.paper || null, ...trouble, ask: draft.ask, word: draft.word || null })
}

export interface Phrase {
  readonly key: string
  readonly params?: Record<string, string | number>
}
/** A measure typed that is none ("abc", 0); an empty one, or one that could be two numbers, is said elsewhere. */
export const wrongArea = (text: string): boolean => text.trim() !== '' && readTwoWays(text) === null && Number(numberOf(text) ?? '0') <= 0
/** A number of hides that is none: half a hide, 0. */
export const wrongHides = (text: string): boolean => text.trim() !== '' && !(Number.isInteger(Number(numberOf(text) ?? 'NaN')) && Number(numberOf(text)) >= 1)

/** Why the press waits; null: it can go. */
export function cameHeld(facts: DeliveryFacts, draft: CameDraft): Phrase | null {
  let some = false
  for (const line of facts.lines) {
    const own = draft.lines.find((entry) => entry.id === line.purchaseOrderLineId)!
    const state = stateOf(line, own)
    const thing = nameOf(line)
    if (state.came === null) {
      const wrong = !isLeather(line) ? own.came : own.way === 'SUM' ? own.sum.area : (own.hides.find((hide) => filled(hide) && numberOf(hide.area) === null)?.area ?? '')
      return unread(wrong, { key: leatherUnsaid(line, own) ? 'came.held.did' : 'came.held.number', params: { thing } }, thing)
    }
    if (isLeather(line) && own.way === 'SUM' && compareDecimals(state.came, '0') > 0) {
      const hides = Number(numberOf(own.sum.hides) ?? 'NaN')
      if (!Number.isInteger(hides) || hides < 1) return { key: 'came.held.hides', params: { thing } }
    }
    if (own.notGood && !isLeather(line)) {
      const bad = numberOf(own.notGood.quantity)
      if (bad === null || compareDecimals(bad, '0') <= 0 || compareDecimals(bad, state.came) > 0) return unread(own.notGood.quantity, { key: 'came.held.bad', params: { thing } }, thing)
    }
    const odd = oddHideOf(line, own)
    if (odd !== null && own.sure !== odd.of) return { key: 'came.held.odd', params: { thing } }
    if (state.more && own.moreReason.trim() === '') return { key: 'came.held.more', params: { thing } }
    if (compareDecimals(state.came, '0') > 0) some = true
  }
  return some ? null : { key: 'came.held.nothing' }
}

/** Leather nobody wrote anything about: the window asks whether it came, and the supplier is told nothing of it. */
const leatherUnsaid = (line: DueLine, draft: CameLineDraft): boolean => isLeather(line) && (draft.way === 'EACH' || draft.way === 'LIST') && !draft.hides.some(filled)
export const leatherOpen = (facts: DeliveryFacts, draft: CameDraft): readonly string[] => facts.lines.filter((line) => leatherUnsaid(line, draft.lines.find((entry) => entry.id === line.purchaseOrderLineId)!)).map(nameOf)

export function bodyOf(facts: DeliveryFacts, draft: CameDraft, photos: number): CameBody {
  const trouble = troubleOf(facts, draft)
  const wrong = trouble.notGood.length + trouble.missing.length > 0
  return {
    purchaseOrderId: facts.order.id,
    version: facts.order.version,
    lines: facts.lines.map((line) => {
      const own = draft.lines.find((entry) => entry.id === line.purchaseOrderLineId)!
      const state = stateOf(line, own)
      const base = {
        purchaseOrderLineId: line.purchaseOrderLineId,
        ...(own.placeId ? { locationId: own.placeId } : {}),
        ...(own.theirLot.trim() ? { theirLot: own.theirLot.trim() } : {}),
        ...(state.more && own.moreReason.trim() ? { moreReason: own.moreReason.trim() } : {}),
      }
      if (isLeather(line)) {
        if (own.way === 'SUM') return compareDecimals(state.came ?? '0', '0') > 0 ? { ...base, sum: { area: state.came!, hides: hidesCame(own) } } : { ...base, hides: [] }
        if (own.way === 'NONE') return { ...base, hides: [] }
        return { ...base, hides: own.hides.filter(filled).map((hide) => ({ area: numberOf(hide.area)!, supplierCode: hide.supplierCode.trim() || null, grade: hide.grade, ...(hide.notGood ? { notGood: { fault: hide.notGood.fault, word: hide.notGood.word.trim() || null } } : {}) })) }
      }
      return { ...base, came: state.came!, ...(own.notGood && state.bad ? { notGood: { fault: own.notGood.fault, quantity: state.bad, word: own.notGood.word.trim() || null } } : {}) }
    }),
    ...(draft.paper.trim() ? { supplierDdtNumber: draft.paper.trim(), ...(facts.notice?.ddtNumber === draft.paper.trim() && facts.notice.ddtDate ? { supplierDdtDate: facts.notice.ddtDate } : {}) } : {}),
    ...(facts.notice ? { shipNoticeId: facts.notice.id } : {}),
    tell: wrong ? draft.tell : 'LATER',
    ask: draft.ask,
    contactId: facts.contact?.id ?? null,
    word: draft.word.trim() || null,
    photos: draft.tell === 'MAIL' && trouble.notGood.length > 0 ? photos : 0,
  }
}

/** Their list of hides, pasted or from a file, as lines to look at before the press. */
export function hidesFromList(text: string, grades: readonly string[], comma: boolean): { readonly hides: readonly HideDraft[]; readonly skipped: number } {
  const read = hidesOfText(text)
  return { hides: read.hides.map((hide) => newHide({ supplierCode: hide.supplierCode ?? '', area: typed(hide.area, comma), grade: hide.grade && grades.includes(hide.grade) ? hide.grade : null })), skipped: read.skipped }
}

/** What a customer gives is kept as a lot of theirs, also of a thing we keep without lots; leather kept hide by hide comes on its own page. */
export const comesAsLot = (tracking: string): boolean => tracking === 'LOT' || tracking === 'NONE'
/** Less than is still due of something was typed (nothing, or not whole): then a person may say that this is all. */
export const comesShort = (lines: readonly { readonly open: string }[], came: readonly string[]): boolean =>
  lines.some((line, index) => compareDecimals(numberOf(came[index] ?? '') ?? '0', line.open) < 0)
/** More than is still due of something was typed: what is over goes to the customer's other orders. */
export const comesOver = (lines: readonly { readonly open: string }[], came: readonly string[]): boolean => lines.some((line, index) => compareDecimals(numberOf(came[index] ?? '') ?? '0', line.open) > 0)
/** Nothing of these came, before or now: "that is all" does not end them, nobody could make the order without them. */
export const staysAsked = <Line extends { readonly came: boolean }>(lines: readonly Line[], came: readonly string[]): readonly Line[] => lines.filter((line, index) => !line.came && compareDecimals(numberOf(came[index] ?? '') ?? '0', '0') === 0)
