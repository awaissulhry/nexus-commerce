import { parsePrice } from '../quotes/model'
import type { StyleDetail } from '../quotes/api'
import type {
  AmendmentDiff,
  CancelCheck,
  DailyOrderAction,
  ImpactItem,
  Milestone,
  MilestoneStatus,
  NewLineInput,
  Order,
  OrderLine,
  OrderSnapshot,
  OrderStatus,
  PathIssue,
} from './api'
import type { Followed, FollowRoute, WorkOrderPlan } from './api' // F-OP-106
// F-OP-107 (B2): the extra pieces' outcomes, in the review window's words (factory-domain's).
import type { ExtraPiecesView } from './api'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import type { ExtraChoice, ExtraPiece } from '../../home/approvals/requests/view/ExtraPieces' // the picker's props (types only)
import { isFinal, type OrderAbilities, type Phrase, type Tone } from './model'
// B-W2b-374: a new line's options.
import type { PickBody } from '../quotes/record/configurator/api'

/**
 * The order studio every day (B-W2a-50; screens on the API of B-W2a-30), pure: the band's daily verbs and why each
 * waits (in this app's words: the API's held sentences are English), "Close remaining lines" and its reversal, the
 * amendment draft (the Lines tab in amend mode, and the typed New order: one editor) and what it sends, the API's
 * refusals by their place, the cancel's impact in words, the payment schedule, the Changes tab's before → after.
 * No fetching, no React: orders.vitest.test.ts holds them.
 */

const phrase = (key: string, params?: Record<string, string | number>): Phrase => (params ? { key, params } : { key })

// ---- the band's daily verbs -------------------------------------------------------------------------------------------

/** Lines change through an amendment while nothing shipped (factory-domain AMEND_STATUSES; owr-ov-a39a48, BLOCKS A39: also waiting for a yes). */
export const AMEND_STATUSES: readonly OrderStatus[] = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY']
/** Lines are closed short in these states (factory-domain CLOSE_SHORT_STATUSES); reopened also once SHIPPED. */
export const CLOSE_SHORT_STATUSES: readonly OrderStatus[] = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED']
export const REOPEN_STATUSES: readonly OrderStatus[] = [...CLOSE_SHORT_STATUSES, 'SHIPPED']

export const dailyOf = (order: Pick<Order, 'dailyActions'>, action: DailyOrderAction) => order.dailyActions.find((entry) => entry.action === action) ?? null

/** Pieces of a line still to make or ship: its pieces less what shipped of it. */
export const leftOf = (line: Pick<OrderLine, 'quantity' | 'progress'>): number => Math.max(0, line.quantity - line.progress.shipped)

/** Why "Amend order" waits, or null. */
export function amendHeld(order: Order, can: OrderAbilities): Phrase | null {
  if (!can.manage) return phrase('held.noManage')
  if (isFinal(order)) return phrase('held.final')
  if (!AMEND_STATUSES.includes(order.status)) return phrase('held.amendShipped')
  // B-W2b-368 (XF1:01): a made-to-measure unit is amended with its order (kept as it is). F-OL-01 (ol-s1, B-OL-012): a fee line no
  // longer holds a change — the server keeps it as it is (`held.amendFee` went).
  const daily = dailyOf(order, 'amend')
  if (daily && !daily.allowed) return phrase('held.amendState')
  return null
}

/** Why "Close remaining lines" waits, or null. */
export function closeLinesHeld(order: Order, can: OrderAbilities): Phrase | null {
  if (!can.manage) return phrase('held.noManage')
  if (isFinal(order)) return phrase('held.final')
  if (!CLOSE_SHORT_STATUSES.includes(order.status)) return phrase('held.closeLinesState')
  const open = closableLines(order)
  if (open.length === 0) return phrase('held.closeLinesNone')
  const anyShipped = order.lines.some((line) => line.progress.shipped > 0)
  // gh-s1-cancel-money: the goods lines decide (a charge line ships nothing and is never closed: the server's closeShortPlan).
  if (!anyShipped && open.length === 1 && order.lines.filter((line) => !line.closedShort && line.kind !== 'FEE').length === 1) return phrase('held.closeLinesOnly')
  const daily = dailyOf(order, 'closeLines')
  if (daily && !daily.allowed) return phrase('held.closeLinesState')
  return null
}

/** Why "Reopen lines" waits, or null. */
export function reopenHeld(order: Order, can: OrderAbilities): Phrase | null {
  if (!can.manage) return phrase('held.noManage')
  if (!REOPEN_STATUSES.includes(order.status)) return phrase('held.reopenState')
  if (!order.lines.some((line) => line.closedShort)) return phrase('held.reopenNone')
  return null
}

