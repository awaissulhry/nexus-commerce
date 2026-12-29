import type { NoBackWhy } from '@nexus/factory-domain/inventory/stock-now/acts'
import { STOCK_GROUPS, STOCK_SHOWS, type StockGroup, type StockShow } from '@nexus/factory-domain/inventory/stock-now/rows'
import { ApiError, isApiError, issuePath } from '../../../../lib/api/errors'
import { formatDate } from '../../../../lib/i18n/format'
import { dayAt } from '../../../_shared/buying/model'
import { behindOf } from '../../../_shared/buying/cover'
import type { BuyWay } from '../../../purchasing/buying/order/use-buy-material'
import type { Phrase } from '../deliveries/model'
import { numberOf, typed, unread } from '../deliveries/model'
import { asDecimal, compareDecimals, subtractDecimals, sumDecimals } from '../deliveries/numbers'
import type { Act, CountBody, CountRow, CountScope, CountWindow, Cover, GiveBody, Hold, ItemRef, LyingPart, MoveBody, NowRow, OrderNeed, StockItem, StockPlace } from './api'
import type { Say } from './say'
import { NOBODY_ASKS, pickedPieces, whichBody, whichHeld, type Waits, type WhichPicks } from './which'

/** The rules of Stock › Now and Stock › History without a screen: what is shown, what a window sends, why it waits, what a refusal says. */

export { STOCK_SHOWS, type StockShow }

const ofShow = (row: NowRow, show: StockShow): boolean => {
  if (show === 'all') return true
  if (show === 'missing') return row.missing !== null
  if (show === 'hold') return row.hold !== null
  return row.group === show.toUpperCase()
}
export function groupsOf(rows: readonly NowRow[], show: StockShow): { readonly group: StockGroup; readonly rows: readonly NowRow[] }[] {
  return STOCK_GROUPS.map((group) => ({ group, rows: rows.filter((row) => row.group === group && ofShow(row, show)) })).filter((entry) => entry.rows.length > 0)
}
export const refOf = (row: NowRow): ItemRef => ({ siteId: row.siteId, itemId: row.item.id, colourId: row.colour?.id ?? null })
export const sameRef = (a: ItemRef | null, b: ItemRef | null): boolean => a !== null && b !== null && a.siteId === b.siteId && a.itemId === b.itemId && a.colourId === b.colourId
export const thingName = (thing: { readonly item: { readonly name: string }; readonly colour?: { readonly name: string } | null }): string => [thing.item.name, thing.colour?.name].filter(Boolean).join(', ')

// ---- what is missing, and what is done about it ----
/** Whether somebody still has to do something about a missing thing: who orders, while a part of it is to buy; who asks, only what the buyer does not have on the list. */
export const stillToAsk = (cover: Cover | null, way: BuyWay): boolean => cover !== null && way !== null && Number(cover.toBuy) > 0 && (way === 'ORDER' || cover.buyer === null)
/** The number a window about buying starts with; null: nothing is left to buy, or the buyer has it already, so the person says what they want on top. */
export const numberToBuy = (cover: Cover | null, way: BuyWay): string | null => (cover && stillToAsk(cover, way) ? cover.toBuy : null)
/** What a missing thing says of itself, in words: what is here and waits, what is on its way or written down, and who knows. */
export function coverWords(cover: Cover | null, say: Pick<Say, 't' | 'amount' | 'locale'>, uom: string): string[] {
  if (!cover) return []
  const { t, locale } = say
  const behind = behindOf(cover).map((entry) => t(`now.behind.${entry.say}`, { quantity: say.amount(entry.quantity, uom), day: entry.day ? formatDate(dayAt(entry.day), { locale }) : '', order: entry.orders }))
  const buyer = Number(cover.toBuy) > 0 && cover.buyer ? (cover.buyer.askedBy[0] ? t('now.askedBy', { name: cover.buyer.askedBy[0] }) : t('now.buyerHas')) : null
  return buyer ? [...behind, buyer] : behind
}

