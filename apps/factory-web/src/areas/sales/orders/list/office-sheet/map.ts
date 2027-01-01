import type { Translate } from '../../../../../lib/i18n/messages'
import type { GridTone, OrdersSheetOrder, SheetChip, SheetColumnId, SheetDepartmentStep, SheetTabTone } from '../../../../../lib/orders-sheet/model'
import { sizesFromText } from '../../../../../lib/orders-sheet/rows'
import { sheetPairOf } from '../../../../../lib/orders-sheet/rows' // owr-s2-40 (D3 a): the read's front + back pair as the part's
import { SHEET_FILTERS, type SheetCounts, type SheetFilter, type SheetLineRead, type SheetRowRead, type SheetTiles } from './api'
// owr-s2-37a (S2's yes): the customer's short name is ONE rule for the sheet and the order page — lib/order-cells/customer-name.ts; the
// sheet's places keep importing it from here (owr-s2-37b's Customer column, phone cards, List, the customer-asks window).
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { waitsChipOf } from '../../../../../lib/order-waits/chip' // N14 (Session 3 PR 2)
import { withWaitsOpen } from '../../../../../lib/order-waits/model'
import { waitsWordsFor } from '../../../../../lib/order-waits/words'
import { stepSetOpen } from '@nexus/factory-domain/sales/orders/step-set' // N16 (Session 3)
import { lineLabelsOf } from '../../../../../lib/order-lines/line-label' // owr-a-f15b (W10): a piece's name
import { CHOICE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/choices' // owr-s5-f1011 (row 38): a choice holds 2 to 6 options
import { isMaterialTopic, MATERIAL_TOPIC } from '@nexus/factory-domain/sales/portal-ordering/line-moves' // owr-s5-f1011 (row 38)
import type { DraftChoice } from '../../../../../lib/order-draft/schema' // owr-s5-f1011 (row 38)
import { lateOfOrder } from '../../../../../lib/production/late'
import { withAsk, type ChoiceAsk, type DayAsk } from '@nexus/factory-domain/views/filters/spec' // video fix PR-1 (O1): the Late tile's field of the bar

/**
 * owb-of3 steps 2–4 — the office door of the ONE orders sheet, pure: its read's rows as the part's orders (the office words, every
 * chip a door), the filters and the six tiles, the bulk acts' plans (each skips what it cannot do and says how many), and where a
 * typed cell goes (L2: a draft saves in place through today's office draft routes; a Sent order reads only; a confirmed order stages
 * ONE change of a line's sizes in the Review and save window; later: read only). No price anywhere.
 */

export const NS = 'orders-sheet'

export const orderKeyOf = (row: Pick<SheetRowRead, 'kind' | 'id'>): string => `${row.kind}:${row.id}`
/**
 * N16 (owner round 2026-12-17, Session 3): a row Move to a step… takes — an order whose REAL status may move (the domain's one rule: never a
 * Closed or Cancelled order or one waiting for a yes; a Draft or Sent order has no status here).
 */
export const stepRowOpen = (row: Pick<SheetRowRead, 'kind' | 'factStatus'>): boolean => row.kind === 'ORDER' && row.factStatus !== null && stepSetOpen(row.factStatus)
/** N15 (Session 3 PR 2): the rows a mark takes — every order, and a request once it was sent (a draft nobody sent is no news to anybody). */
export const markRowOpen = (row: Pick<SheetRowRead, 'kind' | 'life'>): boolean => row.kind === 'ORDER' || row.life !== 'DRAFT'
/** N9 (Session 3 PR 2): only the pictures of the rows shown, from a new read (the rows never move under the person). */
export function withPictures(rows: readonly SheetRowRead[], read: readonly SheetRowRead[]): SheetRowRead[] {
  const fresh = new Map(read.map((row) => [orderKeyOf(row), row]))
  return rows.map((row) => {
    const now = fresh.get(orderKeyOf(row))
    return now ? { ...row, picture: now.picture, pictures: now.pictures } : row
  })
}
export const lineKeyOf = (orderKey: string, lineId: string): string => `${orderKey}/${lineId}`
/** owr-s5-f1011 (rows 39, 41): a line's key read back (`<orderKey>/<lineId>`: the ids hold no "/"); null: not a line's key. */
export function lineKeyParts(lineKey: string): { readonly orderKey: string; readonly lineId: string } | null {
  const at = lineKey.lastIndexOf('/')
  return at <= 0 || at === lineKey.length - 1 ? null : { orderKey: lineKey.slice(0, at), lineId: lineKey.slice(at + 1) }
}

// ---- owr-s1-f4b (F4 rows 10 + 17; prototype app.js:96 sheetGo): "Open the sheet" (the address: ./sheet-link.ts) ----------------------
/** The sheet row key of the line the address names, once the rows hold it (null: not named, or not among the rows). */
export function focusLineOf(rows: readonly SheetRowRead[] | null, lineId: string | null): string | null {
  if (!rows || !lineId) return null
  const row = rows.find((entry) => entry.lines.some((line) => line.id === lineId))
  return row ? lineKeyOf(orderKeyOf(row), lineId) : null
}
// ---- end owr-s1-f4b

/** The office page of a record: an order's own page (a tab of it); a draft or a sent order keeps today's office page (L3). */
export function pageOf(prefix: string, record: Pick<SheetRowRead, 'kind' | 'id'>, tab?: 'production' | 'shipments' | 'money' | 'changes' | 'lines' | 'files' /* N15 (Session 3 PR 2): "1 new file" */): string {
  if (record.kind === 'REQUEST') return `${prefix}/sales/orders/new?draft=${encodeURIComponent(record.id)}${tab === 'files' ? '&tab=files' : ''}`
  return `${prefix}/sales/orders/${encodeURIComponent(record.id)}${tab ? `?tab=${tab}` : ''}`
}

/**
 * owb-of-wf2 (W5): where the row's "+" (Add a piece) leads — a confirmed order's Lines tab (the office's amendment). owb-of-wf3: a draft's
 * and a Sent order's Lines tab too (their page's `&tab=lines`, the draft form, where "Add a line" is; their Overview only reads).
 * owr-s2-addline (the lead's Q2; P sheet.js:127 → core.js:705 `sheetAddLine` opens the window): `&add=1` — the page opens its "Add a line"
 * window once (the order page's lines-add-door, the draft page's add-door: each by its own right, else the tab only).
 */
export const addLinePageOf = (prefix: string, record: Pick<SheetRowRead, 'kind' | 'id'>): string => `${linesPageOf(prefix, record)}&add=1`

/**
 * owr-s2-fx17 (END RUN 17): the order's Lines tab as a plain VIEW link (the product page's "Open orders need" and "Where it is used") — never
 * the Add a line window: only the "+" doors carry `&add=1` (addLinePageOf above).
 */
export const linesPageOf = (prefix: string, record: Pick<SheetRowRead, 'kind' | 'id'>): string => (record.kind === 'ORDER' ? pageOf(prefix, record, 'lines') : `${pageOf(prefix, record)}&tab=lines`)

/** The office's own window targets (the part hands them back through `onOpen`). owr-s5-f1011 (row 43): + chat, the ONE chat panel. */
export type OfficeWindow = 'asks' | 'print' | 'printAgain' | 'ship' | 'chat'

const page = (path: string): SheetChip['door'] => ({ kind: 'page', target: `page:${path}` })
const windowDoor = (act: OfficeWindow | 'confirm', key: string): SheetChip['door'] => ({ kind: 'window', target: `${act}:${key}` })

/**
 * "Waits · news" in the office's words — each a door (`newsChips` of the design): "n new" · Remake of … · Sent as text · With the
 * designer · Confirm · Print and start… · Print again · Design: waits / approved / change · n problems · Ship · Label received /
 * Waits for the label · n to answer · n open · Late · n "I paid". Tones: the design's colours said with the five grid tones.
 * N14, N15 (owner round 2026-12-17, Session 3 PR 2; picture 10): first "N for you" (the order with its window open), then what is new since
 * this person last opened it: "New order" · "n new file" (its Files) · "n new" (its messages; an answer without them: the chat's unread).
 * N11 (s3-after-print): between the two "File changed after print" (its Files), until somebody of the office presses Seen.
 */
export function newsChipsOf(row: SheetRowRead, prefix: string, t: Translate, waits: Translate = waitsWordsFor('en'), problemFirst = false): SheetChip[] {
  const key = orderKeyOf(row)
  const news = row.news
  const home = page(pageOf(prefix, row))
  const out: SheetChip[] = []
  const add = (tone: GridTone, icon: string, words: string, door: SheetChip['door'], hint?: string) => out.push({ tone, icon, words, door, ...(hint ? { hint } : {}) })
  // owr-s5-f1011 (plan-S2 F11 row 43; prototype sheet.js:15, :18 `chatOpen`): "n new" and "With the designer" open the order's chat — an
  // ORDER's or a Sent order's (a Draft has no chat yet: its page, as before); the host opens the ONE chat panel, or the page without one.
  const chat = row.kind === 'ORDER' || row.life === 'SENT'
  const talk = chat ? windowDoor('chat', key) : home
  out.push(...waitsChipOf(row.waitCounts, waits, `page:${withWaitsOpen(pageOf(prefix, row))}`))
  // s3-after-print (N11): the papers on the floor may be old — it stays until somebody presses Seen on the order (not this person's news).
  if (news.fileChangedAfterPrint) add('warning', 'alert-triangle', t('office.chip.fileAfterPrint'), page(pageOf(prefix, row, 'files')), t('office.chip.fileAfterPrintHint'))
  const isNews = (chip: SheetChip): SheetChip => ({ ...chip, mark: 'news' })
  if (news.newOrder) out.push(isNews({ tone: 'info', icon: 'plus', words: t('office.chip.newOrder'), hint: t('office.chip.newOrderHint'), door: home }))
  const files = news.newFiles ?? 0
  if (files > 0) out.push(isNews({ tone: 'info', icon: 'file-text', words: t('office.chip.files', { count: files }), hint: t('office.chip.filesHint', { count: files }), door: page(pageOf(prefix, row, 'files')) }))
  const messages = news.newMessages ?? news.unread
  if (messages > 0) out.push(isNews({ tone: 'info', icon: 'message-circle', words: t('office.chip.new', { count: messages }), hint: chat ? t('office.chip.newChatHint', { count: messages }) : t('office.chip.newHint', { count: messages }), door: talk }))
  if (news.remakeOf) add('neutral', 'undo-2', t('office.chip.remakeOf', { number: news.remakeOf.number }), page(pageOf(prefix, { kind: 'ORDER', id: news.remakeOf.id })), t('office.chip.remakeOfHint'))
  if (news.sentAsText) add('info', 'mail', t('office.chip.sentAsText'), home, t('office.chip.sentAsTextHint'))
  if (news.withDesigner) add('info', 'image', t('office.chip.withDesigner'), talk, chat ? t('office.chip.withDesignerChatHint') : t('office.chip.withDesignerHint'))
  if (news.next === 'CONFIRM') add('info', 'check', t('office.chip.confirm'), windowDoor('confirm', key), t('office.chip.confirmHint'))
  if (news.next === 'PRINT') add('neutral', 'printer', t('office.chip.print'), windowDoor('print', key), t('office.chip.printHint'))
  if (news.next === 'PRINT_AGAIN') add('danger', 'printer', t('office.chip.printAgain'), windowDoor('printAgain', key), t('office.chip.printAgainHint'))
  if (news.design === 'WAITS') add('info', 'hourglass', t('office.chip.designWaits'), home, t('office.chip.designWaitsHint'))
  if (news.design === 'APPROVED') add('success', 'check', t('office.chip.designApproved'), home)
  if (news.design === 'BEFORE') add('warning', 'image', t('office.chip.designBefore'), home, t('office.chip.designBeforeHint'))
  if (news.design === 'BACK') add('warning', 'image', t('office.chip.designBack'), home, t('office.chip.designBackHint'))
  if (news.design === 'CHANGE') add('info', 'image', t('office.chip.designChange'), home)
  const problems = problemsOf(row)
  if (problems > 0) {
    const chip: SheetChip = { tone: 'danger', icon: 'alert-triangle', words: t('office.chip.problems', { count: problems }), door: page(pageOf(prefix, row, 'production')) }
    // A list of problems says them first: behind "+ 1" nobody sees why the order is here.
    if (problemFirst) out.unshift(chip)
    else out.push(chip)
  }
  if (news.next === 'SHIP') add('success', 'truck', t('office.chip.ship'), windowDoor('ship', key))
  if (news.label === 'RECEIVED') add('success', 'check', t('office.chip.labelReceived'), page(pageOf(prefix, row, 'shipments')))
  if (news.label === 'WAITS') add('warning', 'hourglass', t('office.chip.labelWaits'), page(pageOf(prefix, row, 'shipments')))
  // Next round 2026-12-18 (B2): "n to answer" counts every open ask of the order (a rush, a hold … as its page's waits); the window answers
  // the asks on its pieces — with an ask it does not list, the chip opens the order's Changes tab, where every ask is.
  const onPieces = new Set(row.lines.flatMap((line) => line.asks.map((ask) => ask.requestId))).size
  const asksDoor = news.openAsks > onPieces ? page(pageOf(prefix, row, 'changes')) : windowDoor('asks', key)
  if (news.openAsks > 0) add('warning', 'alert-triangle', t('office.chip.toAnswer', { count: news.openAsks }), asksDoor, t('office.chip.toAnswerHint', { count: news.openAsks }))
  if (news.openDetails > 0) add('warning', 'hourglass', t('office.chip.open', { count: news.openDetails }), home, t('office.chip.openHint', { count: news.openDetails }))
  if (news.late) add('danger', 'clock', t('office.chip.late'), home)
  if (news.paymentNotices > 0) add('info', 'banknote', t('office.chip.paid', { count: news.paymentNotices }), page(pageOf(prefix, row, 'money')), t('office.chip.paidHint'))
  return out
}


/** The read's department state as the part's (owb-of-wf2 W5; the portal's adapter maps it the same way). */
const DEPARTMENT_STATE: Readonly<Record<NonNullable<SheetRowRead['departments']>[number]['state'], SheetDepartmentStep['state']>> = Object.freeze({ DONE: 'done', NOW: 'now', TO_COME: 'later' })

/**
 * A read row as the part's order (the office's: an office number on an ORDER, the request's own on a REQUEST — the read decides).
 * owr-a-f15b (F15 W10; prototype sheet.js:97): with the `products` words, each piece line whose kind the read names says its name
 * ("Race suit 1", lib/order-lines/line-label: its place among the row's lines); without them, or a line with no kind, as before.
 */
export function sheetOrderOf(row: SheetRowRead, prefix: string, t: Translate, products?: Translate, uploads = false, mayStep = false /* N16: orders.step */, waits?: Translate /* N14: the words of "N for you" */, problemFirst = false): OrdersSheetOrder {
  const key = orderKeyOf(row)
  const labels = products ? lineLabelsOf(row.lines, products) : null
  const labelOf = (lineId: string): { label?: string } => {
    const label = labels?.get(lineId)
    return label ? { label } : {}
  }
  // owr-s5-f1011 (plan-S2 F10 rows 38, 39, 41): the line's leather select and size file as the read gives them; the paperclip and × for a
  // reader who types the order as a draft's (a Draft or Sent order: orders.manage, the read's editLines DRAFT) and holds files.upload
  // (`uploads`; the server checks both again over the order's customer); every line's picture a door to its mockup (`mockup`).
  const attachSize = uploads && row.kind === 'REQUEST' && row.may.editLines === 'DRAFT'
  // owr-s5-f1011 (F11 row 40): + the line's own place as the read gives it (an ORDER line's; null: no basket — absent: the order's chip).
  const cellsOf = (line: SheetLineRead) => ({ ...(line.leather !== undefined ? { leather: line.leather } : {}), ...(line.sizeFile ? { sizeFile: line.sizeFile } : {}), ...(line.sizeFiles ? { sizeFiles: line.sizeFiles } : {}), ...(attachSize ? { attachSize: true } : {}), mockup: true, ...(line.place !== undefined ? { place: line.place } : {}) })
  return {
    key,
    record: { kind: row.kind, id: row.id, version: row.version },
    number: row.number,
    subject: row.subject,
    customer: { id: row.party.id, code: row.party.code, name: customerNameOf(row.party) }, // owr-s2-37b: the short name (C-name)
    life: row.life,
    wantedFor: row.wantedFor,
    promised: row.promised,
    daysLate: row.daysLate,
    late: lateOfOrder(row),
    where: row.where,
    beingPacked: row.beingPacked,
    partly: row.partly ?? null,
    refused: row.refused === true,
    ours: row.ours === true,
    byHand: row.byHand, // N16: the step shown was set by hand (the Where chip draws the hand chip)
    picture: row.picture,
    pair: sheetPairOf(row.pictures), // owr-s2-40 (D3 a): the first line's front + back, while no picture of its own is chosen
    chips: newsChipsOf(row, prefix, t, waits, problemFirst),
    unread: row.unread, // N15 (Session 3 PR 2): bold on a soft tint
    snippet: row.snippet, // N32: the grey second line under the subject
    pieces: row.pieces,
    may: { open: true, /* a sent order's; an order that waits for our yes again has its chip (news.next) */ confirm: row.kind === 'REQUEST' && row.may.confirm, deleteDraft: row.may.deleteDraft, editLines: row.may.editLines, ...(mayStep && stepRowOpen(row) ? { step: true } : {}) /* N16: Move to a step… in the row's ⋯ */, ...(markRowOpen(row) ? { mark: true } : {}) /* N15: Mark as not read / as read */ },
    lines: row.lines.map((line) => ({ key: lineKeyOf(key, line.id), id: line.id, seq: line.seq, kind: line.kind, product: line.product, text: line.text, material: line.material, sizes: line.sizes, sizeFileId: line.sizeFileId, pieces: line.pieces, own: line.own, asks: line.asks, pair: sheetPairOf(line.pictures), ...labelOf(line.id), ...cellsOf(line) })), // owr-s2-40: + pair · owr-a-f15b: + label · owr-s5-f1011: + leather, sizeFile, attachSize, mockup
    // owb-of-wf2 (W5): the dots after the number — an order's route as the read says it (none: no strip); a request has none yet.
    departments: (row.departments ?? []).map((step) => ({ no: step.no, state: DEPARTMENT_STATE[step.state] })),
  }
}

/** The office's columns, in the design's order. NO price column. */
export const OFFICE_COLUMNS: readonly SheetColumnId[] = Object.freeze(['what', 'customer', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act'])

// ---- filters and the six tiles -----------------------------------------------------------------------------------------------

export type TileId = keyof SheetTiles

/** A tile's own field of the filter bar (N33's `f`): the field and what it asks. */
export type TileAsk = { readonly field: 'promised'; readonly ask: DayAsk } | { readonly field: 'problem'; readonly ask: ChoiceAsk }

/**
 * Video fix PR-1 (O1; the Owner's yes 2026-12-20 — it leaves the prototype's office.js:24 `office|production`): "Late" opens every
 * order past its promise — All with the filter bar's `promised:late` (the API's own `f`, sales/orders/sheet-filter.ts), the same rule
 * as its count (orders.ts lateWhere: an open order whose promise is before today). "In production" hid the late Confirmed and Ready
 * orders and showed the ones on time.
 */
export const LATE_ASK: TileAsk = Object.freeze<TileAsk>({ field: 'promised', ask: Object.freeze<DayAsk>({ kind: 'day', words: ['late'], from: null, to: null }) })

/** "Problems" opens the orders it counted: All with `problem:yes`, the API's one rule for the number and the filter (sales/orders/sheet-filter.ts problemWhere). */
export const PROBLEM_ASK: TileAsk = Object.freeze<TileAsk>({ field: 'problem', ask: Object.freeze<ChoiceAsk>({ kind: 'choice', values: Object.freeze(['yes']) }) })

/**
 * The six tiles (`officeKpis`): each one's tone and the sheet filter it opens. `bar` — the tile's own field of the filter bar, put in beside the
 * tab (Late: All + `promised:late`; Problems: All + `problem:yes`), so a tile opens exactly what it counted. `without` — the tab of a reader who
 * may not use that field (no right to see the work): their number is 0.
 */
export const TILES: ReadonlyArray<{ readonly id: TileId; readonly tone: GridTone; readonly filter: SheetFilter; readonly bar?: TileAsk; readonly without?: SheetFilter }> = Object.freeze([
  { id: 'incoming', tone: 'info', filter: 'incoming' },
  { id: 'waitingForPrint', tone: 'neutral', filter: 'confirmed' },
  { id: 'inProduction', tone: 'warning', filter: 'production' },
  { id: 'problems', tone: 'danger', filter: 'all', bar: PROBLEM_ASK, without: 'production' },
  { id: 'late', tone: 'danger', filter: 'all', bar: LATE_ASK },
  { id: 'readyToShip', tone: 'success', filter: 'ready' },
])

/** What a tile opens for this reader: its tab and its own field of the bar; `seesWork`: they may see the work (workorders.view). */
export const tileDoorOf = (tile: (typeof TILES)[number], seesWork: boolean): { readonly filter: SheetFilter; readonly bar?: TileAsk } =>
  tile.without && !seesWork ? { filter: tile.without } : { filter: tile.filter, ...(tile.bar ? { bar: tile.bar } : {}) }

const FIRST_ON_A_PHONE: ReadonlySet<string> = new Set<TileId>(['problems', 'late'])
/** On a phone the counters are one row that slides: what cannot wait stands first in it, the rest as on a PC. */
export const tilesOnAPhone = <Tile extends { readonly id: string }>(tiles: readonly Tile[]): Tile[] => [...tiles.filter((tile) => FIRST_ON_A_PHONE.has(tile.id)), ...tiles.filter((tile) => !FIRST_ON_A_PHONE.has(tile.id))]

/** The filter bar's term with a tile's own field put in (that field replaced, every other one kept: the tiles count under the bar); a tile without one: the term as it is. */
export const tileTermOf = (f: string, bar: TileAsk | undefined): string => (bar ? withAsk(f, bar.field, bar.ask) : f)

/** The term without a tile's own field again: every other filter stays. */
export const termWithout = (f: string, bar: TileAsk): string => withAsk(f, bar.field, null)

/** The list is asked for the orders with a problem: each row says that first. */
export const asksProblems = (f: string): boolean => f !== '' && tileTermOf(f, PROBLEM_ASK) === f

/** The open problems of an order, as the tile counts it: the questions of its work, and its lines with a basket the floor called about. */
export const problemsOf = (row: Pick<SheetRowRead, 'news' | 'lines'>): number => row.news.problems + row.lines.filter((line) => line.place?.problem === true).length

/** The tiles that are the filter they set, by their tab: Incoming, Waiting for the print, In production, Ready to ship. */
const PRESSES: ReadonlySet<TileId> = new Set<TileId>(['incoming', 'waitingForPrint', 'inProduction', 'readyToShip'])

/**
 * A tile is pressed while its filter is shown: its tab (the four above); a tile with its own field of the bar (Late) while its tab shows
 * and the bar already says that field so (putting it in changes nothing). "Problems" shares In production's tab: never pressed.
 */
export function tilePressed(tile: (typeof TILES)[number], filter: SheetFilter, bar: string): boolean {
  if (tile.bar) return filter === tile.filter && tileTermOf(bar, tile.bar) === bar
  return PRESSES.has(tile.id) && filter === tile.filter
}

/**
 * owb-of-wf2 (walk fix W1, W2; prototype office.js O_FILTERS + portal.js filterTabs): the design's 8 tabs — All · Drafts · Incoming ·
 * Confirmed · In production · Ready to ship · Shipped · Delivered — each with its count, also 0. A tab's number is what the list under it
 * draws: All counts the withdrawn orders only while they are drawn (`withdrawn`: the List, or the Sheet with its chip pressed); the chip has
 * their own number.
 * No count before the first read (never a made-up 0).
 */
export function filtersOf(counts: SheetCounts | null, t: Translate, withdrawn = false): Array<{ id: SheetFilter; words: string; count?: number | null; tone?: SheetTabTone }> {
  return SHEET_FILTERS.map((id) => {
    const words = t(`office.filter.${id}`)
    if (!counts) return { id, words, count: null }
    const count = id === 'all' && withdrawn ? counts.all + counts.withdrawn : counts[id]
    const tone = FILTER_TONE[id]
    return tone ? { id, words, count, tone } : { id, words, count }
  })
}

/** owb-of-lm1 (LOOK MATCH, prototype office.js O_FILTERS): each tab's count chip tone. */
export const FILTER_TONE: Readonly<Partial<Record<SheetFilter, SheetTabTone>>> = Object.freeze({ drafts: 'slate', incoming: 'blue', confirmed: 'emerald', production: 'orange', ready: 'emerald', shipped: 'slate', delivered: 'emerald' })

/** The tiles as the sheet draws them: a press hands over the tile's tab and its own field of the bar (`tileDoorOf`). Without the counts yet: no number. */
export function tilesOf(tiles: SheetTiles | null, t: Translate, onPick: (filter: SheetFilter, bar?: TileAsk) => void, seesWork = false): Array<{ id: string; words: string; count: number | null; tone: GridTone; onPick(): void }> {
  return TILES.map((tile) => {
    const door = tileDoorOf(tile, seesWork)
    return { id: tile.id, words: t(`office.tile.${tile.id}`), count: tiles?.[tile.id] ?? null, tone: tile.tone, onPick: () => onPick(door.filter, door.bar) }
  })
}

// ---- the bulk acts' plans: each skips what it cannot do and says how many ---------------------------------------------------------

/** A text order: the customer sent words, no product is picked yet (design § 5g). */
export const isTextOrder = (row: Pick<SheetRowRead, 'news'>): boolean => row.news.sentAsText

/** A Sent order that holds (A-5: Confirm needs a product on every line; a customer on hold waits). */
export const holdsConfirm = (row: Pick<SheetRowRead, 'lines' | 'customerOnHold'>): boolean => row.customerOnHold || row.lines.some((line) => line.product === null)

/** Confirm N: the Sent orders the person may confirm; text orders and the ones that hold are skipped and counted. */
export function confirmPlanOf(rows: readonly SheetRowRead[], keys: readonly string[]): { readonly go: SheetRowRead[]; readonly text: number; readonly held: number; readonly other: number } {
  const picked = rows.filter((row) => keys.includes(orderKeyOf(row)))
  const go: SheetRowRead[] = []
  let text = 0
  let held = 0
  let other = 0
  for (const row of picked) {
    if (row.kind !== 'REQUEST' || row.life !== 'SENT' || !row.may.confirm) other++
    else if (isTextOrder(row)) text++
    else if (holdsConfirm(row)) held++
    else go.push(row)
  }
  return { go, text, held, other }
}

/** Restrict: confirmed orders (a SalesOrder) not restricted yet. */
export function restrictPlanOf(rows: readonly SheetRowRead[], keys: readonly string[]): { readonly go: SheetRowRead[]; readonly other: number } {
  const picked = rows.filter((row) => keys.includes(orderKeyOf(row)))
  // owr-s2-fl4 (full list row 10, the Owner's yes 2026-12-02; prototype sheet.js:152 / core.js:645 — any stage): a Draft or Sent REQUEST
  // row too (POST /sales/order-requests/:id/restrict, carried at Confirm); never one already restricted, withdrawn or decided.
  const go = picked.filter((row) => !row.restricted && (row.kind === 'ORDER' ? row.life !== 'WITHDRAWN' : row.life === 'DRAFT' || row.life === 'SENT'))
  return { go, other: picked.length - go.length }
}

/** Export: the selected orders as a spreadsheet file (CSV), the order's words only — never a price. */
export function csvOf(rows: readonly SheetRowRead[], keys: readonly string[], t: Translate, lifeWords: (row: SheetRowRead) => string): string {
  const cell = (value: string | number | null): string => {
    const text = value === null ? '' : String(value)
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const head = ['number', 'subject', 'customer', 'state', 'wanted', 'promised', 'lines', 'pieces'].map((column) => cell(t(`office.export.${column}`)))
  const body = rows.filter((row) => keys.includes(orderKeyOf(row))).map((row) => [row.number, row.subject, row.party.name, lifeWords(row), row.wantedFor, row.promised, row.lines.length, row.pieces].map(cell).join(','))
  return [head.join(','), ...body].join('\n')
}

// ---- typing (L2): where a typed cell goes ----------------------------------------------------------------------------------------

/** Sizes as typed → pieces by size: owr-s2-3 moved the ONE reading into the shared part (lib/orders-sheet/rows.ts); re-exported here. */
export { sizesFromText }
export { customerNameOf }

export type CommitRoute =
  | { readonly kind: 'header'; readonly requestId: string; readonly body: { readonly subject: string | null } | { readonly requestedDate: string | null } }
  | { readonly kind: 'line'; readonly requestId: string; readonly lineId: string; readonly body: { readonly sizes: Array<{ size: string; quantity: number }> } }
  | { readonly kind: 'customLine'; readonly requestId: string; readonly lineId: string; readonly body: { readonly description: string | null } | { readonly colourText: string | null } | { readonly quantity: number } | { readonly sizes: Array<{ size: string; quantity: number }> } | { readonly styleId: string } /* owr-s1-f4a */ }
  /** owr-s5-f1011 (row 38): a leather picked in the line's select (null: Not decided yet), among the leathers the read gave. */
  | { readonly kind: 'leather'; readonly requestId: string; readonly lineId: string; readonly catalogue: boolean; readonly options: readonly string[]; readonly picked: string | null }
  | { readonly kind: 'review'; readonly orderId: string; readonly lineId: string; readonly sizes: Readonly<Record<string, number>> }
  | { readonly kind: 'refused'; readonly why: 'readOnly' | 'sizes' | 'catalogueMaterial' | 'cataloguePieces' | 'catalogueProduct' }

/**
 * L2 per row kind: a DRAFT saves in place (the subject and the wanted day; a catalogue line's sizes; a described or custom line's
 * words, material, pieces and sizes — a catalogue line's colour and pieces are the order page's; owr-s5-f1011: a line's leather, picked); owb-of-wf5 (the Owner 2026-11-30
 * "Follow the design": prototype core.js:496 canEditOrder, sheet.js `can`) a SENT order the same, for the office with orders.manage
 * (the server's `may.editLines` DRAFT; was: read only, "Confirm it first"); a CONFIRMED order (AMEND) stages ONE change of a line's
 * sizes for the Review and save window; later, or without the right: read only.
 */
export function commitRouteOf(row: SheetRowRead, line: SheetLineRead | null, column: SheetColumnId, value: string): CommitRoute {
  const mode = row.may.editLines
  if (mode === 'DRAFT' && row.kind === 'REQUEST') {
    if (!line) {
      if (column === 'what') return { kind: 'header', requestId: row.id, body: { subject: value.trim() === '' ? null : value.trim() } }
      if (column === 'wanted') return { kind: 'header', requestId: row.id, body: { requestedDate: value === '' ? null : value } }
      return { kind: 'refused', why: 'readOnly' }
    }
    if (column === 'sizes') {
      const sizes = sizesFromText(value)
      if (sizes === null) return { kind: 'refused', why: 'sizes' }
      return line.kind === 'CATALOGUE' ? { kind: 'line', requestId: row.id, lineId: line.id, body: { sizes } } : { kind: 'customLine', requestId: row.id, lineId: line.id, body: { sizes } }
    }
    // owr-s5-f1011 (plan-S2 F10 row 38, the lead's Q1; prototype sheet.js:98 + :117): a line WITH a leather list — its material cell is the
    // select: a leather of the list, or '' = Not decided yet, written as the line's Material choice; words not in the list (the select's
    // "Other…", the lead's addition) are a custom line's colour words, as before; a catalogue line takes a listed leather only. A line
    // WITHOUT a list keeps today's rule (below): a custom line's free colour words, a catalogue line refused.
    if (column === 'material' && line.leather) {
      const picked = value.trim()
      if (picked === '' || line.leather.options.includes(picked)) return { kind: 'leather', requestId: row.id, lineId: line.id, catalogue: line.kind === 'CATALOGUE', options: line.leather.options, picked: picked === '' ? null : picked }
      if (line.kind === 'CATALOGUE') return { kind: 'refused', why: 'readOnly' }
      return { kind: 'customLine', requestId: row.id, lineId: line.id, body: { colourText: picked } }
    }
    if (line.kind === 'CATALOGUE') return { kind: 'refused', why: column === 'material' ? 'catalogueMaterial' : column === 'pieces' ? 'cataloguePieces' : 'catalogueProduct' }
    // owr-s1-f4a (F4 row 10; prototype sheet.js:118): a product picked in the cell (the office's text order) — the line takes that style
    // through the custom line's own change (a Sent line too: SENT_LINE_CHANGED); its colour is decided later (Confirm, Lines).
    const picked = pickedStyleOf(value)
    if (column === 'what' && picked !== null) return { kind: 'customLine', requestId: row.id, lineId: line.id, body: { styleId: picked } }
    if (column === 'what') return { kind: 'customLine', requestId: row.id, lineId: line.id, body: { description: value.trim() === '' ? null : value.trim() } }
    if (column === 'material') return { kind: 'customLine', requestId: row.id, lineId: line.id, body: { colourText: value.trim() === '' ? null : value.trim() } }
    if (column === 'pieces') return { kind: 'customLine', requestId: row.id, lineId: line.id, body: { quantity: Number(value) } }
    return { kind: 'refused', why: 'readOnly' }
  }
  if (mode === 'AMEND' && row.kind === 'ORDER' && line && column === 'sizes') {
    const sizes = sizesFromText(value)
    if (sizes === null || sizes.length === 0) return { kind: 'refused', why: 'sizes' }
    return { kind: 'review', orderId: row.id, lineId: line.id, sizes: Object.fromEntries(sizes.map((entry) => [entry.size, entry.quantity])) }
  }
  return { kind: 'refused', why: 'readOnly' }
}

// ---- owr-s5-f1011 (plan-S2 F10 row 38): the line's Material choice after a leather is picked ----------------------------------------
/**
 * The line's choices with its Material choice set to the leathers and the one picked (null: Not decided yet) — the line's own material
 * choice (its topic kept) replaced, else a new MATERIAL_TOPIC choice after the others. A choice holds at most six options (CHOICE_LIMITS):
 * more keep the picked one (as the Add a line window, record/add-line.ts materialChoiceOf). `choices` replaces the line's WHOLE list on the
 * server, so the caller reads the line's choices first.
 */
export function leatherChoicesOf(choices: readonly DraftChoice[] | null | undefined, options: readonly string[], picked: string | null): DraftChoice[] {
  const all = choices ?? []
  const at = all.findIndex((choice) => isMaterialTopic(choice.topic))
  const names = [...new Set(options.map((name) => name.trim()).filter((name) => name !== ''))]
  const max = CHOICE_LIMITS.optionsMax
  const kept = names.length <= max ? names : picked !== null ? [...names.filter((name) => name !== picked).slice(0, max - 1), picked] : names.slice(0, max)
  const choice: DraftChoice = { topic: at >= 0 ? all[at]!.topic : MATERIAL_TOPIC, options: kept, picked }
  return at >= 0 ? all.map((entry, index) => (index === at ? choice : entry)) : [...all, choice]
}

/** The row after a leather was saved: the line's select picks it and its material says the saved words (the next read brings the server's). */
export function patchLeather(row: SheetRowRead, lineId: string, picked: string | null, material: string | null, version: number): SheetRowRead {
  return { ...row, version, lines: row.lines.map((line) => (line.id === lineId ? { ...line, material, ...(line.leather ? { leather: { ...line.leather, picked } } : {}) } : line)) }
}
// ---- end owr-s5-f1011

// ---- owr-s1-f4a (F4 row 10; prototype sheet.js:97, :118 + core.js:696 sheetSetLine): the product cell of a text order's line --------
/** The value of a product picked in the cell: `style:<id>`. */
export const STYLE_PICK = 'style:'
/** The style a cell's value picks (null: typed words, or nothing picked). */
export function pickedStyleOf(value: string): string | null {
  return value.startsWith(STYLE_PICK) && value.length > STYLE_PICK.length ? value.slice(STYLE_PICK.length) : null
}

/** A product the office may pick for a customer's line (the draft page's list: its code and name). */
export interface PickableStyle {
  readonly id: string
  readonly code: string
  readonly name: string
}

/**
 * The product list of a line's product cell on the office sheet: only a line of a Draft or Sent request the office may type in (the
 * server's `may.editLines` DRAFT) that is not a catalogue line — its text (or the product picked before) stays until a pick. The list =
 * the customer's styles as the draft page and the Confirm window read them (inquiries mapStylesOf: the customer's own and the range).
 */
export function productPickOf(row: SheetRowRead | null, line: SheetLineRead | null, styles: readonly PickableStyle[] | null, placeholder: string): { readonly options: { value: string; label: string }[]; readonly placeholder: string } | null {
  if (!row || !line || styles === null || row.kind !== 'REQUEST' || row.may.editLines !== 'DRAFT' || line.kind === 'CATALOGUE') return null
  return { options: styles.map((style) => ({ value: `${STYLE_PICK}${style.id}`, label: style.name.trim() ? `${style.code} · ${style.name.trim()}` : style.code })), placeholder }
}

/** The line's product after a pick, as the saved request says it (its custom line's style); null: none. */
export function pickedProductOf(record: { readonly request: { readonly customLines?: ReadonlyArray<{ readonly id: string; readonly style: { readonly id: string; readonly code: string; readonly name: string } | null }> } }, lineId: string): SheetLineRead['product'] {
  const style = (record.request.customLines ?? []).find((entry) => entry.id === lineId)?.style ?? null
  return style ? { styleId: style.id, code: style.code, name: style.name } : null
}
// ---- end owr-s1-f4a

/** The row and line a commit names (by the part's keys). */
export function rowOfKey(rows: readonly SheetRowRead[], orderKey: string, lineKey: string | null): { readonly row: SheetRowRead; readonly line: SheetLineRead | null } | null {
  const row = rows.find((entry) => orderKeyOf(entry) === orderKey)
  if (!row) return null
  if (lineKey === null) return { row, line: null }
  const line = row.lines.find((entry) => lineKeyOf(orderKey, entry.id) === lineKey)
  return line ? { row, line } : null
}

/** A saved draft cell, put in place on the row as read (rows never jump; the next read brings the server's own words). */
export function patchRow(row: SheetRowRead, lineId: string | null, column: SheetColumnId, value: string, version: number): SheetRowRead {
  if (lineId === null) {
    if (column === 'what') return { ...row, version, subject: value.trim() === '' ? null : value.trim() }
    if (column === 'wanted') return { ...row, version, wantedFor: value === '' ? null : value }
    return { ...row, version }
  }
  const lines = row.lines.map((line) => {
    if (line.id !== lineId) return line
    if (column === 'what') return { ...line, text: value.trim() === '' ? null : value.trim() }
    if (column === 'material') return { ...line, material: value.trim() === '' ? null : value.trim() }
    if (column === 'pieces') return { ...line, pieces: Number(value) }
    if (column === 'sizes') {
      const sizes = sizesFromText(value) ?? []
      const pieces = sizes.reduce((sum, entry) => sum + entry.quantity, 0)
      return { ...line, sizes: value.trim() === '' ? null : value.trim(), pieces: pieces > 0 ? pieces : line.pieces }
    }
    return line
  })
  return { ...row, version, lines, pieces: lines.reduce((sum, line) => sum + line.pieces, 0) }
}

/** owr-s2-26: the lives the designer act takes on an ORDER row (prototype sheet.js:150: an order before production). */
const DESIGNER_LIVES: ReadonlySet<SheetRowRead['life']> = new Set(['SENT', 'CONFIRMED'])
/** owr-s2-fl2 (full list row 7): and on a REQUEST row — a Draft or Sent order (the route takes `requestIds` too). */
const REQUEST_DESIGNER_LIVES: ReadonlySet<SheetRowRead['life']> = new Set(['DRAFT', 'SENT'])

/**
 * owb-of4 extra step — Give to the designer: confirmed orders (a SalesOrder: the route takes order ids) that are not withdrawn and not
 * with the designer already; the others are skipped and counted; at most 100 at once.
 * owr-s2-26 (look round 3, C-O6; prototype sheet.js:150 `bulkDesign`: `['draft', 'sent', 'confirmed'].includes(o.life) && !o.design`):
 * only an order before production — Sent (an order waiting for our yes) or Confirmed; one in production, ready, shipped or delivered is
 * skipped and counted (a Shipped order ticked alone holds the act, greyed, with why).
 * owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02): a Draft or Sent REQUEST goes too (the route takes `requestIds`), as the design.
 */
export function designerPlanOf(rows: readonly SheetRowRead[], keys: readonly string[], max = 100): { readonly go: SheetRowRead[]; readonly already: number; readonly other: number; readonly tooMany: boolean } {
  const picked = rows.filter((row) => keys.includes(orderKeyOf(row)))
  const go: SheetRowRead[] = []
  let already = 0
  let other = 0
  for (const row of picked) {
    if (!(row.kind === 'ORDER' ? DESIGNER_LIVES : REQUEST_DESIGNER_LIVES).has(row.life)) other++
    else if (row.news.withDesigner) already++
    else go.push(row)
  }
  return { go, already, other, tooMany: go.length > max }
}