/** Why "Copy as new quote" waits, or null (a cancelled order still copies). */
export const copyHeld = (can: OrderAbilities): Phrase | null => (can.manageQuotes ? null : phrase('held.noQuotes'))

// ---- close remaining lines ----------------------------------------------------------------------------------------------

export interface ClosableLine {
  line: OrderLine
  /** Pieces that will not be made or shipped once it is closed. */
  left: number
  /** Per size: what is left of it. */
  sizes: { size: string; left: number }[]
}

/**
 * The open lines with something left (what "Close remaining lines" may close), in line order. gh-s1-cancel-money (glitch hunt P0): never
 * a charge line (FEE) — it ships nothing, and a closed charge is never invoiced (the server refuses one in words).
 */
export function closableLines(order: Pick<Order, 'lines'>): ClosableLine[] {
  return [...order.lines]
    .sort((a, b) => a.seq - b.seq)
    .filter((line) => !line.closedShort && line.kind !== 'FEE' && leftOf(line) > 0)
    .map((line) => ({
      line,
      left: leftOf(line),
      sizes: line.sizes.flatMap((size) => {
        const left = Math.max(0, size.quantity - size.progress.shipped)
        return size.size !== null && left > 0 ? [{ size: size.size, left }] : []
      }),
    }))
}

export const closedLines = (order: Pick<Order, 'lines'>): OrderLine[] => [...order.lines].sort((a, b) => a.seq - b.seq).filter((line) => line.closedShort)

/**
 * The close's own problem with the lines chosen (the API holds the same rule), or null. B-W2b-16: when the CANCEL list is
 * read, a code of it is asked too (the words stay required); a list that could not be read asks none (the API takes none).
 */
export function closeChoiceProblem(order: Pick<Order, 'lines'>, chosen: readonly string[], reason: string, reasonCode = '', reasons: readonly { readonly code: string; readonly needsDetail?: boolean }[] | null = null): Phrase | null {
  if (chosen.length === 0) return phrase('closeLines.problem.none')
  const anyShipped = order.lines.some((line) => line.progress.shipped > 0)
  // gh-s1-cancel-money: a charge line stays open and is no goods left — the goods lines alone decide "every line" (closeShortPlan).
  const goods = order.lines.filter((line) => line.kind !== 'FEE')
  const stillOpen = goods.filter((line) => !line.closedShort && !chosen.includes(line.id) && leftOf(line) > 0)
  if (!anyShipped && stillOpen.length === 0 && goods.filter((line) => !line.closedShort && !chosen.includes(line.id)).length === 0) return phrase('closeLines.problem.all')
  // F-OL-04 (ol-s1, B-OL-004): the code and the words are optional (none: the server's automatic words); a code picked must be one of
  // the list, and a code that asks for detail still wants a few words (the API's own rule: 3 characters).
  if (reasonCode !== '' && reasons && reasons.length > 0 && !reasons.some((entry) => entry.code === reasonCode)) return phrase('closeLines.problem.reasonCode')
  if (reasonCode !== '' && reasons?.find((entry) => entry.code === reasonCode)?.needsDetail && reason.trim().length < 3) return phrase('lineMenu.held.detail')
  return null
}

/** Pieces of the chosen lines still in work orders (Production decides about them). */
export const inWorkOrdersOf = (order: Pick<Order, 'lines'>, chosen: readonly string[]): number =>
  order.lines.filter((line) => chosen.includes(line.id)).reduce((sum, line) => sum + Math.max(0, line.progress.inWorkOrders - line.progress.shipped), 0)

// ---- the amendment draft (and the typed New order): one editor ------------------------------------------------------------

export interface DraftLine {
  /** The order line's id; a new line: `new:<styleId>:<colourwayId>`. */
  key: string
  lineId: string | null
  styleId: string
  colourwayId: string
  /** Size → pieces (a size at 0 or missing: none). */
  sizes: Record<string, number>
  /** The typed unit price (an order's line starts with its price as accepted; empty on a new line: the customer's list price). */
  price: string
  /** Closed short or made to measure: kept as it is (shown, never edited). */
  locked: boolean
  /** B-W2b-374 (XF3:02): a new line's options, chosen in its Options dialog (sent with the line). */
  options?: PickBody[]
  /** F-OP-109: the line's description and its note for production (no prices), as typed in edit mode; absent: not edited here. */
  text?: { readonly description: string; readonly note: string }
  /**
   * owr-s2-ov2b (BLOCKS A11, A13 "Sizes to follow"): the typed New order's line pieces while its sizes follow (its sizes none or some);
   * absent: "Sizes to follow" is off and its sizes are its pieces.
   */
  pieces?: number
}