// ---- the address ----
export interface Sought {
  readonly itemId: string
  /** Null: the material has no colour. */
  readonly colourId: string | null
  readonly siteId: string | null
}
export interface NowAddress {
  readonly show: StockShow
  readonly find: string
  readonly open: ItemRef | null
  /** A material another page names, without its plant or to buy it: the list opens the row of it that misses most of all. */
  readonly seek?: Sought
}
/** The row a link to a material means: where it is missing, else its usable stock, else any of it. A link that names no colour means the one without, unless there are only coloured ones. */
export const soughtRow = (rows: readonly NowRow[], seek: Sought): NowRow | null => {
  const here = rows.filter((row) => row.item.id === seek.itemId && (seek.siteId === null || row.siteId === seek.siteId))
  const exact = here.filter((row) => (row.colour?.id ?? null) === seek.colourId)
  const same = exact.length > 0 || seek.colourId !== null ? exact : here
  return same.find((row) => row.missing !== null) ?? same.find((row) => row.hold === null && row.owner === null) ?? same[0] ?? null
}
export function nowAddressOf(params: Pick<URLSearchParams, 'get'> | null): NowAddress {
  const show = params?.get('show') as StockShow | null
  const itemId = params?.get('item') ?? null
  const siteId = params?.get('at') ?? null
  const colourId = params?.get('colour') ?? null
  const seeks = itemId !== null && (siteId === null || params?.get('buy') === '1')
  return { show: show && STOCK_SHOWS.includes(show) ? show : 'all', find: params?.get('find') ?? '', open: itemId && siteId && !seeks ? { itemId, siteId, colourId } : null, ...(itemId && seeks ? { seek: { itemId, colourId, siteId } } : {}) }
}
export function nowQueryOf(address: NowAddress): string {
  const params = new URLSearchParams()
  if (address.show !== 'all') params.set('show', address.show)
  if (address.find.trim()) params.set('find', address.find.trim())
  if (address.open) {
    params.set('item', address.open.itemId)
    if (address.open.colourId) params.set('colour', address.open.colourId)
    params.set('at', address.open.siteId)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- where it lies ----
/** The parts of a material that lie at one place and are usable, or on hold: what a move takes from. */
export interface Source {
  readonly key: string
  readonly placeId: string
  readonly code: string
  readonly name: string
  readonly onHold: boolean
  readonly quantity: string
  readonly lots: readonly { readonly id: string; readonly code: string; readonly quantity: string }[]
  readonly hides: readonly { readonly id: string; readonly code: string; readonly quantity: string }[]
  /** Its rolls move by their own tags. */
  readonly inRolls: boolean
}
/** What lies in the house; what is at a workshop or on a lorry is moved by its own page. */
export function sourcesOf(lying: readonly LyingPart[]): Source[] {
  const parts = new Map<string, LyingPart[]>()
  for (const part of lying.filter((entry) => !entry.place.away)) {
    const key = `${part.place.id}|${part.hold === null ? 'ok' : 'hold'}`
    parts.set(key, [...(parts.get(key) ?? []), part])
  }
  const total = (rows: readonly LyingPart[]): string => sumDecimals(rows.map((row) => asDecimal(row.quantity)))
  return [...parts]
    .map(([key, rows]) => {
      const lots = [...new Map(rows.flatMap((row) => (row.lot ? [[row.lot.id, row.lot] as const] : []))).values()]
      return {
        key,
        placeId: rows[0]!.place.id,
        code: rows[0]!.place.code,
        name: rows[0]!.place.name,
        onHold: rows[0]!.hold !== null,
        quantity: total(rows),
        lots: lots.map((lot) => ({ id: lot.id, code: lot.code, quantity: total(rows.filter((row) => row.lot?.id === lot.id)) })),
        hides: rows.flatMap((row) => (row.hide ? [{ ...row.hide, quantity: asDecimal(row.quantity) }] : [])),
        inRolls: rows.some((row) => row.inRolls),
      }
    })
    .sort((a, b) => Number(a.onHold) - Number(b.onHold) || compareDecimals(b.quantity, a.quantity) || a.code.localeCompare(b.code))
}
/** Where of it is outside the house, each place once. */
export const awayOf = (lying: readonly LyingPart[]): string[] => [...new Set(lying.filter((part) => part.place.away).map((part) => part.place.name))]
/** The reasons it is on hold, each once, for the panel's note. */
export const holdsOf = (lying: readonly LyingPart[]) => [...new Map(lying.flatMap((part) => (part.hold ? [[`${part.hold.why}|${part.hold.note ?? ''}`, { ...part.hold, place: part.place.code, lot: part.lot }] as const] : []))).values()]

/** Where what stops a lot is answered, for this person; null: they may open nothing of it. */
export interface HoldDoor {
  readonly key: 'result' | 'release' | 'open' | 'openAll'
  readonly href: string
}
/** The list of lots that waits for the same thing. */
const HOLD_LISTS: Readonly<Record<Hold['why'], string>> = { TEST_FAILED: 'failed', TEST_WAITS: 'waiting', REJECTED: 'rejected', HOLD: 'all', NOT_GOOD: 'blocked', CHECK: 'quarantine' }
/** `lots`: how many of them lie there; none: a thing kept without lots has no page of its own. */
export function holdDoorOf(why: Hold['why'], lot: { readonly id: string } | null, lots: number, prefix: string, permissions: readonly string[]): HoldDoor | null {
  if (!permissions.includes('quality.lots.view') || lots === 0) return null
  const tests = `${prefix}/compliance/tests`
  // Several lots: the list of what waits, one line each.
  if (!lot) return { key: 'openAll', href: `${tests}?view=${HOLD_LISTS[why]}` }
  const page = `${tests}/${encodeURIComponent(lot.id)}`
  if (why === 'TEST_WAITS' && permissions.includes('quality.lots.test')) return { key: 'result', href: `${page}?act=result` }
  if (why === 'CHECK' && permissions.includes('quality.lots.release')) return { key: 'release', href: `${page}?act=release` }
  return { key: 'open', href: page }
}

const zero = (value: string | null): boolean => value === null || compareDecimals(value, '0') <= 0
const smaller = (a: string, b: string): string => (compareDecimals(a, b) <= 0 ? a : b)

// ---- "Give to an order…" ----
export interface GiveDraft {
  readonly needKey: string
  readonly amount: string
  readonly hideIds: readonly string[]
  readonly overReason: string
  /** Asked after the server said the hides are of another shade. */
  readonly shadeAsked: boolean
  readonly shadeReason: string
}
export const needKey = (need: OrderNeed): string => need.orderId ?? need.workOrderId ?? ''
/** Usable leather, hide by hide: a customer's own is given like the rest (the server refuses it to another customer). */
export const giveHides = (item: StockItem): LyingPart[] => item.lying.filter((part) => part.hide !== null && part.hold === null && !part.place.blocked && !part.place.away)
export const usableOf = (item: StockItem): string => sumDecimals(item.lying.filter((part) => part.hold === null && !part.place.blocked && !part.place.away).map((part) => asDecimal(part.quantity)))
/** What the window can give: tagged rolls are the cutting table's, roll by roll. */
export const looseOf = (item: StockItem): string => {
  const loose = item.item.tracking === 'HIDE' ? usableOf(item) : subtractDecimals(usableOf(item), asDecimal(item.numbers.inRolls))
  return zero(loose) ? '0' : loose
}
const amountFor = (item: StockItem, need: OrderNeed | undefined, comma: boolean): string => {
  if (!need || item.item.tracking === 'HIDE') return ''
  const amount = smaller(asDecimal(need.needs), looseOf(item))
  return zero(amount) ? '' : typed(amount, comma)
}
export function giveDraft(item: StockItem, comma: boolean, orderId?: string): GiveDraft {
  const need = item.needs.find((entry) => entry.orderId === orderId) ?? item.needs[0]
  return { needKey: need ? needKey(need) : '', amount: amountFor(item, need, comma), hideIds: [], overReason: '', shadeAsked: false, shadeReason: '' }
}
export const withOrder = (item: StockItem, draft: GiveDraft, key: string, comma: boolean): GiveDraft => ({ ...draft, needKey: key, amount: amountFor(item, item.needs.find((entry) => needKey(entry) === key), comma), overReason: '' })
/** How much the press gives; null: no number yet. */
export function giveAmount(item: StockItem, draft: GiveDraft): string | null {
  if (item.item.tracking !== 'HIDE') return numberOf(draft.amount)
  const chosen = giveHides(item).filter((part) => draft.hideIds.includes(part.hide!.id))
  return chosen.length === 0 ? null : sumDecimals(chosen.map((part) => asDecimal(part.quantity)))
}
/** More than the order's list of materials says: a quantity above it, or a whole hide taken when nothing is needed any more. */
export function isOver(item: StockItem, draft: GiveDraft): boolean {
  const need = item.needs.find((entry) => needKey(entry) === draft.needKey)
  const amount = giveAmount(item, draft)
  if (!need || amount === null) return false
  if (item.item.tracking !== 'HIDE') return compareDecimals(amount, asDecimal(need.needs)) > 0
  let left = asDecimal(need.needs)
  for (const id of draft.hideIds) {
    if (zero(left)) return true
    left = subtractDecimals(left, asDecimal(giveHides(item).find((part) => part.hide!.id === id)?.quantity ?? '0'))
  }
  return false
}
export function giveHeld(item: StockItem, draft: GiveDraft): Phrase | null {
  const need = item.needs.find((entry) => needKey(entry) === draft.needKey)
  if (!need) return { key: 'give.held.order' }
  const amount = giveAmount(item, draft)
  if (amount === null || zero(amount)) return item.item.tracking === 'HIDE' ? { key: 'give.held.hides' } : unread(draft.amount, { key: 'give.held.amount' })
  if (compareDecimals(amount, looseOf(item)) > 0) return { key: zero(item.numbers.inRolls) ? 'give.held.there' : 'give.held.rolls' }
  if (isOver(item, draft) && !item.may.over) return { key: 'give.held.over', params: { order: need.number } }
  if (isOver(item, draft) && draft.overReason.trim().length < 3) return { key: 'give.held.why' }
  if (draft.shadeAsked && draft.shadeReason.trim().length < 3) return { key: 'give.held.shade' }
  return null
}
export function giveBody(item: StockItem, draft: GiveDraft): GiveBody {
  const need = item.needs.find((entry) => needKey(entry) === draft.needKey)!
  return {
    siteId: item.site.id,
    itemId: item.item.id,
    itemColourId: item.colour?.id ?? null,
    ...(need.orderId ? { orderId: need.orderId } : { workOrderId: need.workOrderId! }),
    ...(item.item.tracking === 'HIDE' ? { hideIds: draft.hideIds } : { quantity: giveAmount(item, draft)! }),
    ...(isOver(item, draft) ? { overReason: draft.overReason.trim() } : {}),
    ...(draft.shadeAsked ? { shadeReason: draft.shadeReason.trim() } : {}),
  }
}

// ---- "Move…" ----
export interface MoveDraft {
  readonly source: string
  /** Null: every lot that lies there. */
  readonly lotId: string | null
  readonly to: StockPlace | null
  /** What is typed or scanned until a place is found. */
  readonly toText: string
  readonly amount: string
  readonly hideIds: readonly string[]
  /** Which of the garments that wait there (./which). */
  readonly which: WhichPicks
}
/** What of a source the move is about: all of it, or one lot of it. */
export function movable(source: Source, lotId: string | null): string {
  return lotId === null ? source.quantity : (source.lots.find((lot) => lot.id === lotId)?.quantity ?? '0')
}
/** "What is on hold", as the place that a move starts from: who looks at the list of it came for that, also when more of it lies on a shelf. */
export const FROM_HOLD = 'hold'
/** `wanted`: a source by its key, a place, or FROM_HOLD; else where most of the usable stock lies. */
export function moveDraft(sources: readonly Source[], comma: boolean, wanted?: string): MoveDraft {
  const source = sources.find((entry) => entry.key === wanted) ?? sources.find((entry) => entry.placeId === wanted || (wanted === FROM_HOLD && entry.onHold)) ?? sources[0]
  return { source: source?.key ?? '', lotId: null, to: null, toText: '', amount: source ? typed(source.quantity, comma) : '', hideIds: source?.hides.map((hide) => hide.id) ?? [], which: {} }
}
/** The places it can go to: never where it lies, never a blocked one; what is on hold with a lot of its own stays on hold. */
export function placesFor(places: readonly StockPlace[], source: Source | undefined, isFinished: boolean): StockPlace[] {
  if (!source) return []
  return places.filter((place) => place.id !== source.placeId && !place.blocked && (!source.onHold || source.lots.length === 0 || place.forHold) && (isFinished || !place.forFinished))
}
const plain = (text: string): string => text.trim().toLowerCase()
/** The place a typed or scanned text names: its code, its label, or the only one that fits. */
export function placeOf(places: readonly StockPlace[], text: string): StockPlace | null {
  const wanted = plain(text)
  if (wanted === '') return null
  const exact = places.find((place) => plain(place.code) === wanted || plain(place.label ?? '') === wanted)
  if (exact) return exact
  const found = findPlaces(places, text)
  return found.length === 1 ? found[0]! : null
}
export const findPlaces = (places: readonly StockPlace[], text: string): StockPlace[] => {
  const wanted = plain(text)
  return places.filter((place) => [place.code, place.name, place.label ?? ''].some((entry) => plain(entry).includes(wanted)))
}
/** Garments may wait there one by one: the window reads which. Not in rolls, lots or hides, not among the good ones. */
export function mayAskWhich(item: Pick<StockItem, 'item'>, source: Source | undefined, places: readonly StockPlace[]): source is Source {
  return source !== undefined && item.item.kind === 'FINISHED' && source.lots.length === 0 && source.hides.length === 0 && !places.some((place) => place.id === source.placeId && place.forFinished)
}
export function moveHeld(source: Source | undefined, draft: MoveDraft, waits: Waits = NOBODY_ASKS): Phrase | null {
  if (!source) return { key: 'move.held.nothing' }
  if (source.inRolls) return { key: 'move.held.rolls' }
  if (!draft.to) return { key: 'move.held.to' }
  if (source.hides.length > 0) return draft.hideIds.length === 0 ? { key: 'move.held.hides' } : null
  if (waits.asks) return whichHeld(waits, draft.which)
  const amount = numberOf(draft.amount)
  if (amount === null || zero(amount)) return unread(draft.amount, { key: 'move.held.amount' })
  return compareDecimals(amount, movable(source, draft.lotId)) > 0 ? { key: 'move.held.there' } : null
}
export function moveBody(item: StockItem, source: Source, draft: MoveDraft, waits: Waits = NOBODY_ASKS): MoveBody {
  const all = source.hides.length > 0 ? draft.hideIds.length === source.hides.length : compareDecimals(numberOf(draft.amount) ?? '0', movable(source, draft.lotId)) === 0
  return {
    siteId: item.site.id,
    itemId: item.item.id,
    itemColourId: item.colour?.id ?? null,
    fromLocationId: source.placeId,
    toLocationId: draft.to!.id,
    ...(source.onHold ? { onHold: true } : {}),
    ...(draft.lotId ? { lotId: draft.lotId } : {}),
    // Garments: always how many the person saw. One that came to lie there since is not moved with them.
    ...(waits.asks ? { quantity: String(pickedPieces(draft.which, waits)), ...(whichBody(draft.which) ? { which: whichBody(draft.which)! } : {}) } : all && item.item.kind !== 'FINISHED' ? {} : source.hides.length > 0 ? { hideIds: draft.hideIds } : { quantity: numberOf(draft.amount)! }),
  }
}

// ---- "Count…" ----
/** Something found where the app said nothing was. */
export interface FoundLine {
  readonly key: string
  readonly placeId: string
  readonly place: string
  readonly itemId: string
  readonly colourId: string | null
  readonly name: string
  readonly uom: string
  readonly counted: string
}
export interface CountDraft {
  /** Only what a person changed, by the line's key; the rest is as the app says. */
  readonly typed: Readonly<Record<string, string>>
  readonly found: readonly FoundLine[]
}
export const EMPTY_COUNT: CountDraft = { typed: {}, found: [] }
export const countKey = (line: CountRow): string => [line.locationId, line.item.id, line.colour?.id ?? '', line.lot?.id ?? '', line.hide?.id ?? ''].join('|')
export type Difference = { readonly state: 'SAME' } | { readonly state: 'LESS' | 'MORE'; readonly by: string } | { readonly state: 'NO_NUMBER' }
export function differenceOf(says: string, counted: string): Difference {
  const value = numberOf(counted)
  if (value === null) return { state: 'NO_NUMBER' }
  const there = asDecimal(says)
  const order = compareDecimals(value, there)
  return order === 0 ? { state: 'SAME' } : order < 0 ? { state: 'LESS', by: subtractDecimals(there, value) } : { state: 'MORE', by: subtractDecimals(value, there) }
}
export const countedOf = (line: CountRow, draft: CountDraft, comma: boolean): string => draft.typed[countKey(line)] ?? typed(line.says, comma)
export function countHeld(facts: CountWindow, draft: CountDraft, comma: boolean): Phrase | null {
  if (facts.countedBy.length > 0) return { key: 'count.held.counts', params: { count: facts.countedBy.length, number: facts.countedBy.join(', ') } }
  if (facts.tooMany) return { key: 'count.held.many' }
  const line = facts.lines.find((entry) => differenceOf(entry.says, countedOf(entry, draft, comma)).state === 'NO_NUMBER')
  if (line) return unread(countedOf(line, draft, comma), { key: 'count.held.number', params: { thing: line.item.name } }, line.item.name)
  const found = draft.found.find((entry) => numberOf(entry.counted) === null)
  if (found) return unread(found.counted, { key: 'count.held.number', params: { thing: found.name } }, found.name)
  return facts.lines.length + draft.found.length === 0 ? { key: 'count.held.nothing' } : null
}
export function differencesOf(facts: CountWindow, draft: CountDraft, comma: boolean): number {
  return facts.lines.filter((line) => differenceOf(line.says, countedOf(line, draft, comma)).state !== 'SAME').length + draft.found.filter((line) => !zero(numberOf(line.counted))).length
}
export function countBody(scope: CountScope, facts: CountWindow, draft: CountDraft, comma: boolean): CountBody {
  return {
    siteId: scope.siteId,
    ...('placeId' in scope ? { locationId: scope.placeId } : { itemId: scope.itemId, ...(scope.colourId ? { itemColourId: scope.colourId } : { noColour: true as const }) }),
    lines: [
      ...facts.lines.map((line) => ({ locationId: line.locationId, itemId: line.item.id, itemColourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, hideId: line.hide?.id ?? null, says: line.says, counted: numberOf(countedOf(line, draft, comma))! })),
      ...draft.found.filter((line) => !zero(numberOf(line.counted))).map((line) => ({ locationId: line.placeId, itemId: line.itemId, itemColourId: line.colourId, lotId: null, hideId: null, says: '0', counted: numberOf(line.counted)! })),
    ],
  }
}

// ---- what happened ----
/** One act as a sentence: what, and to or from where. */
export function actSaid(act: Act): Phrase {
  const orders = act.orders.map((order) => order.number).join(', ')
  const work = act.workOrders.join(', ')
  const from = act.from.join(', ')
  const to = act.to.join(', ')
  switch (act.kind) {
    case 'GIVEN':
    case 'BROUGHT_BACK':
      return orders ? { key: `act.${act.kind}.order`, params: { orders, count: act.orders.length } } : work ? { key: `act.${act.kind}.work`, params: { work } } : { key: `act.${act.kind}.plain` }
    case 'MOVED':
      return { key: 'act.MOVED', params: { from, to } }
    case 'COUNTED':
      return act.count?.place ? { key: 'act.COUNTED.place', params: { place: act.count.place } } : { key: 'act.COUNTED.plain' }
    case 'CAME':
    case 'TO_SUPPLIER':
      return act.receipt ? { key: `act.${act.kind}.name`, params: { name: act.receipt.supplier } } : { key: `act.${act.kind}.plain` }
    default:
      return { key: `act.${act.kind}` }
  }
}
/** Its way back as a button: at once for what was done today, after a question for a whole count and for older things. */
export type BackButton = 'UNDO' | 'ASK' | 'DELIVERY' | null
export function backButton(act: Act, today: string, dayOf: (at: string) => string): BackButton {
  if (act.back.way === 'DELIVERY') return 'DELIVERY'
  if (act.back.way === 'NONE') return null
  return act.kind !== 'COUNTED' && dayOf(act.at) === today ? 'UNDO' : 'ASK'
}
/** Why there is no button, where a word helps. */
export const noBackWord = (why: NoBackWhy): string | null => (why === 'CUT' ? 'undo.cut' : why === 'PART_BACK' ? 'undo.partBack' : why === 'TAKEN_BACK' ? 'undo.taken' : why === 'SIGNED' ? 'undo.signed' : why === 'QUALITY' ? 'undo.quality' : why === 'WAITS' ? 'undo.waits' : null)

// ---- refusals ----
const pathsOf = (error: ApiError): string[] => error.issues.map(issuePath)
/** The codes and the figures of a refusal (`refusal/<CODE>`, `facts/<name>`); null: another kind of error. */
export function refusalOf(error: unknown): { readonly codes: readonly string[]; readonly facts: Readonly<Record<string, string>> } | null {
  if (!isApiError(error)) return null
  const codes = pathsOf(error).flatMap((path) => (path.startsWith('refusal/') ? [path.slice(8)] : path.startsWith('warehouse/') ? [path.slice(10)] : []))
  const facts = Object.fromEntries(error.issues.flatMap((issue) => (issuePath(issue).startsWith('facts/') ? [[issuePath(issue).slice(6), issue.message ?? '']] : [])))
  return codes.length > 0 ? { codes, facts } : null
}
const GIVE_KNOWN = ['NOT_ENOUGH', 'MORE_THAN_NEEDED', 'ON_HOLD', 'NOT_HERE', 'NO_WORK', 'SHADE_LOT', 'OUT_OF_SHADE', 'RESERVED_FOR_OTHER', 'LOCATION_BLOCKED', 'NOT_OPEN'] as const
const MOVE_KNOWN = ['NOTHING_THERE', 'NOT_ENOUGH', 'SAME_PLACE', 'HOLD_ONLY', 'IN_ROLLS', 'HOLD_PLACE', 'GOOD_GARMENTS', 'WHICH_ONE', 'LOCATION_BLOCKED'] as const
const COUNT_KNOWN = ['CHANGED', 'TOO_MANY', 'NOTHING', 'BEING_COUNTED', 'LOCATION_BLOCKED'] as const
const BACK_KNOWN = ['IS_BACK', 'TAKEN_BACK', 'ITS_PAGE', 'CUT', 'PART_BACK', 'SIGNED', 'WAITS', 'QUALITY', 'MAY_NOT', 'BEING_COUNTED', 'CHANGED', 'LOCATION_BLOCKED'] as const
export type ActWindow = 'give' | 'move' | 'count' | 'back'
const KNOWN: Readonly<Record<ActWindow, readonly string[]>> = { give: GIVE_KNOWN, move: MOVE_KNOWN, count: COUNT_KNOWN, back: BACK_KNOWN }
/** What a window says when the server answers no: in our words from its code, never the server's sentence. */
export function problemOf(window: ActWindow, error: unknown, say: (quantity: string) => string): Phrase {
  if (!isApiError(error)) return { key: 'problem.lost' }
  if (error.kind === 'unavailable') return { key: 'problem.lost' }
  const refusal = refusalOf(error)
  const code = refusal?.codes.find((entry) => KNOWN[window].includes(entry))
  if (code === 'NOT_ENOUGH' && window === 'give' && !zero(refusal!.facts['inRolls'] ?? '0')) return { key: 'give.problem.NOT_ENOUGH_ROLLS', params: { free: say(refusal!.facts['free'] ?? '0'), rolls: say(refusal!.facts['inRolls']!) } }
  if (code === 'NOT_ENOUGH' && window === 'give') return zero(refusal!.facts['onHold'] ?? '0') ? { key: 'give.problem.NOT_ENOUGH', params: { free: say(refusal!.facts['free'] ?? '0') } } : { key: 'give.problem.NOT_ENOUGH_HOLD', params: { free: say(refusal!.facts['free'] ?? '0'), hold: say(refusal!.facts['onHold']!) } }
  if (code === 'MORE_THAN_NEEDED') return { key: 'give.problem.MORE_THAN_NEEDED', params: { needs: say(refusal!.facts['needs'] ?? '0') } }
  if (code === 'LOCATION_BLOCKED') return { key: 'problem.blocked' }
  if (code) return { key: `${window === 'back' ? 'undo' : window}.problem.${code}` }
  if (error.kind === 'forbidden') return { key: 'problem.forbidden' }
  // The ledger's own no: less lies there than the act needs, because somebody used it since.
  if (error.status === 409) return { key: window === 'back' ? 'undo.problem.used' : 'problem.changed' }
  return { key: 'problem.other' }
}
/** The hides are of another shade than the order has: the window asks a word why instead of only saying no. */
export const isShade = (error: unknown): boolean => refusalOf(error)?.codes.some((code) => code === 'SHADE_LOT' || code === 'OUT_OF_SHADE') ?? false
