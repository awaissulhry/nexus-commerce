'use client'

import { stepRowsPlanOf } from './step-rows' // N16 (Session 3): the rows Move N to a step… takes
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { Tone } from '@nexus/ui/primitives'
import { useToast } from '@nexus/ui/components'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { companyPrefix } from '../../../../../lib/session/session'
import { useLocale, useReader, useT } from '../../../../../lib/i18n/provider' // owr-a-f15b: + useLocale, useReader
import { kindWordsFor } from '../../../../../lib/order-lines/line-label' // owr-a-f15b (W10): a piece's name
import { isApiError } from '../../../../../lib/api/errors'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import type { Translate } from '../../../../../lib/i18n/messages'
import type { OrdersSheetLine, OrdersSheetOrder, SeenCommit, SheetColumnId, SheetCommitAnswer, SheetProductPick } from '../../../../../lib/orders-sheet/model'
import { lastChangeOf, lineFileOf, markPlanOf, parseTarget, saysOf } from '../../../../../lib/orders-sheet/rows'
import { pictureReader } from '../../../../../lib/record-picture/api'
import type { SheetPictures } from '../../../../../lib/orders-sheet/pictures'
import { useCoalesced, useLive, downloadText, type LiveState } from '../../hooks'
import { listTouches, partyFromAddress } from '../../model'
import { officeDraftPort } from '../../draft/api'
// owb-of4 (lead): bulk Confirm walks THE Confirm window (owb-of5 ConfirmOrderWindow) one order at a time — the run is Incoming's own.
import { afterConfirmed, confirmRunOf, receiptOf, receiptSays, type CatalogueConfirmed, type ConfirmRun } from '../../../inquiries/catalogue-facts'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { officeBar, type SheetAddress } from './filter-bar' // N33
import { termOfAddress } from '../../../../../list-frame/filters/model' // N33
import { isSheetFilter, readSheet, restrictOrder, type SheetCounts, type SheetFilter, type SheetRowRead, type SheetTiles } from './api'
import { restrictRequest } from '../../draft/api' // owr-s2-fl4 (full list row 10): Restrict on the floor of a Draft / Sent order
import { SHEET_CELL_PARAM } from './sheet-link' // owr-s1-f4b
import { newOrderWindowOf } from './new-order' // FR-11 (R2 #6): `?new=1&party=` opens New order with that customer chosen
import { asksProblems, termWithout, tileTermOf, type TileAsk } from './map' // video fix PR-1 (O1): the Late tile's field of the bar
import { NS, addLinePageOf, commitRouteOf, confirmPlanOf, csvOf, designerPlanOf, focusLineOf, orderKeyOf, pageOf, patchRow, pickedProductOf, pickedStyleOf, productPickOf, restrictPlanOf, rowOfKey, sheetOrderOf } from './map'
import { findEveryStyle, type StyleOption } from '../../../inquiries/api' // owr-s1-f4a: the products a text line may take (the draft page's list)
import { mapStylesOf } from '../../../inquiries/catalogue-model'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { notRead, openAgain, ownRows, ownWrites, restrictAll, withRowsOf } from './after-press'
import { inTurns } from '../../../../../lib/typed-cell/model'
import { runGiveDesigner } from './give-designer' // owr-s2-38 step 2 (W-14c): ONE designer → given at once, no window
// owr-s5-f1011 (plan-S2 F10 rows 38, 39, 41): the leather write, the size file (attach, open, take out), the line's mockup.
import { leatherChoicesOf, lineKeyParts, patchLeather } from './map'
import { stepRowOpen } from './map' // N16 (Session 3)
import { markRowOpen, withPictures } from './map' // N15, N9 (Session 3 PR 2)
import { waitsWordsFor } from '../../../../../lib/order-waits/words' // N14
import { MARK_MANY_MAX, markOrder, markOrders } from '../../../../../lib/order-seen/api' // N15
import { rememberNewOrders } from '../../../../../lib/order-seen/new-orders' // N15
import { pictureSetSeen } from '../../../../../lib/record-picture/changed' // N9
import { attachSizeFile } from './size-file'
import { previewLink } from '../../../../../record-panels/files/api'
import { browserAddress } from '../../../../../lib/api/browser-address'
import { StoreError } from '../../../../../record-panels/store'
import { sheetMaterialWords } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { useChatPanel } from '../../../../../lib/record-frame/chat-panel' // owr-s5-f1011 (row 43): the office's ONE chat panel
import { deskChatOf } from '../../../../home/design-desk/model' // owr-s5-f1011 (row 43): the record a chat opens at (the design desk's rule)
import { pageDayOf } from '../../../../../lib/i18n/clock'
import { useUpdates } from '../../../../../shell/live/use-updates'

/**
 * owb-of3 steps 3–4 — the office Orders sheet's state: its read (`GET /sales/orders/sheet`, the filter and the search in the address:
 * `?life=`, `?q=`), live changes behind "N updates · Show" (rows never jump; the changed rows flash after Show), every typed cell
 * routed by L2 (a draft saves in place through today's office draft routes; a confirmed order's sizes open Review and save), every
 * door the part hands back, and the bulk acts (each skips what it cannot do and says how many). No price anywhere.
 * owb-of-wf2 (walk fix, the design's Sales › Orders): two views — the Sheet and the List (`?view=list`) — over the ONE read; every
 * tab's count (`counts`); the Withdrawn chip (`?withdrawn=1`) adds the withdrawn orders under All in the Sheet (the List shows them
 * under All always, as the design's List).
 */

/** owb-of-wf2 (W3): the design's two views of Sales › Orders. */
export type OfficeView = 'sheet' | 'list'
export const viewFromAddress = (params: { get(name: string): string | null } | null): OfficeView => (params?.get('view') === 'list' ? 'list' : 'sheet')