export const newKey = (styleId: string, colourwayId: string): string => `new:${styleId}:${colourwayId}`

const sizedOf = (line: Pick<DraftLine, 'sizes'>): number => Object.values(line.sizes).reduce((sum, value) => sum + (value > 0 ? value : 0), 0)
/** A line's pieces: its sizes', or (owr-s2-ov2b) its pieces typed while its sizes follow when that is more. */
export const piecesOf = (line: Pick<DraftLine, 'sizes' | 'pieces'>): number => Math.max(sizedOf(line), line.pieces ?? 0)

/** Draft lines grouped by style, in the order the first line of each style appears. */
export function draftGroups(lines: readonly DraftLine[]): { styleId: string; lines: DraftLine[] }[] {
  const groups: { styleId: string; lines: DraftLine[] }[] = []
  for (const line of lines) {
    const group = groups.find((entry) => entry.styleId === line.styleId)
    if (group) group.lines.push(line)
    else groups.push({ styleId: line.styleId, lines: [line] })
  }
  return groups
}

export interface LineNames {
  style: string
  colour: string
  swatch?: string | null
}

/** What a draft line is called: from the order's own line, else from the style read (codes; never an id). */
export function namesOf(line: Pick<DraftLine, 'lineId' | 'styleId' | 'colourwayId'>, order: Pick<Order, 'lines'> | null, style: StyleDetail | null | undefined): LineNames {
  const own = line.lineId ? order?.lines.find((entry) => entry.id === line.lineId) : order?.lines.find((entry) => entry.styleId === line.styleId && entry.colourwayId === line.colourwayId)
  const colourway = style?.colourways.find((entry) => entry.id === line.colourwayId)
  return {
    style: own?.style?.code ?? style?.code ?? '—',
    colour: colourway ? `${colourway.code} · ${colourway.name}` : own?.colourway ? `${own.colourway.code} · ${own.colourway.name}` : '—',
    swatch: colourway?.colour?.hex ?? null,
  }
}

/** A style block's grid: the style's sizes when read (else what its lines hold), one row per editable draft line. */
export function draftGrid(lines: readonly DraftLine[], style: StyleDetail | null | undefined, order: Pick<Order, 'lines'> | null) {
  const editable = lines.filter((line) => !line.locked)
  const labels = new Map(style?.matrix.sizes.map((size) => [size.code, size.label]) ?? [])
  const keys: string[] = style ? [...style.sizes] : []
  for (const line of lines) for (const size of Object.keys(line.sizes)) if (!keys.includes(size)) keys.push(size)
  const colours = editable.map((line) => {
    const names = namesOf(line, order, style)
    const offered = style?.colourways.find((entry) => entry.id === line.colourwayId)?.offeredSizes
    // A size the line already holds stays offered (the order may hold one the style no longer offers).
    const holds = Object.keys(line.sizes).filter((size) => (line.sizes[size] ?? 0) > 0)
    return { key: line.key, label: names.colour, swatch: names.swatch ?? null, offered: offered ? [...new Set([...offered, ...holds])] : keys }
  })
  const value: Record<string, Record<string, number>> = {}
  for (const line of editable) value[line.key] = { ...line.sizes }
  return { sizes: keys.map((key) => ({ key, label: labels.get(key) ?? key })), colours, value }
}

/** A grid's change back into the draft (only the rows the grid holds). */
export function withCells(lines: readonly DraftLine[], next: Readonly<Record<string, Readonly<Record<string, number>>>>): DraftLine[] {
  return lines.map((line) => (next[line.key] ? { ...line, sizes: Object.fromEntries(Object.entries(next[line.key]!).filter(([, value]) => value > 0)) } : line))
}

const sizeInputs = (line: Pick<DraftLine, 'sizes'>) =>
  Object.entries(line.sizes)
    .filter(([, quantity]) => quantity > 0)
    .map(([size, quantity]) => ({ size, quantity }))

const sameSizes = (line: OrderLine, draft: DraftLine): boolean => {
  const key = (rows: { size: string; quantity: number }[]) =>
    [...rows]
      .filter((row) => row.quantity > 0)
      .sort((a, b) => a.size.localeCompare(b.size))
      .map((row) => `${row.size}:${row.quantity}`)
      .join(',')
  return key(line.sizes.flatMap((size) => (size.size === null ? [] : [{ size: size.size, quantity: size.quantity }]))) === key(sizeInputs(draft))
}

