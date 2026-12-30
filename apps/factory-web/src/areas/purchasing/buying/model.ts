import { OVERRIDE_REASON, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
import { orderChatText, type OrderHow } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { purchaseOrderOpening } from '@nexus/factory-domain/purchasing/document'
import { lineAmount } from '@nexus/factory-domain/purchasing/orders'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { parsePrice } from '../../../lib/typed-price'
import { decimalValue, phrase, type Phrase } from '../../_shared/buying/model'
import { companyNeeds, type CompanyNeed } from '../../warehouse/pack-window/company-needs'
import type { BuyRequest } from '../requests/api'
import type { CameRow, OrderedRow, OrderNowBody, OrderWindowFacts, RequestRef, Uom } from './api'
import { pageTimeZone } from '../../../lib/i18n/clock'
import { wholeAround } from '@nexus/factory-domain/purchasing/order-now/whole'
import { quantityInField, readQuantity, twoWaysPhrase } from '../../../lib/typed-quantity'

/**
 * Buying's rules, without a page: the tabs, what a row says (why it is to buy, what is left, by when), the groups one press orders, the
 * window's lines from the facts to the body it sends, and what the supplier reads.
 */
// ---- the tabs: four pages under one row, each at the address it always had ----
export const BUYING_TABS = [
  { id: 'toBuy', path: '/purchasing/requests', needs: ['purchasing.view', 'purchasing.requests.ask'] },
  { id: 'ordered', path: '/purchasing/orders', needs: ['purchasing.view'] },
  { id: 'bad', path: '/purchasing/claims', needs: ['purchasing.view'] },
  { id: 'suppliers', path: '/purchasing/suppliers', needs: ['parties.view'] },
] as const
export type BuyingTab = (typeof BUYING_TABS)[number]['id']
/** The tabs this person may open. */
export const tabsFor = (permissions: ReadonlySet<string>) => BUYING_TABS.filter((tab) => tab.needs.some((right) => permissions.has(right)))

export interface BuyingRights {
  readonly view: boolean
  /** Makes and sends orders. */
  readonly order: boolean
  readonly manage: boolean
  readonly ask: boolean
  readonly cost: boolean
  readonly plan: boolean
  readonly setAside: boolean
  readonly count: boolean
  readonly always: boolean
  readonly materials: boolean
  readonly receive: boolean
  readonly promise: boolean
  readonly tasks: boolean
  readonly sites: boolean
}
export function buyingRights(permissions: Iterable<string>): BuyingRights {
  const held = new Set(permissions)
  return {
    view: held.has('purchasing.view'),
    order: held.has('purchasing.manage') && held.has('purchasing.send'),
    manage: held.has('purchasing.manage'),
    ask: held.has('purchasing.requests.ask'),
    cost: held.has('money.cost'),
    plan: held.has('planning.view'),
    setAside: held.has('planning.decide'),
    count: held.has('planning.run'),
    always: held.has('planning.items.manage'),
    materials: held.has('product.materials.manage'),
    receive: held.has('inventory.receive'),
    promise: held.has('planning.promise.manage'),
    tasks: held.has('tasks.manage'),
    sites: held.has('inventory.locations.view'),
  }
}

// ---- a row of "To buy" ----
/** What is left of it, in its base unit; null: not known, or not this reader's to read. */
export const leftOf = (row: BuyRequest): string | null => row.plan?.usableStock ?? row.reorder?.usable ?? row.asked?.here?.usable ?? null
/** What is here and only waits for its check, beside the parts a plan's line says itself (`cover`); null: nothing. */
export const waitsOf = (row: BuyRequest): string | null => {
  const waits = row.reorder?.waiting ?? row.asked?.here?.waiting ?? '0'
  return Number(waits) > 0 ? waits : null
}
/** The number wanted always; null: none. */
export const wantedAlwaysOf = (row: BuyRequest): string | null => row.reorder?.level ?? null

const NAMED_ORDERS = 2
/** Our orders it is missing for, as the row names them: two, then how many more. */
export function ordersSaid(numbers: readonly string[]): { readonly named: readonly string[]; readonly more: number } {
  return { named: numbers.slice(0, NAMED_ORDERS), more: Math.max(0, numbers.length - NAMED_ORDERS) }
}

/** By when it must be ordered: now, by a day, or no hurry (a thing for the shelf). */
export type Hurry = 'today' | 'soon' | 'none'
export function hurryOf(row: Pick<BuyRequest, 'kind' | 'orderBy'>, today: string): Hurry {
  if (row.kind === 'REORDER') return 'none'
  return row.orderBy.passed || row.orderBy.date <= today ? 'today' : 'soon'
}

/** Whether one press can order it: it has a supplier and nothing holds it. */
export const canOrder = (row: BuyRequest): boolean => row.status === 'OPEN' && row.supplier !== null && row.hold === null
/** Has no supplier yet: ticked, it gets the one a person picks for all the ticked ones. */
export const canPick = (row: BuyRequest): boolean => row.status === 'OPEN' && row.supplier === null

export interface BuyGroup {
  readonly key: string
  readonly supplier: BuyRequest['supplier']
  readonly siteId: string
  readonly companyId: string
  readonly siteName: string
  readonly rows: readonly BuyRequest[]
  /** Days the supplier usually takes; null: not known. */
  readonly days: number | null
}

/** The rows one press orders together: one supplier and site; the ones in a hurry first, those without a supplier last. */
export function groupsOf(rows: readonly BuyRequest[], today: string): BuyGroup[] {
  const groups = new Map<string, BuyRequest[]>()
  for (const row of rows) {
    const key = `${row.supplier?.id ?? '-'}|${row.siteId}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const urgent = (group: BuyGroup): number => (group.supplier === null ? 3 : group.rows.some((row) => hurryOf(row, today) === 'today') ? 0 : group.rows.some((row) => hurryOf(row, today) === 'soon') ? 1 : 2)
  return [...groups.entries()]
    .map(([key, entries]): BuyGroup => {
      const first = entries[0]!
      const days = entries.flatMap((row) => (row.orderBy.leadTimeDays === null ? [] : [row.orderBy.leadTimeDays]))
      return { key, supplier: first.supplier, siteId: first.siteId, companyId: first.companyId, siteName: first.site.name, rows: entries, days: days.length > 0 ? Math.max(...days) : null }
    })
    .sort((a, b) => urgent(a) - urgent(b) || (a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? ''))
}

/**
 * The things ticked when the page opens: everything one press can order or give a supplier, each thing once. What somebody asked for waits for a tick of its own
 * while the app has the same on the list, or when something that brings it was ordered since; so does a thing the supplier was asked to send new.
 */
export const usualTicks = (rows: readonly BuyRequest[]): string[] => rows.filter((row) => (canOrder(row) || canPick(row)) && alsoCounted(row, rows) === null && !row.asked?.orderedSince && row.replacement === null).map((row) => row.id)

/**
 * The lines of the list a window opens with for one material: what the app counted; else the one somebody asked for first. Never both: the thing
 * would come twice. `short`: the person came from what the orders miss, so the shelf's line ("you want 20 always") stays on the list, and a line
 * somebody asked for gets that number.
 */
export function linesOf(rows: readonly BuyRequest[], short: boolean, comma: boolean): { readonly rows: readonly BuyRequest[]; readonly typed: Readonly<Record<string, string>> } {
  const counted = rows.filter((row) => row.kind === 'PLAN' || (!short && row.kind === 'REORDER'))
  if (counted.length > 0) return { rows: counted, typed: {} }
  const first = rows.find((row) => row.kind === 'ASKED')
  if (!first) return { rows: [], typed: {} }
  const left = short ? first.asked?.forOrders : null
  return { rows: [first], typed: left ? { [lineKey({ kind: first.kind, id: first.refId }, first.item.id, first.colour?.id ?? null)]: asTyped(left, comma) } : {} }
}

/** The words of a row, a supplier or an order the search looks in. */
export const matches = (row: BuyRequest, q: string): boolean => {
  const asked = q.trim().toLowerCase()
  if (asked === '') return true
  return [row.item.name, row.item.code, row.colour?.name, row.supplier?.name, row.asked?.requestedBy.name, row.asked?.reason, ...(row.plan?.orders.map((order) => order.number) ?? [])].some((text) => (text ?? '').toLowerCase().includes(asked))
}

/** When the app counted what is missing: of several plants the one it looked at longest ago, so that no plant hides behind another; null: never. */
export const countedAt = (counted: readonly { readonly siteId: string; readonly at: string }[], sites: readonly { readonly id: string }[]): string | null => counted.filter((entry) => sites.some((site) => site.id === entry.siteId)).map((entry) => entry.at).sort()[0] ?? null

/** The day of a moment, as the plants' clock says it. */
export const dayOfCount = (at: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: pageTimeZone() }).format(new Date(at))
/** Counted before yesterday: what is missing since then is not on the list, and a person must see that before they trust it. */
export const countIsOld = (at: string | null, today: string): boolean => at !== null && dayOfCount(at) < addDays(today as BusinessDate, -1)

/** What the app has on the list of the same thing for the same plant, for a line somebody asked for: both ordered, it comes twice. */
export function alsoCounted(row: BuyRequest, rows: readonly BuyRequest[]): BuyRequest | null {
  if (row.kind !== 'ASKED') return null
  return rows.find((other) => other.kind !== 'ASKED' && other.siteId === row.siteId && other.item.id === row.item.id && (other.colour?.id ?? null) === (row.colour?.id ?? null)) ?? null
}

// ---- numbers typed by a person ----
/** A quantity as typed ("12,5") in the way the server takes it; null: not a number above 0. */
export function typedQuantity(text: string): string | null {
  const read = readQuantity(text)
  return read !== null && Number(read) > 0 ? read : null
}
/** A stored decimal as a person types it: no zeros behind, the language's mark. */
export const asTyped = (text: string | null | undefined, comma: boolean): string => (decimalValue(text) === null ? '' : quantityInField(text, comma ? 'it' : 'en'))
/** A price as typed, at least two decimals ("1,20"). */
export const priceAsTyped = (text: string | null | undefined, comma: boolean): string => {
  const plain = asTyped(text, false)
  if (plain === '') return ''
  const [whole, fraction = ''] = plain.split('.')
  return `${whole}${comma ? ',' : '.'}${fraction.padEnd(2, '0')}`
}

/** A name that ends with a dot ("S.p.A.") at the end of a sentence: one dot is enough. */
export const oneDot = (sentence: string): string => sentence.replace(/\.\.(?=\s|$)/g, '.')

// ---- the window ----
export interface WindowLine {
  readonly key: string
  readonly request: (RequestRef & { readonly version: number }) | null
  readonly item: OrderWindowFacts['lines'][number]['item']
  readonly colour: OrderWindowFacts['lines'][number]['colour']
  readonly supplierCode: string | null
  readonly uom: Uom
  readonly uoms: readonly Uom[]
  readonly quantity: string
  /** As typed; '' without one: the order says "as agreed". */
  readonly price: string
  readonly priceFrom: 'AGREED' | 'LAST' | 'USUAL' | null
  readonly orders: readonly string[]
  readonly always: string | null
  readonly askedBy: string | null
  /** A supplier was asked to send new ones for bad goods; its name null: not this reader's to read. */
  readonly replacement: { readonly supplier: string | null } | null
}

export const lineKey = (request: RequestRef | null, itemId: string, colourId: string | null): string => (request ? `${request.kind}:${request.id}` : `hand:${itemId}:${colourId ?? '-'}`)

/** The window's lines from the facts, with the numbers a person typed on the page. */
export function linesFrom(facts: OrderWindowFacts, typed: Readonly<Record<string, string>>, comma: boolean): WindowLine[] {
  return facts.lines.map((line) => {
    const key = lineKey(line.request, line.item.id, line.colour?.id ?? null)
    return {
      key,
      request: line.request,
      item: line.item,
      colour: line.colour,
      supplierCode: line.supplierCode,
      uom: line.uom,
      uoms: line.uoms,
      quantity: typed[key] ?? asTyped(line.quantity, comma),
      price: priceAsTyped(line.unitPrice, comma),
      priceFrom: line.priceFrom,
      orders: line.orders,
      always: line.always,
      askedBy: line.askedBy,
      replacement: line.replacement,
    }
  })
}

/** The first day something still on the order is needed: a thing taken off no longer asks for its day. */
export const neededOnOf = (facts: Pick<OrderWindowFacts, 'lines'>, lines: readonly Pick<WindowLine, 'request'>[]): string | null =>
  facts.lines
    .filter((line) => lines.some((kept) => kept.request?.kind === line.request.kind && kept.request.id === line.request.id))
    .map((line) => line.needDate)
    .sort()[0] ?? null

/** What a line comes to, in minor units; null: a number is missing. */
export function lineSum(line: Pick<WindowLine, 'quantity' | 'price'>, currency: string): number | null {
  const quantity = typedQuantity(line.quantity)
  const price = parsePrice(line.price)
  if (quantity === null || price === null) return null
  try {
    return lineAmount(quantity, price, currency)
  } catch {
    return null
  }
}
export const orderSum = (lines: readonly WindowLine[], currency: string): number => lines.reduce((sum, line) => sum + (lineSum(line, currency) ?? 0), 0)

/** Where the prices come from, for the line under the title: one word when they all come from the same place. */
export function pricesFrom(lines: readonly Pick<WindowLine, 'priceFrom'>[]): 'AGREED' | 'LAST' | 'USUAL' | 'MIXED' | 'NONE' {
  const kinds = new Set(lines.flatMap((line) => (line.priceFrom ? [line.priceFrom] : [])))
  return kinds.size === 0 ? 'NONE' : kinds.size === 1 ? [...kinds][0]! : 'MIXED'
}

/** What stands under a number that cannot go, in a few words; an empty one is asked for by the press. */
export function wrongQuantity(line: { readonly quantity: string; readonly uom: string }): Phrase | null {
  if (line.quantity.trim() === '') return null
  const read = typedQuantity(line.quantity)
  if (read === null) return twoWaysPhrase(line.quantity) ? null : phrase('window.wrong.quantity')
  const whole = wholeAround(read, line.uom)
  return whole === null ? null : whole.less === '0' ? phrase('window.wrong.wholeOne') : phrase('window.wrong.whole', { less: whole.less, more: whole.more })
}
/** A number typed that cannot go, also one that could be two; an empty one is not wrong yet. */
export const badQuantity = (line: { readonly quantity: string; readonly uom: string }): boolean => line.quantity.trim() !== '' && (typedQuantity(line.quantity) === null || wrongQuantity(line) !== null)
/** A price typed that is no price; an empty one is "as agreed". */
export const badPrice = (line: Pick<WindowLine, 'price'>): boolean => line.price.trim() !== '' && parsePrice(line.price) === null
/** Things that go without a price: the paper says "price as agreed". */
export const withoutPrice = (lines: readonly WindowLine[], seesCost: boolean): readonly WindowLine[] => lines.filter((line) => (seesCost ? line.price.trim() === '' : line.priceFrom === null))

/** The stop a thing without a price passes with these words. */
export const NO_PRICE_STOP = 'LINE_NOT_PRICED'

/**
 * Two answers to "do it anyway" as one: the order asks in two steps (what is wrong with the things, then with the sending), and a yes given in the
 * first stands in the second. A stop passed with a tick stays a tick beside one that has words.
 */
export function joined(first: OverrideInput | undefined, second: OverrideInput | undefined): OverrideInput | undefined {
  if (!first || !second) return second ?? first
  const ticks = (answer: OverrideInput): readonly string[] => answer.ticked ?? (answer.reason.trim() === '' ? answer.codes : [])
  const ticked = [...new Set([...ticks(first), ...ticks(second)])]
  // Both were asked for words: both are kept, one after the other, as long as the history takes.
  const reason = [...new Set([first.reason.trim(), second.reason.trim()])].filter(Boolean).join(' · ').slice(0, OVERRIDE_REASON.max)
  return { reason, codes: [...new Set([...first.codes, ...second.codes])], ...(reason !== '' && ticked.length > 0 ? { ticked } : {}) }
}

export interface OrderDraft {
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string
  readonly contactId: string | null
  readonly lines: readonly WindowLine[]
  readonly needDate: string
  readonly note: string
  readonly how: OrderHow
}

/** Why the order cannot go yet; null: it can. */
export function orderHeld(draft: OrderDraft, today: string, seesCost: boolean): Phrase | null {
  if (draft.lines.length === 0) return phrase('window.held.empty')
  const wrong = draft.lines.find((line) => typedQuantity(line.quantity) === null)
  if (wrong) return twoWaysPhrase(wrong.quantity) ?? phrase('window.held.quantity', { thing: wrong.item.name })
  const part = draft.lines.find((line) => wrongQuantity(line) !== null)
  if (part) return phrase('window.held.whole', { thing: part.item.name })
  const priced = seesCost ? draft.lines.find(badPrice) : undefined
  if (priced) return phrase('window.held.price', { thing: priced.item.name })
  if (!draft.needDate) return phrase('window.held.day')
  if (draft.needDate < today) return phrase('window.held.past')
  return null
}

/** What the press sends. `noPriceWords`: the reason a thing goes without a price, in the person's language. */
export function bodyOf(draft: OrderDraft, how: OrderNowBody['how'], seesCost: boolean, noPriceWords: string): OrderNowBody {
  const open = how === 'LATER' ? [] : withoutPrice(draft.lines, seesCost)
  return {
    companyId: draft.companyId,
    siteId: draft.siteId,
    supplierId: draft.supplierId,
    ...(draft.contactId ? { contactId: draft.contactId } : {}),
    lines: draft.lines.map((line) => ({
      ...(line.request ? { request: { kind: line.request.kind, id: line.request.id, version: line.request.version } } : { itemId: line.item.id, itemColourId: line.colour?.id ?? null }),
      quantity: typedQuantity(line.quantity) ?? line.quantity,
      uom: line.uom,
      ...(seesCost ? { unitPrice: line.price.trim() === '' ? null : parsePrice(line.price) } : {}),
    })),
    needDate: draft.needDate,
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    how,
    ...(open.length > 0 ? { override: { reason: noPriceWords, codes: [NO_PRICE_STOP] } } : {}),
  }
}

/** What the supplier reads, in its language, before the press; null: nothing is sent (by phone). */
export function supplierReads(input: { readonly facts: Pick<OrderWindowFacts, 'language' | 'contact' | 'companyName'>; readonly lines: readonly Pick<WindowLine, 'item' | 'colour' | 'supplierCode' | 'quantity' | 'uom'>[]; readonly needDate: string; readonly note: string; readonly how: OrderHow; readonly number?: string | null; readonly numberComes: string }): string | null {
  const { facts, how } = input
  const note = input.note.trim() || null
  if (how === 'PHONE' || !input.needDate) return null
  if (how === 'MAIL') return [purchaseOrderOpening({ language: facts.language, recipientName: facts.contact?.name ?? null, number: input.number ?? input.numberComes }), ...(note ? [note] : [])].join('\n\n')
  return orderChatText({
    language: facts.language,
    number: input.number ?? null,
    recipientName: facts.contact?.name ?? null,
    companyName: facts.companyName,
    things: input.lines.map((line) => ({ name: line.item.name, colour: line.colour?.name ?? null, code: line.supplierCode, quantity: typedQuantity(line.quantity) ?? '0', uom: line.uom })),
    needDate: input.needDate,
    note,
  })
}

/** The way to order that is chosen when the window opens: by mail when the app can, else WhatsApp with a number, else by phone. */
export const usualHow = (facts: Pick<OrderWindowFacts, 'mail' | 'contact'>): OrderHow => (facts.mail.ready ? 'MAIL' : facts.contact?.phone ? 'WHATSAPP' : 'PHONE')

/** Why the press did not go; `company`: our own data that the paper of every order must carry, each named, with the way to where it is typed. */
export type OrderProblem = Phrase & { readonly company?: readonly CompanyNeed[] }
/** A refused press in the page's words; a stop the person may pass is asked by its own window first. */
export function orderRefusal(error: unknown): OrderProblem {
  if (!isApiError(error)) return phrase('window.problem.lost')
  const paths = error.issues.map(issuePath)
  const has = (part: string): boolean => paths.some((path) => path.includes(part))
  if (error.kind === 'unavailable') return phrase('window.problem.lost')
  if (error.kind === 'forbidden' || error.kind === 'step_up') return phrase('window.problem.forbidden')
  if (has('refusal/NO_MAILBOX')) return phrase('window.problem.noMailbox')
  if (has('refusal/NO_APPROVER')) return phrase('window.problem.noApprover')
  if (has('contactId')) return phrase('window.problem.contact')
  const company = companyNeeds(paths)
  if (company.length > 0) return { ...phrase('window.problem.company'), company }
  if (has('company') || has('legal')) return phrase('window.problem.letterhead')
  if (error.kind === 'conflict' || error.kind === 'not_found') return phrase('window.problem.changed')
  return phrase('window.problem.other')
}

// ---- a row of "Ordered" ----
export const ORDERED_SHOWS = ['all', 'waits', 'late', 'today'] as const
export type OrderedShow = (typeof ORDERED_SHOWS)[number]
export const isLate = (row: OrderedRow): boolean => row.daysLate > 0
/** Only what they said comes; a day we wanted and nobody answered to is a wish. */
export const comesToday = (row: OrderedRow, today: string): boolean => row.state !== 'NOT_SENT' && row.comes?.from === 'THEY_SAID' && row.comes.day === today
export const waitsForThem = (row: OrderedRow): boolean => row.state === 'WAITS_THEM'
export function orderedShown(rows: readonly OrderedRow[], show: OrderedShow, today: string): OrderedRow[] {
  if (show === 'waits') return rows.filter(waitsForThem)
  if (show === 'late') return rows.filter(isLate)
  if (show === 'today') return rows.filter((row) => comesToday(row, today))
  return [...rows]
}

/** What came lately and still asks something: its test, or the supplier's invoice (only for who reads those). */
export const cameAsks = (row: Pick<CameRow, 'waitsTest' | 'invoice'>): readonly ('TEST' | 'INVOICE')[] => [...(row.waitsTest ? (['TEST'] as const) : []), ...(row.invoice === false ? (['INVOICE'] as const) : [])]

/** The one tag of a row: what matters most about it now. */
export function orderedTag(row: OrderedRow, today: string): { readonly key: string; readonly tone: 'neutral' | 'warning' | 'danger' | 'success' | 'info'; readonly params?: Record<string, number> } {
  if (row.state === 'THEY_SAID_NO') return { key: 'saidNo', tone: 'danger' }
  if (row.state === 'THEY_CHANGED') return { key: 'changed', tone: 'warning' }
  if (row.state === 'NOT_SENT') return { key: 'notSent', tone: 'neutral' }
  if (row.state === 'WAITS_YES') return { key: 'waitsYes', tone: 'info' }
  if (isLate(row)) return { key: 'late', tone: 'danger', params: { count: row.daysLate } }
  if (comesToday(row, today)) return { key: 'today', tone: 'success' }
  if (row.state === 'WAITS_THEM') return { key: row.mailed ? 'waitsThem' : 'orderedOutside', tone: 'warning' }
  return { key: row.partly ? 'partly' : 'comes', tone: 'neutral' }
}