export type OfficeWindowState =
  | { readonly kind: 'pick'; readonly seed: { readonly column: SheetColumnId; readonly value: string }; readonly party?: string | null; readonly product?: string } /* FR-11: the door's customer, chosen */
  | { readonly kind: 'delete'; readonly rows: readonly SheetRowRead[] }
  | { readonly kind: 'asks'; readonly row: SheetRowRead }
  | { readonly kind: 'review'; readonly row: SheetRowRead; readonly lineId: string; readonly sizes: Readonly<Record<string, number>> }
  | { readonly kind: 'picture'; readonly row: SheetRowRead }
  | { readonly kind: 'print' | 'printAgain' | 'ship'; readonly orderId: string }
  | { readonly kind: 'designer'; readonly rows: readonly SheetRowRead[]; readonly skipped: number } /* owb-of4: Give to the designer */
  | { readonly kind: 'mockup'; readonly orderKey: string; readonly orderId: string; readonly lineId: string } /* owr-s5-f1011 (row 41) */
  | { readonly kind: 'step'; readonly rows: readonly SheetRowRead[]; readonly stays?: { readonly other: number; readonly later: number } } /* N16 (Session 3): Move N to a step… (+ how many ticked rows stay) */

export interface OfficeSheetModel {
  /** owr-s1-f4b (F4; P sheetGo): the sheet row key of the line "Open the sheet" named (its product cell takes the cursor); null: none. */
  readonly focusLine: string | null
  readonly prefix: string
  readonly companyId: string
  readonly manage: boolean
  readonly filter: SheetFilter
  readonly q: string
  /** N33: what the filter bar shows (the tab and the customer of the address read into it). */
  readonly bar: string
  /** owb-of-wf2: the Sheet or the List; the withdrawn orders shown under All (the Sheet's chip pressed, or the List). */
  readonly view: OfficeView
  readonly withdrawnShown: boolean
  readonly rows: readonly SheetRowRead[] | null
  readonly orders: readonly OrdersSheetOrder[]
  readonly tiles: SheetTiles | null
  /** owb-of-wf2 (W2): every filter's count (null before the first read). */
  readonly counts: SheetCounts | null
  readonly more: boolean
  readonly loading: boolean
  readonly problem: string | null
  readonly live: LiveState
  readonly updates: number
  readonly lastChange: string | null
  readonly flashKeys: readonly string[]
  readonly window: OfficeWindowState | null
  /** THE Confirm window open now (bulk Confirm's run: its first order; `left` = orders still to confirm, this one included), or null. */
  readonly confirmWindow: { readonly requestId: string; readonly left: number } | null
  readonly pictures: SheetPictures
}

export interface OfficeSheetActions {
  /** A tab, or a tile (video fix PR-1, O1: with its own field of the filter bar — Late: All + `promised:late`). */
  onFilter(filter: SheetFilter, bar?: TileAsk): void
  /** A counter that is pressed lets go: its own field of the bar goes out (Late, Problems), or its tab gives way to All. */
  onFilterOff(bar?: TileAsk): void
  onSearch(q: string): void
  /** N33: the filter bar changed ('' : cleared). */
  onBar(term: string): void
  onMore(): void
  onShowUpdates(): void
  onCommit(commit: SeenCommit): Promise<SheetCommitAnswer>
  onOpen(target: string): void
  onNewOrder(seed: { column: SheetColumnId; value: string }): Promise<void>
  /** owb-of-wf2 (W3): Sheet | List. */
  onView(view: OfficeView): void
  /** owb-of-wf2 (W1): the Withdrawn chip — the withdrawn orders under All, or not. */
  onWithdrawn(shown: boolean): void
  onCloseWindow(): void
  /** A window did its work: the sheet reads again and says what happened (words already in the person's language). */
  onDone(words: string | null, tone?: Tone, made?: string): void
  /** THE Confirm window confirmed its order: the run's next order comes, or the run ends and says what it did. */
  onConfirmed(): void
  /** The Undo of a confirm was answered: the list reads again. */
  onUndone(): void
  /** THE Confirm window closed (after a confirm: nothing; else the run stops and leaves the rest for later). */
  onConfirmClose(): void
  /** owr-s1-f4a (F4 row 10): a line's product list (a text order's line on a Draft or Sent request); null: the cell types as before. */
  productPick(line: OrdersSheetLine, order: OrdersSheetOrder): SheetProductPick | null
  /** owr-s5-f1011 (row 39): a size file picked with a line's paperclip — attached to that line, then the sheet reads again. */
  onSizeFile(lineKey: string, file: File): void
  /** owr-s5-f1011 (row 41): the mockup window found no page it may show — the order's own page opens instead. */
  onMockupFallback(orderKey: string): void
  /** owr-s2-15 (C-O6): `countOf` — how many of the selected the act takes (the band says "· n"; none: held, greyed, with why). */
  readonly bulk: ReadonlyArray<{ id: string; words: string; icon: string; primary?: boolean; run(keys: readonly string[]): void; countOf?(keys: readonly string[]): number }>
}

/** A refused write in the person's words (never the API's English). */
export function refusalWordsOf(error: unknown, t: Translate): string {
  if (isApiError(error)) {
    if (error.kind === 'conflict') return t('office.refused.stale')
    if (error.kind === 'forbidden') return t('office.refused.forbidden')
    if (error.kind === 'not_found') return t('office.refused.gone')
    if (error.kind === 'invalid') return t('office.refused.invalid')
    if (error.kind === 'unavailable') return t('office.refused.offline')
  }
  return t('office.refused.failed')
}

/** The orders a window worked on. */
const idsOfWindow = (window: OfficeWindowState | null): readonly string[] =>
  window === null || window.kind === 'pick' ? [] : 'rows' in window ? window.rows.map((row) => row.id) : 'row' in window ? [window.row.id] : [window.orderId]