/** A typed price that is not one ("4,5,0"), so the draft cannot be reviewed yet. */
export const badPrice = (line: Pick<DraftLine, 'price'>): boolean => line.price.trim() !== '' && parsePrice(line.price) === null

export type DraftChange = 'added' | 'removed' | 'changed'

// ---- F-OP-109: a line's text in edit mode ----
/** The description and note an amendment sends for a line: only what differs from the order's (empty: cleared); a new line's when typed. */
export function textOf(line: Pick<DraftLine, 'text'>, own: Pick<OrderLine, 'description' | 'note'> | null): { description?: string | null; note?: string | null } {
  if (!line.text) return {}
  const out: { description?: string | null; note?: string | null } = {}
  for (const field of ['description', 'note'] as const) {
    const typed = line.text[field].trim() || null
    if (typed !== (own?.[field] ?? null)) out[field] = typed
  }
  return out
}
// ---- end F-OP-109

/** What happens to each line of a typed New order's draft (null: nothing). */
export function changeOf(line: DraftLine, order: Pick<Order, 'lines'> | null): DraftChange | null {
  if (!line.lineId) return piecesOf(line) > 0 ? 'added' : null
  const own = order?.lines.find((entry) => entry.id === line.lineId)
  if (!own || line.locked) return null
  if (piecesOf(line) === 0) return 'removed'
  if (!sameSizes(own, line)) return 'changed'
  if (Object.keys(textOf(line, own)).length > 0) return 'changed' // F-OP-109
  if (line.price.trim() !== '' && parsePrice(line.price) !== null && Number(parsePrice(line.price)) !== Number(own.unitPrice ?? 'NaN')) return 'changed'
  return null
}

/**
 * What a typed order sends: its lines with pieces (an empty price: the customer's list price). owr-s2-ov2b: a line whose pieces are more
 * than its sizes' goes with them (`pieces`): its sizes follow (the server asks "Line N: sizes come later" with a reason).
 */
export function manualLines(lines: readonly DraftLine[]): NewLineInput[] {
  return lines
    .filter((line) => piecesOf(line) > 0)
    .map((line) => {
      const price = parsePrice(line.price)
      return { styleId: line.styleId, colourwayId: line.colourwayId, sizes: sizeInputs(line), ...(price !== null ? { unitPrice: price } : {}), ...(line.options?.length ? { options: line.options } : {}), ...(piecesOf(line) > sizedOf(line) ? { pieces: piecesOf(line) } : {}) }
    })
}

// ── F-OP-107 (B2; 10-order-page §4.2; review R-16): the floors of each cell — what shipped, what is cut, what work orders make ──
/** One cell's floors: pieces of the order's own cells already cut and already shipped (a step not counted there: 0). */
export interface CellFloor {
  readonly cut: number
  readonly shipped: number
}
export type CellFloors = Readonly<Record<string, Readonly<Record<string, CellFloor>>>>

type ReadLine = { readonly lineId: string; readonly cut: number | null; readonly sewn: number | null; readonly shipped: number; readonly sizes: readonly { readonly size: string | null; readonly cut: number | null; readonly shipped: number }[] }

/** The floors per line and size from the production read's own cells (shipped per size is in the read: R-16). */
export function cellFloorsOf(lines: readonly ReadLine[]): CellFloors {
  return Object.fromEntries(lines.map((line) => [line.lineId, Object.fromEntries(line.sizes.flatMap((size) => (size.size !== null && ((size.cut ?? 0) > 0 || size.shipped > 0) ? [[size.size, { cut: size.cut ?? 0, shipped: size.shipped }]] : [])))]))
}

// ── end F-OP-107

// ---- F-OP-110 (10-order-page §4.5): the order's delivery address in words (Order facts, the Ship to window) ---------------------

/** An address as one line: its name, street, postal code and town (what the order and the Select show). */
export function addressLineOf(address: { readonly name?: unknown; readonly line1?: unknown; readonly postalCode?: unknown; readonly city?: unknown } | null | undefined): string | null {
  if (!address) return null
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
  const town = [text(address.postalCode), text(address.city)].filter(Boolean).join(' ')
  const words = [text(address.name), text(address.line1), town || null].filter((part): part is string => !!part)
  return words.length > 0 ? words.join(' · ') : null
}

/** The shipment a SHIPMENT_PREPARED refusal names (the API's sentence "Shipment SHP-… is being prepared …"); null: not said. */
export function preparedShipmentOf(message: string): string | null {
  return /^Shipment (\S+) is being prepared/.exec(message)?.[1] ?? null
}
// ---- end F-OP-110

// ---- F-OP-106 → F-OL-03: what an office change does to each work order (Review and save, Close remaining lines, Cancel) ----------
/** One work order of the strip: what the change does to it and whether it follows now (the API's rule) or waits for production. */
export interface StripWorkOrder {
  readonly key: string
  /** null: a work order this reader does not reach ("A work order"). */
  readonly number: string | null
  /** null: it cannot be carried out now (`held` says why). */
  readonly route: FollowRoute | null
  readonly before: number
  readonly after: number
  /** It follows in the same click (D1); false: it waits for production — decided on this page. */
  readonly now: boolean
  /** Why it waits (the API's words), when it says one. */
  readonly held: { readonly it: string; readonly en: string } | null
  readonly reprint: boolean
  /** The order's lines its cells make (F-OP-109: "WO-0311 loses this line"); none when the preview does not say. */
  readonly lineIds: readonly string[]
  /** owr-s1-s7-2: the pieces already cut of its cells (a cancel keeps them unless SCRAP is picked). */
  readonly cut: number
}

/** A work order of the preview's plan as the strip says it. */
export function stripWorkOrderOf(plan: WorkOrderPlan, index: number): StripWorkOrder {
  const before = plan.cells.reduce((sum, cell) => sum + cell.from, 0)
  const after = plan.cells.reduce((sum, cell) => sum + cell.to, 0)
  const lineIds = [...new Set(plan.cells.map((cell) => cell.lineId))]
  const cut = plan.cells.reduce((sum, cell) => sum + cell.cut, 0)
  return { key: plan.workOrderId ?? `new-${index}`, number: plan.number, route: plan.route, before, after, now: plan.appliesNow, held: plan.appliesNow ? null : plan.held, reprint: plan.reprint, lineIds, cut }
}

/** Words of a hold: a phrase of this app, or the API's own words (F-OP-107: "Choose what happens to the 4 extra pieces"). */
export type HeldWords = Phrase | { readonly words: { readonly it: string; readonly en: string } }

/** A hold said in the reader's language. */
export const heldWordsOf = (held: HeldWords, t: (key: string, params?: Record<string, string | number>) => string, locale: 'it' | 'en'): string => ('words' in held ? (locale === 'it' ? held.words.it : held.words.en) : t(held.key, held.params))

// ---- F-OP-107 (B2): the extra-pieces picker — the strip's, Close remaining lines' and Cancel's (the review window's part) ----

/** Apply waits for the extra pieces' outcome when the preview says it is needed and none is picked: the API's words. */
export function outcomeHeld(extra: ExtraPiecesView | null, chosen: ExtraOutcome | null): HeldWords | null {
  if (!extra || !extra.needsOutcome || chosen !== null || extra.extra.length === 0) return null
  return extra.words ? { words: extra.words } : phrase('edit.held.extra', { count: extra.extra.reduce((sum, entry) => sum + entry.count, 0) })
}

/**
 * The picker of an office change: its pieces by order line, and the three outcomes in the review window's order and words.
 * owr-s1-s7-2 (no-stops S7): the server's own (the preview's `outcomes`, factory-domain outcomeOptionsOf for this reader): each is
 * offered as acting only where it acts — a charge no invoice carries, a scrap that cannot stop its work order, or a charge without
 * the price grain is held with its words, never hidden; none is picked for the reader.
 */
export function extraChoicesOf(view: ExtraPiecesView, order: Pick<Order, 'lines'>): { readonly pieces: ExtraPiece[]; readonly outcomes: ExtraChoice[] } {
  return {
    pieces: view.extra.map((piece) => ({ key: piece.workOrderSizeId, line: order.lines.find((line) => line.id === piece.salesOrderLineId)?.seq ?? 0, words: piece.words })),
    outcomes: view.outcomes.map((option) => ({ outcome: option.outcome, words: option.words, held: option.mayChoose ? null : option.needsWords })),
  }
}

type Translate = (key: string, params?: Record<string, string | number>) => string
const saidIn = (words: { readonly it: string; readonly en: string }, locale: 'it' | 'en'): string => (locale === 'it' ? words.it : words.en)

/**
 * One work order in words (the strip, Close remaining lines, Cancel): "WO-0311 40 → 28 · follows now" / "… · waits for production —
 * decide on this page". owr-s1-s7-2 (no-stops S7): a work order whose cells all go to 0 is cancelled only when nothing of it is cut,
 * or when SCRAP is picked for its cut pieces (`outcome`); else it keeps them (the apply lowers it to the cut) and says so.
 */