/** Windows that change an order and leave it in the list: its row is read again where it stands, so that nobody loses their place in a long list. */
const IN_PLACE: ReadonlySet<OfficeWindowState['kind']> = new Set(['designer', 'picture', 'asks', 'review'])

/** What was refused or left out is read before it goes. */
const SAID_LONG_MS = 10_000

/** The live events that touch the sheet: an order's, a request's (draft, sent, accepted …), a customer's ask. */
export const sheetTouches = (change: { type: string }): boolean => listTouches(change) || change.type.startsWith('portal_order_request.') || change.type.startsWith('order_change_request.') || change.type.startsWith('order_line_ask.')

/** After "Show": the rows that are new or changed since the last read (they flash once). */
export function changedKeysOf(before: readonly SheetRowRead[] | null, after: readonly SheetRowRead[]): string[] {
  if (!before) return []
  const known = new Map(before.map((row) => [orderKeyOf(row), row.version]))
  return after.filter((row) => known.get(orderKeyOf(row)) !== row.version).map(orderKeyOf)
}

const PAGE = 50
/** The most rows one sheet read answers (the server's SHEET_LIMIT). */
const SHEET_READ_MAX = 100

export function useOfficeSheet(): { model: OfficeSheetModel; actions: OfficeSheetActions } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const params = useSearchParams()
  const t = useT(NS)
  const locale = useLocale() // owr-a-f15b (W10)
  const reader = useReader() // owr-a-f15b (W10)
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? session.companies[0]?.id ?? ''
  const manage = session.permissions.includes('orders.manage')
  const mayStep = session.permissions.includes('orders.step') // N16 (Session 3; D4): Move N to a step…
  const o = useT('orders') // N16: the step window's words
  const asked = params?.get('life') ?? null
  const filter: SheetFilter = isSheetFilter(asked) ? asked : 'all'
  const q = params?.get('q') ?? ''
  const view = viewFromAddress(params)
  const chip = params?.get('withdrawn') === '1'
  // The List shows the withdrawn orders under All always (the design's List); the Sheet only while its chip is pressed.
  const withdrawn = view === 'list' || chip
  // B-TH-201: one customer's orders (`?party=<id>`, Sales › Reports' drill) — the read's own party filter.
  const partyId = partyFromAddress(params)
  const f = termOfAddress(params) // N33

  const [rows, setRows] = useState<readonly SheetRowRead[] | null>(null)
  const [tiles, setTiles] = useState<SheetTiles | null>(null)
  const [counts, setCounts] = useState<SheetCounts | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [lastChange, setLastChange] = useState<string | null>(null)
  const [flashKeys, setFlashKeys] = useState<readonly string[]>([])
  // What an act did is said at the foot of the page, where every message stands: never a line over the list, which moved the rows and stood out of
  // sight when the person had scrolled. What was refused or left out stands long enough to be read.
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const say = useCallback((words: string, tone: Tone = 'success') => toast(words, tone, tone === 'success' ? undefined : { duration: SAID_LONG_MS }), [toast])
  // `?new=1` (a door from another page): New order opens at once, for a person who may; FR-11 (R2 #6): `&party=<id>` with that customer chosen
  // (./new-order.ts: read only — the draft is made when the person presses "Start the order", never on load).
  const [shown, setShown] = useState<OfficeWindowState | null>(() => newOrderWindowOf(params, manage))
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const ordersRef = useRef<readonly OrdersSheetOrder[]>([]) // N15: the bulk marks count the rows as they are drawn
  const readId = useRef(0)

  const load = useCallback(
    async (more: string | null = null) => {
      const id = ++readId.current
      setLoading(true)
      try {
        const answer = await readSheet(api, { life: filter, q, partyId, cursor: more, limit: PAGE, withdrawn, f })
        if (id !== readId.current) return
        const before = rowsRef.current
        rememberNewOrders(answer.rows.map((row) => ({ id: row.id, isNew: row.news.newOrder === true }))) // N15: the order's message card says "New"
        setRows((current) => (more ? [...(current ?? []), ...answer.rows] : answer.rows))
        setTiles(answer.tiles)
        setCounts(answer.counts)
        setCursor(answer.nextCursor)
        setProblem(null)
        setUpdates(0)
        if (!more) {
          const changed = changedKeysOf(before, answer.rows)
          setFlashKeys(changed)
        }
      } catch (error) {
        if (id !== readId.current) return
        setProblem(refusalWordsOf(error, t))
      } finally {
        if (id === readId.current) setLoading(false)
      }
    },
    [api, filter, q, partyId, withdrawn, f, t],
  )
  useEffect(() => {
    setRows(null)
    void load(null)
  }, [load])
  // A flash is said once.
  useEffect(() => {
    if (flashKeys.length === 0) return
    const timer = setTimeout(() => setFlashKeys([]), 2000)
    return () => clearTimeout(timer)
  }, [flashKeys])

  // Live: a change waits behind "N updates · Show" (rows never move under the person); the tiles' counts follow at once.
  const recount = useCoalesced(() => {
    readSheet(api, { life: filter, q, partyId, cursor: null, limit: 1, withdrawn, f })
      .then((answer) => {
        setTiles(answer.tiles)
        setCounts(answer.counts)
      })
      .catch(() => undefined)
  }, 800)
  // N9 (Session 3 PR 2; contract § 9.4): another picture of an order — its row's pictures read again in place; nothing waits behind "Show".
  const rereadPictures = useCoalesced(() => {
    const shown = rowsRef.current?.length ?? 0
    if (shown === 0) return
    readSheet(api, { life: filter, q, partyId, cursor: null, limit: Math.min(Math.max(shown, 1), SHEET_READ_MAX), withdrawn, f })
      .then((answer) => setRows((current) => (current ? withPictures(current, answer.rows) : current)))
      .catch(() => undefined)
  }, 400)
  const mine = useRef(ownWrites())
  // Which rows to read again, kept from the moment they were asked for: a read that comes late still knows them. A row that the read does not bring
  // waits behind "Show" as any other change does, so that nothing changes unseen.
  const again = useRef(new Set<string>())
  const readAgain = useCoalesced(() => {
    const ids = again.current
    again.current = new Set()
    const shown = rowsRef.current?.length ?? 0
    if (shown === 0 || ids.size === 0) return
    readSheet(api, { life: filter, q, partyId, cursor: null, limit: Math.min(Math.max(shown, 1), SHEET_READ_MAX), withdrawn, f })
      .then((answer) => {
        const missing = notRead(rowsRef.current ?? [], answer.rows, ids)
        setRows((current) => (current ? withRowsOf(current, answer.rows, ids) : current))
        if (missing > 0) setUpdates((count) => count + missing)
      })
      .catch(() => setUpdates((count) => count + 1))
  }, 400)
  const rereadRows = useCallback(
    (ids: readonly string[]) => {
      for (const id of ids) again.current.add(id)
      readAgain()
    },
    [readAgain],
  )
  const live = useLive(
    (change) => {
      if (pictureSetSeen('office', change)) return rereadPictures()
      if (!sheetTouches(change)) return
      setLastChange(new Date().toISOString())
      recount()
      // What this person just did here is no news to them: their row is read again where it stands, and nothing waits behind "Show".
      const own = mine.current.of(change)
      if (own.length > 0) return rereadRows(own)
      news(change)
    },
    () => news({}),
  )

  const address = useMemo<SheetAddress>(() => ({ f, life: filter, party: partyId }), [f, filter, partyId]) // N33
  const go = useCallback(
    (next: { q?: string; view?: OfficeView; withdrawn?: boolean } & Partial<SheetAddress>) => {
      const search = new URLSearchParams()
      const { life, party, f: term } = { ...address, ...next }
      const words = next.q ?? q
      const shownView = next.view ?? view
      if (life !== 'all') search.set('life', life)
      if (words.trim()) search.set('q', words.trim())
      if (party) search.set('party', party)
      if (term) search.set('f', term)
      if (shownView === 'list') search.set('view', 'list')
      if (next.withdrawn ?? chip) search.set('withdrawn', '1')
      const tail = search.toString()
      router.replace(`${prefix}/sales/orders${tail ? `?${tail}` : ''}`)
    },
    [router, prefix, address, q, view, chip],
  )

  // ---- typing (L2) -------------------------------------------------------------------------------------------------------------
  const port = useMemo(() => officeDraftPort(api), [api])
  const turns = useRef(inTurns()).current
  const own = useRef(ownRows()).current
  const saveCell = useCallback(
    async (commit: SeenCommit, waited: boolean): Promise<SheetCommitAnswer> => {
      const found = rowOfKey(own.over(rowsRef.current ?? []), commit.orderKey, commit.lineKey)
      if (!found) return { kind: 'REFUSED', words: t('office.refused.gone') }
      const { row, line } = found
      const says = (from: SheetRowRead): string | null => saysOf([sheetOrderOf(from, prefix, t)], commit)
      // It stood in line behind this person's save before: the cell is asked once more, since the row may have been read again meanwhile.
      const now = waited ? says(row) : null
      if (now !== null && !commit.seen.includes(now) && !own.wrote(commit, now)) return { kind: 'CHANGED', says: now }
      const put = (saved: SheetRowRead): SheetCommitAnswer => {
        own.put(saved, commit, says(saved))
        setRows((current) => current?.map((entry) => (orderKeyOf(entry) === commit.orderKey && entry.version <= saved.version ? saved : entry)) ?? current)
        return { kind: 'SAVED' }
      }
      const route = commitRouteOf(row, line, commit.column, commit.value)
      if (route.kind !== 'refused' && route.kind !== 'review') mine.current.add(row.id)
      if (route.kind === 'refused') return { kind: 'REFUSED', words: t(`office.refused.${route.why}`) }
      if (route.kind === 'review') {
        setShown({ kind: 'review', row, lineId: route.lineId, sizes: route.sizes })
        return { kind: 'REVIEW' }
      }
      try {
        let record: DraftRecord
        // owr-s5-f1011 (plan-S2 F10 row 38): a leather picked — the line's Material choice set among its leathers. `choices` replaces the
        // line's WHOLE list, so the line's choices are read first (the office draft read); the sheet's version guards the write.
        if (route.kind === 'leather') {
          const read = await port.read(route.requestId)
          const found = route.catalogue ? read.request.lines.find((entry) => entry.id === route.lineId) : (read.request.customLines ?? []).find((entry) => entry.id === route.lineId)
          if (!found) return { kind: 'REFUSED', words: t('office.refused.gone') }
          const choices = leatherChoicesOf(found.choices, route.options, route.picked)
          record = route.catalogue
            ? await port.changeLine(route.requestId, route.lineId, { version: row.version, choices }, newIdempotencyKey())
            : await port.changeCustomLine(route.requestId, route.lineId, { version: row.version, choices }, newIdempotencyKey())
          // The material's words as the sheet's read says them (a catalogue line: its leather; a custom line: its colour · its leather).
          const custom = route.catalogue ? null : ((record.request.customLines ?? []).find((entry) => entry.id === route.lineId) ?? null)
          const material = route.catalogue
            ? (record.request.lines.find((entry) => entry.id === route.lineId)?.leather?.name ?? null)
            : custom
              ? sheetMaterialWords(custom.colourway?.name ?? custom.colourText, custom.choices ?? null)
              : null
          return put(patchLeather(row, route.lineId, route.picked, material, record.request.version))
        }
        if (route.kind === 'header') record = await port.header(route.requestId, { version: row.version, ...route.body }, newIdempotencyKey())
        else if (route.kind === 'line') record = await port.changeLine(route.requestId, route.lineId, { version: row.version, sizes: route.body.sizes }, newIdempotencyKey())
        else record = await port.changeCustomLine(route.requestId, route.lineId, { version: row.version, ...route.body }, newIdempotencyKey())
        // owr-s1-f4a: a product picked — the line names the product the saved request names; else the typed value as before.
        const product = line && commit.column === 'what' && pickedStyleOf(commit.value) !== null ? pickedProductOf(record, line.id) : undefined
        const saved = line && product !== undefined ? { ...row, version: record.request.version, lines: row.lines.map((entry) => (entry.id === line.id ? { ...entry, product } : entry)) } : patchRow(row, line?.id ?? null, commit.column, commit.value, record.request.version)
        return put(saved)
      } catch (error) {
        return { kind: 'REFUSED', words: refusalWordsOf(error, t), ...(isApiError(error) && error.kind === 'conflict' ? { stale: true } : {}) }
      }
    },
    [port, prefix, t, own],
  )
  /** The saves of one order go one after the other: a quick hand is never refused by its own save before. */
  const onCommit = useCallback((commit: SeenCommit) => turns(commit.orderKey, (waited) => saveCell(commit, waited)), [turns, saveCell])

  // ---- owr-s1-f4a (F4 row 10; prototype sheet.js:118): the product cell of a text order's line ----------------------------------------
  // The styles are read once, when a line that may take one is shown (findEveryStyle); each customer's are its own and
  // the range (mapStylesOf, one rule with the draft page and the Confirm window). The server checks the customer's catalogue again.
  const [styles, setStyles] = useState<readonly StyleOption[] | null>(null)
  const wantsStyles = (rows ?? []).some((row) => row.kind === 'REQUEST' && row.may.editLines === 'DRAFT' && row.lines.some((line) => line.kind !== 'CATALOGUE'))
  useEffect(() => {
    if (!wantsStyles || styles !== null) return
    let live = true
    findEveryStyle(api)
      .then((all) => live && setStyles(all))
      .catch(() => live && setStyles([]))
    return () => {
      live = false
    }
  }, [api, wantsStyles, styles])
  const productPick = useCallback(
    (line: OrdersSheetLine, order: OrdersSheetOrder): SheetProductPick | null => {
      const row = (rowsRef.current ?? []).find((entry) => orderKeyOf(entry) === order.key) ?? null
      const read = row?.lines.find((entry) => entry.id === line.id) ?? null
      const own = row && styles ? mapStylesOf(styles, row.party.id).map((style) => ({ id: style.id, code: style.code, name: style.name })) : null
      return productPickOf(row, read, own, t('office.productPick'))
    },
    [styles, t],
  )

  // ---- doors ---------------------------------------------------------------------------------------------------------------------
  const rowOf = useCallback((key: string) => (rowsRef.current ?? []).find((row) => orderKeyOf(row) === key) ?? null, [])
  // owr-s5-f1011 (plan-S2 F11 row 43): the office's ONE chat panel; none for a reader without threads.read (its host gives no context).
  const chatPanel = useChatPanel()
  // ---- owr-s5-f1011 (plan-S2 F10 rows 39, 41): a line's mockup, its size file opened or taken out, a size file attached ---------------------
  const lineOf = useCallback(
    (lineKey: string) => {
      const parts = lineKeyParts(lineKey)
      const row = parts ? rowOf(parts.orderKey) : null
      const line = row?.lines.find((entry) => entry.id === parts?.lineId) ?? null
      return row && line ? { row, line } : null
    },
    [rowOf],
  )
  const openLine = useCallback(
    (act: 'mockup' | 'sizeFile' | 'removeSize', target: string) => {
      const { lineKey, fileId } = lineFileOf(target)
      const found = lineOf(lineKey)
      if (!found) return
      const { row, line } = found
      if (act === 'mockup') {
        // Row 41 (prototype sheet.js:128): an order's line opens its design page; a Draft or Sent order has none per line: its page.
        if (row.kind === 'ORDER') setShown({ kind: 'mockup', orderKey: orderKeyOf(row), orderId: row.id, lineId: line.id })
        else router.push(pageOf(prefix, row))
        return
      }
      const file = (fileId ? line.sizeFiles?.find((entry) => entry.id === fileId) : null) ?? line.sizeFile
      if (!file) return
      if (act === 'sizeFile') {
        // Row 39: the file opens through its preview address (files.read and the measurements wall: the server's; each opening audited).
        void previewLink(api, file.id)
          .then(({ preview }) => window.open(browserAddress(preview.url), '_blank', 'noopener'))
          .catch((error: unknown) => say(refusalWordsOf(error, t), 'warning'))
        return
      }
      // Row 39 (prototype sheet.js:100 × "Take the file out"): by the file's version; the sheet reads again.
      if (row.kind !== 'REQUEST') return
      void port
        .removeFile(row.id, file.id, file.version, newIdempotencyKey())
        .then(() => load(null))
        .catch((error: unknown) => say(refusalWordsOf(error, t), 'warning'))
    },
    [lineOf, router, prefix, api, port, load, t],
  )
  const onSizeFile = useCallback(
    (lineKey: string, file: File) => {
      const found = lineOf(lineKey)
      if (!found || found.row.kind !== 'REQUEST') return
      void attachSizeFile(port, found.row.id, found.line.id, file)
        .then(() => load(null))
        .catch((error: unknown) => say(error instanceof StoreError ? t('office.refused.failed') : refusalWordsOf(error, t), 'warning'))
    },
    [lineOf, port, load, t],
  )
  const onMockupFallback = useCallback(
    (orderKey: string) => {
      setShown(null)
      const row = rowOf(orderKey)
      if (row) router.push(pageOf(prefix, row))
    },
    [rowOf, router, prefix],
  )
  // ---- end owr-s5-f1011
  // ---- N15 (owner round 2026-12-17, Session 3 PR 2): the marks — the rows follow at once, the server says it, the sheet's rows read again
  // in place (their news with them). A refusal: the rows as they were, said in words.
  const markRows = useCallback(
    (marked: readonly SheetRowRead[], unread: boolean) => {
      const chosen = marked.slice(0, MARK_MANY_MAX)
      if (chosen.length === 0) return
      const keys = new Set(chosen.map(orderKeyOf))
      const before = new Map(chosen.map((row) => [orderKeyOf(row), row]))
      const draw = (next: (row: SheetRowRead) => SheetRowRead) => setRows((current) => current?.map((row) => (keys.has(orderKeyOf(row)) ? next(row) : row)) ?? current)
      draw((row) => ({ ...row, unread, news: unread ? row.news : { ...row.news, newOrder: false, newFiles: 0, newMessages: 0 } }))
      const one = chosen[0]!
      void (chosen.length === 1 ? markOrder(api, 'office', one.kind, one.id, unread) : markOrders(api, 'office', chosen.map((row) => row.id), unread)).catch((error: unknown) => {
        draw((row) => ({ ...row, unread: before.get(orderKeyOf(row))?.unread ?? row.unread, news: before.get(orderKeyOf(row))?.news ?? row.news }))
        say(refusalWordsOf(error, t), 'warning')
      })
    },
    [api, t],
  )
  const markMany = useCallback(
    (keys: readonly string[], unread: boolean) => {
      const chosen = (rowsRef.current ?? []).filter((row) => keys.includes(orderKeyOf(row)) && markRowOpen(row) && row.unread !== unread)
      markRows(chosen, unread)
      if (chosen.length > MARK_MANY_MAX) say(t('office.bulk.markMany', { max: MARK_MANY_MAX }), 'info')
    },
    [markRows, t],
  )
  const onOpen = useCallback(
    (target: string) => {
      const { act, key } = parseTarget(target)
      if (act === 'page') {
        router.push(key)
        return
      }
      // owr-s5-f1011 (rows 39, 41): a line's own doors (the key is the line's).
      if (act === 'mockup' || act === 'sizeFile' || act === 'removeSize') {
        openLine(act, key)
        return
      }
      const row = rowOf(key)
      if (!row) return
      switch (act) {
        case 'open':
          router.push(pageOf(prefix, row))
          return
        case 'addLine':
          // owb-of-wf2 (W5): a confirmed order takes its piece on its Lines tab (the office's amendment); owb-of-wf3: a draft and a
          // Sent order on their Lines tab too (Add a line there).
          router.push(addLinePageOf(prefix, row))
          return
        case 'confirm':
          // L3: Confirm lives on today's office page of a draft or sent order; `confirm=1` asks it to open the Confirm window.
          // An order that waits for our yes again: its own page, the same window.
          router.push(row.kind === 'REQUEST' ? `${pageOf(prefix, row)}&confirm=1` : `${pageOf(prefix, row)}?confirm=1`)
          return
        case 'deleteDraft':
          if (row.kind === 'REQUEST' && row.life === 'DRAFT' && row.may.deleteDraft) setShown({ kind: 'delete', rows: [row] })
          return
        case 'picture':
          if (manage && row.life !== 'WITHDRAWN') setShown({ kind: 'picture', row })
          else router.push(pageOf(prefix, row))
          return
        case 'asks':
          setShown({ kind: 'asks', row })
          return
        case 'step':
          // N16 (Session 3): the row's ⋯ — this order alone (its version guards the press).
          if (mayStep && stepRowOpen(row)) setShown({ kind: 'step', rows: [row] })
          return
        case 'mark':
          // N15 (Session 3 PR 2): the row's ⋯ — "Mark as not read", or "Mark as read" on a bold row.
          if (markRowOpen(row)) markRows([row], !row.unread)
          return
        case 'print':
        case 'printAgain':
        case 'ship':
          if (row.kind === 'ORDER') setShown({ kind: act as 'print' | 'printAgain' | 'ship', orderId: row.id })
          return
        case 'production':
          // owr-s5-f1011 (row 40; prototype sheet.js:105 door `order|<id>|production`): a piece's place opens the order's Production (its wall).
          router.push(pageOf(prefix, row, 'production'))
          return
        case 'chat':
          // owr-s5-f1011 (row 43; prototype sheet.js:15, :18 `chatOpen`): "n new" / "With the designer" open the order's chat in the ONE panel
          // (the design desk's way, deskChatOf); no panel (no threads.read): the order's page. The thread read keeps its wall (404 out of reach).
          if (chatPanel && (row.kind === 'ORDER' || row.life === 'SENT')) chatPanel.open(deskChatOf(row, row.number ?? t('part.noNumber')))
          else router.push(pageOf(prefix, row))
          return
        default:
          return
      }
    },
    [router, prefix, rowOf, manage, mayStep, openLine, chatPanel, t, markRows],
  )
  const onNewOrder = useCallback(
    async (seed: { column: SheetColumnId; value: string }) => {
      if (!manage) {
        say(t('office.refused.forbidden'), 'warning')
        return
      }
      setShown({ kind: 'pick', seed })
    },
    [manage, t],
  )

  // ---- bulk: each act skips what it cannot do and says how many ---------------------------------------------------------------------
  // ---- bulk Confirm: a run through THE Confirm window (the promised day, the open details, A-5), one order at a time ----------------
  const [run, setRun] = useState<ConfirmRun | null>(null)
  const runRef = useRef<ConfirmRun | null>(null)
  runRef.current = run
  const justConfirmed = useRef(false)
  const sayReceipt = useCallback(
    (receipt: CatalogueConfirmed) => {
      const parts = [t('office.bulk.confirmed', { count: receipt.done })]
      if (receipt.text > 0) parts.push(t('office.bulk.skippedText', { count: receipt.text }))
      if (receipt.held > 0) parts.push(t('office.bulk.skippedHeld', { count: receipt.held }))
      if (receipt.other > 0) parts.push(t('office.bulk.skippedOther', { count: receipt.other }))
      if (receipt.left > 0) parts.push(t('office.bulk.left', { count: receipt.left }))
      say(parts.join(' · '), receipt.left > 0 || receipt.done === 0 ? 'warning' : 'success')
    },
    [t],
  )
  const runConfirm = useCallback(
    (keys: readonly string[]) => {
      const next = confirmRunOf(confirmPlanOf(rowsRef.current ?? [], keys))
      if (next.queue.length > 0) setRun(next)
      else sayReceipt(receiptOf(next)) // nothing to confirm: only what was skipped is said
    },
    [sayReceipt],
  )
  const onConfirmed = useCallback(() => {
    justConfirmed.current = true
    const now = runRef.current
    if (!now) return
    const next = afterConfirmed(now)
    if (next.queue.length > 0) return setRun(next)
    setRun(null)
    sayReceipt(receiptOf(next))
    void load(null)
  }, [sayReceipt, load])
  const onConfirmClose = useCallback(() => {
    if (justConfirmed.current) {
      justConfirmed.current = false
      return
    }
    const now = runRef.current
    setRun(null)
    if (!now) return
    const receipt = receiptOf(now)
    if (receiptSays(receipt)) sayReceipt(receipt)
    if (now.done > 0) void load(null)
  }, [sayReceipt, load])
  const runRestrict = useCallback(
    async (keys: readonly string[]) => {
      const plan = restrictPlanOf(rowsRef.current ?? [], keys)
      const set = async (row: Pick<SheetRowRead, 'kind' | 'id'>, version: number, restricted: boolean, key?: string): Promise<{ readonly version: number; readonly changed: boolean }> => {
        mine.current.add(row.id)
        // owr-s2-fl4 (full list row 10): an order by its own route, a Draft / Sent order by the request's
        const answer =
          row.kind === 'ORDER'
            ? await restrictOrder(api, row.id, { version, restricted }, key).then(({ order, changed }) => ({ version: order.version, changed: changed === true }))
            : await restrictRequest(api, row.id, { version, restricted }, key).then(({ request, changed }) => ({ version: request.version, changed: changed === true }))
        setRows((current) => current?.map((entry) => (entry.kind === row.kind && entry.id === row.id ? { ...entry, restricted, version: answer.version } : entry)) ?? current)
        return answer
      }
      const { done, already, refused, error } = await restrictAll(plan.go, (row) => set(row, row.version, true))
      const parts = [t('office.bulk.restricted', { count: done.length })]
      if (plan.other + already > 0) parts.push(t('office.bulk.skippedNotOrder', { count: plan.other + already }))
      if (refused > 0) parts.push(t('office.bulk.refused', { count: refused }))
      rereadRows(plan.go.map((row) => row.id)) // each row where it stands: the ticked ones never jump to the top of the list
      // One order alone: why it was refused, not that none was.
      if (done.length === 0) return say(refused === 1 && plan.other + already === 0 ? refusalWordsOf(error, t) : parts.join(' · '), 'warning')
      // The way back opens each again, by the version this press made: what somebody changed since stays as it is, and is counted.
      doneWithUndo({
        message: parts.join(' · '),
        undo: async (key) => {
          const { opened, lost } = await openAgain(done, (one, n) => set(one.row, one.version, false, `${key}-${n}`))
          rereadRows(done.map((one) => one.row.id))
          if (lost) return 'lost'
          if (opened === done.length) return 'undone'
          say([t('office.bulk.opened', { count: opened }), t('office.bulk.refused', { count: done.length - opened })].join(' · '), 'warning')
          return 'said'
        },
      })
    },
    [api, t, rereadRows, say, doneWithUndo],
  )
  const lifeT = useT('order-life')
  const runExport = useCallback(
    (keys: readonly string[]) => {
      const text = csvOf(rowsRef.current ?? [], keys, t, (row) => lifeT(row.refused ? 'note.REFUSED' : `life.${row.life}`))
      downloadText(`orders-${pageDayOf(new Date())}.csv`, text)
    },
    [t, lifeT],
  )
  // owb-of4 extra step: Give to the designer — the confirmed orders not with the designer yet; the rest skipped and counted.
  // owr-s2-38 step 2 (look round 6 W-14c; prototype sheet.js:152 bulkDesign: the design gives at once, no window): the company's
  // designers are read first — ONE: the orders go to that person at once and ONE line says it; several: the pick window (kept beside
  // the design, why: several designers need a pick); none: the line says so. One run at a time (a second press waits for it).
  const designerRunning = useRef(false)
  const openDesigner = useCallback(
    (keys: readonly string[]) => {
      if (designerRunning.current) return
      const plan = designerPlanOf(rowsRef.current ?? [], keys)
      const skipped = plan.already + plan.other
      designerRunning.current = true
      for (const row of plan.go) mine.current.add(row.id)
      void runGiveDesigner(api, plan.go, skipped, t, (error) => refusalWordsOf(error, t))
        .then((run) => {
          if (run.kind === 'pick') return setShown({ kind: 'designer', rows: plan.go, skipped })
          say(run.words, run.tone)
          if (run.gave) rereadRows(plan.go.map((row) => row.id))
        })
        .finally(() => {
          designerRunning.current = false
        })
    },
    [api, t, rereadRows, say],
  )
  // owb-of-wf2 (O6; prototype sheet.js sheetBulk): the design's office bulk bar — Confirm · Give the graphics to the designer · Restrict on
  // the floor · Export. No "Delete the drafts" here: an office person deletes ONE draft through its P row's bin ("Delete this draft").
  // owr-s2-15 (look round 2, C-O6; prototype sheet.js:149 `b(…, count)`): each act counts the selected orders it takes, by the plan its
  // run follows ("Restrict on the floor · 1"); none (a shipped order ticked): Confirm and Give the graphics are held, greyed, with why.
  const bulk = useMemo(
    () => [
      ...(manage
        ? [
            { id: 'confirm', words: t('office.bulk.confirm'), icon: 'check', primary: true, run: runConfirm, countOf: (keys: readonly string[]) => confirmPlanOf(rowsRef.current ?? [], keys).go.length },
            { id: 'designer', words: t('office.bulk.designer'), icon: 'image', run: openDesigner, countOf: (keys: readonly string[]) => designerPlanOf(rowsRef.current ?? [], keys).go.length },
            { id: 'restrict', words: t('office.bulk.restrict'), icon: 'lock', run: (keys: readonly string[]) => void runRestrict(keys), countOf: (keys: readonly string[]) => restrictPlanOf(rowsRef.current ?? [], keys).go.length },
          ]
        : []),
      // N15 (Session 3 PR 2; picture 10): the bold ones read · the others not read again (at most 100).
      { id: 'markRead', words: t('office.bulk.markRead'), icon: 'mail-open', run: (keys: readonly string[]) => markMany(keys, false), countOf: (keys: readonly string[]) => markPlanOf(ordersRef.current, keys, false).length },
      { id: 'markUnread', words: t('office.bulk.markUnread'), icon: 'mail', run: (keys: readonly string[]) => markMany(keys, true), countOf: (keys: readonly string[]) => markPlanOf(ordersRef.current, keys, true).length },
      // N16 (owner round 2026-12-17, Session 3): Move N to a step… — the orders that may move (≤ 50 at a time; the window says how many stay).
      ...(mayStep
        ? [
            {
              id: 'step',
              words: o('stepByHand.menuMany'),
              icon: 'arrow-right',
              wordsOf: (count: number) => o('stepByHand.menuCount', { count }),
              run: (keys: readonly string[]) => {
                const plan = stepRowsPlanOf(rowsRef.current ?? [], keys)
                if (plan.go.length > 0) setShown({ kind: 'step', rows: plan.go, stays: { other: plan.other, later: plan.later } })
              },
              countOf: (keys: readonly string[]) => stepRowsPlanOf(rowsRef.current ?? [], keys).go.length,
            },
          ]
        : []),
      { id: 'export', words: t('office.bulk.export'), icon: 'download', run: runExport },
    ],
    [manage, mayStep, o, t, runConfirm, openDesigner, runRestrict, runExport, markMany],
  )

  const products = useMemo(() => kindWordsFor(locale, reader), [locale, reader]) // owr-a-f15b (W10): the kinds' words, a piece's name
  // owr-s5-f1011 (row 39): the paperclip and × for a person with files.upload (the server checks it over the order's customer).
  const uploads = session.permissions.includes('files.upload')
  const problemFirst = asksProblems(officeBar.term(address))
  const orders = useMemo(() => (rows ?? []).map((row) => sheetOrderOf(row, prefix, t, products, uploads, mayStep, waitsWordsFor(locale, reader), problemFirst)), [rows, prefix, t, products, uploads, mayStep, locale, reader, problemFirst])
  ordersRef.current = orders
  const pictures = useMemo<SheetPictures>(() => ({ read: pictureReader(api), sourceOf: (record) => (record.kind === 'ORDER' ? 'order' : 'portalOrder') }), [api])

  // owr-s2-15 (look round 2, S2-4 foot; prototype sheet.js:162): "last change" = the newest change of the rows read (each row's own
  // `lastChange.at`) or a live change seen since.
  const newest = useMemo(() => lastChangeOf([lastChange, ...(rows ?? []).map((row) => row.lastChange?.at)]), [lastChange, rows])
  // owr-s1-f4b (F4; P app.js:96 sheetGo): "Open the sheet" names a line — its product cell takes the cursor once the rows hold it.
  const cellLine = params?.get(SHEET_CELL_PARAM) ?? null
  const focusLine = useMemo(() => focusLineOf(rows, cellLine), [rows, cellLine])
  const model: OfficeSheetModel = { focusLine, prefix, companyId, manage, filter, q, bar: officeBar.term(address), view, withdrawnShown: withdrawn, rows, orders, tiles, counts, more: cursor !== null, loading, problem, live, updates, lastChange: newest, flashKeys, window: shown, confirmWindow: run && run.queue[0] ? { requestId: run.queue[0], left: run.queue.length } : null, pictures }
  const actions: OfficeSheetActions = {
    // N33: the tab picks the state; the bar's several go. Video fix PR-1 (O1): a tile's own field of the bar goes in beside it (Late).
    onFilter: (next, bar) => {
      const picked = officeBar.view(address, next)
      go(bar ? { ...picked, f: tileTermOf(picked.f ?? address.f, bar) } : picked)
    },
    onFilterOff: (bar) => go(bar ? officeBar.change(address, termWithout(officeBar.term(address), bar)) : officeBar.view(address, 'all')),
    onBar: (term) => go(officeBar.change(address, term)),
    onSearch: (words) => go({ q: words }),
    onMore: () => cursor && void load(cursor),
    onShowUpdates: () => void load(null),
    onCommit,
    onOpen,
    onNewOrder,
    onView: (next) => go({ view: next }),
    onWithdrawn: (shown) => go({ withdrawn: shown }),
    onCloseWindow: () => setShown(null),
    onDone: (words, tone = 'success', made) => {
      for (const id of [...idsOfWindow(shown), ...(made ? [made] : [])]) mine.current.add(id)
      setShown(null)
      if (words) say(words, tone)
      if (shown && IN_PLACE.has(shown.kind)) rereadRows(idsOfWindow(shown))
      else void load(null)
    },
    onConfirmed,
    onUndone: () => void load(null),
    onConfirmClose,
    productPick, // owr-s1-f4a
    onSizeFile, // owr-s5-f1011 (row 39)
    onMockupFallback, // owr-s5-f1011 (row 41)
    bulk,
  }
  return { model, actions }
}