export function workOrderWords(wo: StripWorkOrder, t: Translate, locale: 'it' | 'en', outcome: ExtraOutcome | null = null): string {
  const number = wo.number ?? t('edit.strip.wo.someone')
  const keepsCut = wo.route === 'CANCEL_WORK_ORDER' && wo.cut > 0 && outcome !== 'SCRAP'
  const what = wo.route === 'NEW_DRAFT' ? t('edit.strip.wo.new', { after: wo.after }) : keepsCut ? t('edit.strip.wo.keepsCut', { number, count: wo.cut }) : wo.route === 'CANCEL_WORK_ORDER' ? t('edit.strip.wo.cancel', { number }) : t('edit.strip.wo.change', { number, before: wo.before, after: wo.after })
  return [what, t(wo.now ? 'edit.strip.wo.now' : 'edit.strip.wo.waits'), ...(wo.held ? [saidIn(wo.held, locale)] : []), ...(wo.reprint ? [t('edit.strip.wo.reprint')] : [])].join(' · ')
}
// ---- end F-OP-107 (the picker)

/** The work orders an answer names, as numbers ("WO-0311, WO-0312"); one this reader does not reach reads "WO-…". */
export const followedNumbers = (entries: readonly { readonly number: string | null }[]): string => entries.map((entry) => entry.number ?? 'WO-…').join(', ')

/** gh-s1-cancel-words (F6): the cancel's notice — the work orders it changed and those that wait for production, as Close says them. */
export function cancelledNoticeOf(followed: { readonly applied: readonly { readonly number: string | null }[]; readonly waiting: readonly { readonly number: string | null }[] }): Phrase {
  const changed = followed.applied.length > 0 ? followedNumbers(followed.applied) : null
  const waits = followed.waiting.length > 0 ? followedNumbers(followed.waiting) : null
  if (changed && waits) return { key: 'notice.cancelledBoth', params: { changed, waits } }
  if (changed) return { key: 'notice.cancelledChanged', params: { changed } }
  if (waits) return { key: 'notice.cancelledWaits', params: { waits } }
  return { key: 'notice.cancelled' }
}

/**
 * The notice after Apply: "Amendment 3 applied · WO-0311 changed · WO-0312 waits for production — decide on this page · <Customer>
 * told" — the work orders that followed in the same command and those that wait (B-OP-012's answer), and the customer when the words
 * reached them (null: not told).
 */
export function appliedNotice(revision: number, followed: Followed, told: string | null): Phrase {
  const changed = followedNumbers(followed.applied)
  const waits = followedNumbers(followed.waiting)
  const which = changed && waits ? 'both' : changed ? 'changed' : waits ? 'waits' : 'plain'
  return phrase(`edit.done.${which}${told ? 'Told' : ''}`, { revision, ...(changed ? { changed } : {}), ...(waits ? { waits } : {}), ...(told ? { customer: told } : {}) })
}
// ---- end F-OP-106

// ---- the API's refusals, by their place, in this app's words ---------------------------------------------------------------

const LINE_FIELDS: Record<string, string> = { sizes: 'sizes', quantity: 'sizes', unitPrice: 'price', colourwayId: 'catalogue', styleId: 'catalogue', id: 'moved', description: 'text', note: 'text', /* B-W2b-374 */ options: 'options' }
const HEADER_FIELDS: Record<string, string> = {
  reason: 'reason',
  partyId: 'party',
  contactId: 'contact',
  billToAddressId: 'billTo',
  shipToAddressId: 'shipTo',
  promiseDate: 'promiseDate',
  requestedDate: 'requestedDate',
  customerRef: 'customerRef',
  depositPct: 'deposit',
  depositKind: 'deposit',
  companyId: 'number',
  paymentTermsId: 'terms',
  internalNote: 'text',
  lines: 'lines',
}

/**
 * A refusal (path + the API's English) as this app's words, by its place only: `body/lines/2/sizes` → "Line 2 ·
 * DEMO-JKT-01 BLK: check its sizes…". `label(index)` names the line the body sent at that index.
 */
export function issueWords(issue: PathIssue, label: (index: number) => string | null): Phrase {
  const parts = issue.path.replace(/^body\/?/, '').split(/[/.]/).filter(Boolean)
  if (parts.length === 0) return phrase('issue.state')
  // F-OP-110: a shipment is being prepared for the order's address — said with that shipment (the same customer's).
  if (parts[0] === 'shipToAddressId' && parts[1] === 'SHIPMENT_PREPARED') {
    const number = preparedShipmentOf(issue.message)
    return number ? phrase('edit.shipToPreparedOf', { number }) : phrase('edit.shipToPrepared')
  }
  if (parts[0] === 'lines' && parts.length >= 2 && /^\d+$/.test(parts[1]!)) {
    const kind = LINE_FIELDS[parts[2] ?? ''] ?? 'other'
    return phrase(`issue.line.${kind}`, { line: label(Number(parts[1])) ?? String(Number(parts[1]) + 1) })
  }
  return phrase(`issue.${HEADER_FIELDS[parts[0]!] ?? 'other'}`)
}

/** The refusals in words, each said once. */
export function issuePhrases(issues: readonly PathIssue[], label: (index: number) => string | null): Phrase[] {
  const seen = new Set<string>()
  const out: Phrase[] = []
  for (const issue of issues) {
    const words = issueWords(issue, label)
    const id = `${words.key}|${JSON.stringify(words.params ?? {})}`
    if (seen.has(id)) continue
    seen.add(id)
    out.push(words)
  }
  return out
}

// ---- the cancel's impact check ----------------------------------------------------------------------------------------------

const numbersOf = (item: Pick<ImpactItem, 'refs'>): string =>
  item.refs
    .map((ref) => ref.number)
    .filter((number): number is string => !!number)
    .join(', ')

/** One line of the impact in this app's words (numbers and counts as values; the amount travels beside it). */
export function impactWords(item: ImpactItem, check: Pick<CancelCheck, 'leatherCut' | 'status'> | null): Phrase {
  const refs = numbersOf(item)
  const count = item.refs.length
  switch (item.code) {
    case 'STATE':
      return phrase(check && isFinal({ status: check.status }) ? 'impact.STATE_final' : 'impact.STATE_shipped')
    case 'LEATHER_CUT':
      return phrase('impact.LEATHER_CUT', { count: (check?.leatherCut ?? []).reduce((sum, row) => sum + row.hides, 0), refs: refs || '—' })
    case 'DEPOSITS_CANCELLED':
    case 'STOCK_RESERVED':
    case 'CHANGE_REQUESTS_OPEN': // gh-s1-cancel-words (F8)
    case 'PAYMENT_STEPS_CANCELLED':
    case 'PAYMENT_STEPS_PAID':
    case 'INVOICE_DRAFT':
      return phrase(`impact.${item.code}`, { count })
    case 'DEPOSIT_PAID': {
      const invoices = item.refs.filter((ref) => ref.type === 'Invoice').map((ref) => ref.number ?? '—')
      return invoices.length > 0 ? phrase('impact.DEPOSIT_PAID_invoiced', { refs: invoices.join(', ') }) : phrase('impact.DEPOSIT_PAID')
    }
    // gh-s1-cancel-money (glitch hunt P0): paid in part — the rest is no longer asked, what is paid stays (the paid amount beside it).
    case 'DEPOSIT_PART_PAID': {
      const invoices = item.refs.filter((ref) => ref.type === 'Invoice').map((ref) => ref.number ?? '—')
      return invoices.length > 0 ? phrase('impact.DEPOSIT_PART_PAID_invoiced', { refs: invoices.join(', ') }) : phrase('impact.DEPOSIT_PART_PAID')
    }
    default:
      return phrase(`impact.${item.code}`, { refs: refs || '—', count })
  }
}

/** The record types an impact names that have a page to open (the rest are named only). */
export const IMPACT_LINKED = new Set(['WorkOrder', 'Shipment', 'Invoice', 'PurchaseOrder'])

/** Why "Cancel order" waits inside its dialog, or null. */
/**
 * owr-s2-a40a44 (BLOCKS A44; the override kit): the order's own DRAFT work orders are the ONE thing that stops the cancel (the server's
 * rule: moves.ts cancelOrderInCommand, `impact.blocks.length === 1`) — the office may cancel them with it: Cancel order is sent, the
 * server answers the warning `override/CANCEL_DRAFT_WORK_ORDERS` and the ONE "Do it anyway…" window asks why. Any other stop: as before.
 */
export const cancelDraftsOnly = (check: Pick<CancelCheck, 'impact'> | null): boolean => !!check && !check.impact.cancellable && check.impact.blocks.length === 1 && check.impact.blocks[0]!.code === 'DRAFT_WORK_ORDERS'

/** owr-s2-a40a44 (BLOCKS A44): the cancel may be sent — nothing stops it, or only its draft work orders (cancelled with it, with a reason). */
export const cancelGoesOn = (check: Pick<CancelCheck, 'impact'> | null): boolean => !!check && (check.impact.cancellable || cancelDraftsOnly(check))

export function cancelConfirmHeld(input: { check: CancelCheck | null; reason: string; typed: string; number: string }): Phrase | null {
  if (!input.check) return phrase('cancel.held.reading')
  if (!cancelGoesOn(input.check)) return phrase('cancel.held.blocked') // owr-s2-a40a44 (BLOCKS A44): only its drafts stop it → it goes on
  if (input.reason.trim() === '') return phrase('cancel.held.reason')
  if (input.typed.trim() !== input.number) return phrase('cancel.held.number', { number: input.number })
  return null
}

// ---- the payment schedule ---------------------------------------------------------------------------------------------------

export const MILESTONE_TONE: Record<MilestoneStatus, Tone> = { OPEN: 'info', PAID: 'success', WAIVED: 'neutral', CANCELLED: 'neutral' }

export const isOverdue = (step: Pick<Milestone, 'status' | 'dueDate'>, today: string): boolean => step.status === 'OPEN' && step.dueDate !== null && step.dueDate < today

// ---- the Changes tab: before → after --------------------------------------------------------------------------------------

export interface CompareRow {
  lineId: string
  seq: number
  styleId: string
  colourwayId: string
  change: 'ADDED' | 'REMOVED' | 'CHANGED' | null
  sizes: { size: string; before: number; after: number }[]
  piecesBefore: number
  piecesAfter: number
  priceBefore: string | null
  priceAfter: string | null
  netBefore: number | null
  netAfter: number | null
}

/** The VersionCompare rows: every line of before and after, its sizes old → new and its price (price grain). */
export function compareRows(before: OrderSnapshot, after: OrderSnapshot): CompareRow[] {
  const ids = [...new Set([...before.lines.map((line) => line.id), ...after.lines.map((line) => line.id)])]
  return ids
    .map((id) => {
      const old = before.lines.find((line) => line.id === id)
      const next = after.lines.find((line) => line.id === id)
      const sizeKeys = [...new Set([...(old?.sizes ?? []).map((size) => size.size), ...(next?.sizes ?? []).map((size) => size.size)])]
      const sizes = sizeKeys.map((size) => ({ size, before: old?.sizes.find((entry) => entry.size === size)?.quantity ?? 0, after: next?.sizes.find((entry) => entry.size === size)?.quantity ?? 0 }))
      const changed = sizes.some((size) => size.before !== size.after) || old?.unitPrice !== next?.unitPrice
      const change: CompareRow['change'] = !old ? 'ADDED' : !next ? 'REMOVED' : changed ? 'CHANGED' : null
      const line = (next ?? old)!
      return {
        lineId: id,
        seq: line.seq,
        styleId: line.styleId,
        colourwayId: line.colourwayId,
        change,
        sizes,
        piecesBefore: old?.quantity ?? 0,
        piecesAfter: next?.quantity ?? 0,
        priceBefore: old?.unitPrice ?? null,
        priceAfter: next?.unitPrice ?? null,
        netBefore: old?.netAmount ?? null,
        netAfter: next?.netAmount ?? null,
      }
    })
    .sort((a, b) => a.seq - b.seq)
}

/** The money change of an amendment (price grain), or null without it. */
export function moneyChange(diff: Pick<AmendmentDiff, 'netAmountBefore' | 'netAmountAfter'>): { before: number; after: number; delta: number } | null {
  if (diff.netAmountBefore === undefined || diff.netAmountAfter === undefined) return null
  return { before: diff.netAmountBefore, after: diff.netAmountAfter, delta: diff.netAmountAfter - diff.netAmountBefore }
}

/** What an order's change says of a product: its code and its colours' codes (whichever read gave them). */
export interface ChangedStyle {
  readonly code: string
  readonly colourways: readonly { readonly id: string; readonly code: string }[]
}

/** A line of an amendment as people call it: its style and colour from the order (or a style read), else its number. */
export function changeLabel(row: { lineId: string; seq: number; styleId: string; colourwayId: string }, order: Pick<Order, 'lines'>, styles: Readonly<Record<string, ChangedStyle | null | undefined>>): { line: string; what: string | null } {
  const own = order.lines.find((line) => line.id === row.lineId)
  if (own) return { line: String(own.seq), what: `${own.style?.code ?? '—'} · ${own.colourway?.code ?? '—'}` }
  const style = styles[row.styleId]
  const sameStyle = order.lines.find((line) => line.styleId === row.styleId)
  const sameColour = order.lines.find((line) => line.colourwayId === row.colourwayId)
  const code = style?.code ?? sameStyle?.style?.code ?? null
  const colour = style?.colourways.find((entry) => entry.id === row.colourwayId)?.code ?? sameColour?.colourway?.code ?? null
  return { line: String(row.seq), what: code ? `${code}${colour ? ` · ${colour}` : ''}` : null }
}
