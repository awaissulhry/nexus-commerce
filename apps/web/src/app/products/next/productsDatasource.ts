/**
 * The products grid's Server-Side Row Model datasource. A thin caller of the contract.
 *
 * AG asks for a block — `[startRow, endRow)` plus its sort model and, for a tree, the group
 * keys of the parent being expanded — and this POSTS that request, verbatim, with the page's
 * context to `/api/products/grid`. The server owns what it means; this file only knows how to
 * fetch and how to hand the answer back.
 *
 * TREE DATA UNDER SSRM
 * A product family is a parent with lazily loaded variations. AG expresses that as
 * `isServerSideGroup` (can this row expand?) + `getServerSideGroupKey` (what key names it) +
 * `request.groupKeys` (the path being expanded). When `groupKeys` is non-empty the request is for
 * one family's children, and the server answers with its capped preview (ten, in the grid's sort).
 * The footer sentinel closes that block and tells AG it is complete, so AG never asks for a second
 * page of variations the page has chosen not to show inline; the family page shows the rest.
 *
 * REFRESH
 * The page calls `api.refreshServerSide(...)` on an invalidation event and AG re-asks for whatever is on screen.
 *
 * WHAT IT REMEMBERS (2026-12-24), so the page never goes empty under a person's hands:
 *   - the last answer of each root block. A refresh that fails gives those rows again and tells the page (`onError` with
 *     `kept`); a first read that fails gives none, and the page says what failed. A filter typed while Nexus is silent leaves the
 *     rows of before (`before`: the page says so). A question asked before (a filter taken off
 *     again, a search cleared, the sort turned back) shows its rows at once and reads again behind them; a refresh of the
 *     question on the screen always asks the server.
 *   - what was read ahead (`readAhead`): the page asks while the pointer rests on a column head or on “Next page”, so the press
 *     waits for nothing.
 *   - each family's sizes. Opening a family shows them at once and reads them again behind it; `prefetch` reads them when the
 *     pointer or the focus rests on the arrow, so even the first opening waits for nothing. `expectFresh` is the page's
 *     refresh of an OPEN family: that one must come from the server.
 *   - `patch`: a value a person has just set. It lies over every answer until its write is settled, so a refresh that was
 *     already on its way cannot flash the old value back.
 */
import type { IServerSideDatasource, IServerSideGetRowsParams, SortModelItem } from '@/design-system/grid'

import { isSilence } from '@/components/no-answer/noAnswerWords'
import { getBackendUrl } from '@/lib/backend-url'
import { buildGridRequest, type ProductsGridContext, type ProductsGridResponse, type ProductsListStats } from './productsServerContract'

export type { ProductsGridContext, ProductsGridResponse, ProductsListStats } from './productsServerContract'

/**
 * The full-width row beneath an expanded family — "Showing 10 of 40 variations" and
 * the button that opens the family as a page. Appended to the preview block as a SENTINEL row,
 * so AG lays it out as a row (`isFullWidthRow`) and the page renders it. `total` is the SERVER's
 * own `rowCount` for the very query that produced the rows, so it cannot drift from them.
 */
export interface FamilyFooterRow {
  __familyFooter: true
  id: string
  parentId: string
  shown: number
  total: number
  /** The sizes could not be read: the row says so and offers to try again. */
  error?: string
}
export const isFamilyFooter = (d: unknown): d is FamilyFooterRow =>
  !!d && typeof d === 'object' && (d as { __familyFooter?: boolean }).__familyFooter === true
export const familyFooterId = (parentId: string) => `__family_footer__${parentId}`

export interface ProductsDatasourceOptions<TRow> {
  /** Read at request time, so a filter change followed by a refresh sends the new filters. */
  getContext: () => ProductsGridContext
  /** Top-level metadata from the response — the KPI strip and the "of N" count read these. */
  onTopLevel?: (info: { total: number; stats?: ProductsListStats; response: ProductsGridResponse<TRow> }) => void
  /** The SERVER could not express something (an unmapped tag, a column it cannot order by). */
  onUnsupported?: (items: string[]) => void
  /**
   * A block failed to load. AG shows its own failed-block state, but that is a cell-level
   * signal; the PAGE has to know too, or it sits on its loading skeleton forever — which reads as
   * "still loading" on a 401 and sends the next person looking for a bug in the grid. `kept`: the rows of the last good
   * answer stay on screen. `before`: they answer the question of before (Nexus was silent when the new one was asked).
   */
  onError?: (message: string, kept: boolean, before: boolean) => void
  /** A read of the page's own rows starts (the page's "Updating…"). */
  onRequest?: () => void
}

/** Sizes younger than this are not read again when a family is opened. */
const FAMILY_FRESH_MS = 10_000
/** Root answers kept: the blocks of the page on screen, and the questions before it. */
const KEPT_ANSWERS = 12
/** A question asked again: an answer younger than the first is the answer; up to the second it is shown while the server is asked. */
const SURE_MS = 4_000
const SHOWN_MS = 5 * 60_000
/** The grid asks again within a few milliseconds of an answer, when it does. */
const FORGOTTEN_MS = 40
/** What was read ahead waits this long for its press. */
const AHEAD_MS = 15_000

interface RootAnswer<TRow> { at: number; text: string; rows: TRow[]; total: number; response: ProductsGridResponse<TRow> }
type RootAsk = Pick<IServerSideGetRowsParams['request'], 'startRow' | 'endRow' | 'sortModel' | 'groupKeys' | 'filterModel' | 'rowGroupCols' | 'valueCols'>
interface FamilyAnswer<TRow> { sort: string; at: number; text: string; rows: TRow[]; total: number }

export interface ProductsDatasource<TRow> extends IServerSideDatasource<TRow> {
  prefetch: (parentId: string, sortModel: readonly SortModelItem[]) => void
  /** Reads the first block (or the one from `startRow` on) for another sort or filter of the rows on screen, before it is asked for. Never fails: the press asks again. */
  readAhead: (next: { sortModel?: readonly SortModelItem[]; filterModel?: unknown; startRow?: number }) => Promise<void>
  expectFresh: (parentIds: readonly string[]) => void
  /** Lays `values` over the row `id` in every answer; call the returned function when the write is settled. */
  patch: (id: string, values: Partial<TRow>) => () => void
}

export function createProductsDatasource<TRow extends { id: string }>({
  getContext,
  onTopLevel,
  onUnsupported,
  onError,
  onRequest,
}: ProductsDatasourceOptions<TRow>): ProductsDatasource<TRow> {
  let rootRequest = 0
  const kept = new Map<string, RootAnswer<TRow>>()
  const ahead = new Map<string, Promise<RootAnswer<TRow>>>()
  /** Answers that AG is about to ask for (a quiet read, a read ahead), and until when: they are given once, not read again. */
  const ready = new Map<string, number>()
  /** The question on the screen, whatever its rows; and the last request, whole. */
  let shown: string | null = null
  let lastAsk: RootAsk | null = null
  /** What stands on the screen, for a new question that gets no answer at all. */
  let screen: { startRow: number; answer: RootAnswer<TRow> } | null = null
  const families = new Map<string, FamilyAnswer<TRow>>()
  const reading = new Map<string, Promise<FamilyAnswer<TRow>>>()
  const fresh = new Set<string>()
  const patches = new Map<string, Array<Partial<TRow>>>()

  const ask = async (body: unknown): Promise<ProductsGridResponse<TRow>> => {
    const res = await fetch(`${getBackendUrl()}/api/products/grid`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as ProductsGridResponse<TRow>
  }
  const patched = (rows: TRow[]): TRow[] =>
    patches.size === 0 ? rows : rows.map((row) => (patches.has(row.id) ? Object.assign({}, row, ...patches.get(row.id)!) as TRow : row))

  /** One question to the server: its body, the key of its answer, and the question without its rows. */
  const rootBody = (request: RootAsk) => {
    const body = buildGridRequest(getContext(), { startRow: request.startRow, endRow: request.endRow, sortModel: request.sortModel, groupKeys: request.groupKeys, filterModel: request.filterModel, rowGroupCols: request.rowGroupCols, valueCols: request.valueCols })
    return { body, key: JSON.stringify(body), question: JSON.stringify([body.context, { ...body.request, startRow: 0, endRow: 0 }]) }
  }
  const readRoot = async (body: unknown, key: string): Promise<RootAnswer<TRow>> => {
    const response = await ask(body)
    const rows = response.rows ?? []
    const answer: RootAnswer<TRow> = { at: Date.now(), text: JSON.stringify([rows, response.rowCount]), rows, total: response.rowCount ?? rows.length, response }
    kept.delete(key)
    kept.set(key, answer)
    if (kept.size > KEPT_ANSWERS) kept.delete(kept.keys().next().value as string)
    return answer
  }

  const sortKey = (sortModel: readonly SortModelItem[]) => JSON.stringify(sortModel.map((s) => [s.colId, s.sort]))
  /** One read per family and sort at a time: a prefetch and the opening that follows it share it. */
  const readFamily = (parentId: string, sortModel: readonly SortModelItem[], groupKeys: readonly unknown[], filterModel: unknown): Promise<FamilyAnswer<TRow>> => {
    const sort = sortKey(sortModel)
    const key = `${parentId} ${sort}`
    const running = reading.get(key)
    if (running) return running
    const work = ask(buildGridRequest(getContext(), { startRow: 0, endRow: 100, sortModel, groupKeys, filterModel }))
      .then((data) => {
        const rows = data.rows ?? []
        const answer: FamilyAnswer<TRow> = { sort, at: Date.now(), text: JSON.stringify(rows), rows, total: data.rowCount ?? rows.length }
        families.set(parentId, answer)
        return answer
      })
      .finally(() => reading.delete(key))
    reading.set(key, work)
    return work
  }

  const openFamily = async (params: IServerSideGetRowsParams<TRow>, parentId: string) => {
    const { request } = params
    const give = (answer: FamilyAnswer<TRow>) => {
      // The preview is capped on purpose; the footer sentinel closes the block and reports the block as complete, so AG
      // never asks for a second page of variations.
      const footer: FamilyFooterRow = { __familyFooter: true, id: familyFooterId(parentId), parentId, shown: answer.rows.length, total: answer.total }
      const rowData = answer.total > 0 ? [...patched(answer.rows), footer as unknown as TRow] : []
      params.success({ rowData, rowCount: rowData.length })
    }
    const known = families.get(parentId)
    const usable = known && known.sort === sortKey(request.sortModel) ? known : null
    const mustRead = fresh.delete(parentId)
    if (usable && !mustRead) {
      give(usable)
      if (Date.now() - usable.at < FAMILY_FRESH_MS) return
      try {
        const next = await readFamily(parentId, request.sortModel, request.groupKeys, request.filterModel)
        // Something changed meanwhile: AG asks again in place and gets the new answer from here.
        if (next.text !== usable.text && !params.api.isDestroyed()) params.api.refreshServerSide({ route: request.groupKeys.map(String), purge: false })
      } catch { /* the sizes on screen stay; the page's own refresh reports a server that does not answer */ }
      return
    }
    try {
      give(await readFamily(parentId, request.sortModel, request.groupKeys, request.filterModel))
    } catch (err) {
      if (usable) { give(usable); return }
      const footer: FamilyFooterRow = { __familyFooter: true, id: familyFooterId(parentId), parentId, shown: 0, total: 0, error: err instanceof Error ? err.message : String(err) }
      params.success({ rowData: [footer as unknown as TRow], rowCount: 1 })
    }
  }

  return {
    prefetch: (parentId, sortModel) => {
      const known = families.get(parentId)
      if (known && known.sort === sortKey(sortModel) && Date.now() - known.at < FAMILY_FRESH_MS) return
      void readFamily(parentId, sortModel, [parentId], {}).catch(() => { /* the opening asks again and says it */ })
    },
    expectFresh: (parentIds) => { for (const id of parentIds) fresh.add(id) },
    patch: (id, values) => {
      patches.set(id, [...(patches.get(id) ?? []), values])
      return () => {
        const left = (patches.get(id) ?? []).filter((v) => v !== values)
        if (left.length) patches.set(id, left)
        else patches.delete(id)
        kept.forEach((answer, key) => { if (answer.rows.some((r) => r.id === id)) kept.set(key, { ...answer, text: '', rows: answer.rows.map((r) => (r.id === id ? { ...r, ...values } : r)) }) })
        // An answer kept from before the write must not come back over it.
        families.forEach((answer, parentId) => { if (parentId === id || answer.rows.some((r) => r.id === id)) families.set(parentId, { ...answer, at: 0, rows: answer.rows.map((r) => (r.id === id ? { ...r, ...values } : r)) }) })
      }
    },
    readAhead: async (next) => {
      if (!lastAsk) return
      const block = (lastAsk.endRow ?? 100) - (lastAsk.startRow ?? 0), startRow = next.startRow ?? 0
      const { body, key } = rootBody({ ...lastAsk, ...next, startRow, endRow: startRow + block } as RootAsk)
      const known = kept.get(key)
      if (ahead.has(key) || (known && Date.now() - known.at < SURE_MS)) return
      const work = readRoot(body, key).then((answer) => { ready.set(key, Date.now() + AHEAD_MS); return answer }).finally(() => ahead.delete(key))
      ahead.set(key, work)
      await work.catch(() => { /* the press asks again and says it */ })
    },
    getRows: async (params: IServerSideGetRowsParams<TRow>) => {
      const { request } = params
      // Under row grouping `groupKeys` is a group path, not a family; only the tree gets a footer.
      const grouped = (request.rowGroupCols?.length ?? 0) > 0
      if (!grouped && request.groupKeys.length) return openFamily(params, String(request.groupKeys[request.groupKeys.length - 1]))

      const root = request.groupKeys.length === 0
      const rootVersion = root ? ++rootRequest : null
      const { body, key, question } = rootBody(request)
      const give = (answer: RootAnswer<TRow>) => {
        // Reported on every answer, an empty list included, so a note about a filter that no
        // longer applies clears the moment the request stops carrying it.
        // The numbers read only the ROOT request: a level inside a grouping reports its own stats, and opening
        // "Brand › Active" must not show 11 of 14 products.
        if (rootVersion !== null && rootVersion === rootRequest) {
          screen = { startRow: request.startRow ?? 0, answer }
          onUnsupported?.(answer.response.unsupported ?? [])
          onTopLevel?.({ total: answer.total, stats: answer.response.stats, response: answer.response })
        }
        params.success({ rowData: patched(answer.rows), rowCount: answer.total })
        // Two presses in one list: a refresh that the grid is told while the first one is being read can be forgotten, and the
        // rows then answered the question of before for good. The newest answer checks, a moment after the grid had its chance.
        if (rootVersion !== null) setTimeout(() => { if (rootVersion === rootRequest && !params.api.isDestroyed() && rootBody(request).question !== question) params.api.refreshServerSide({ purge: false }) }, FORGOTTEN_MS)
      }
      if (root) {
        const another = shown !== question
        shown = question
        lastAsk = request
        const known = kept.get(key)
        const waits = (ready.get(key) ?? 0) > Date.now()
        ready.delete(key)
        if (known && waits) { give(known); return }
        const age = known ? Date.now() - known.at : Infinity
        if (known && another && age < SHOWN_MS) {
          give(known)
          if (age < SURE_MS) return
          onRequest?.()
          try {
            const next = await readRoot(body, key)
            if (shown !== question || rootVersion !== rootRequest || params.api.isDestroyed()) return
            if (next.text === known.text) { onTopLevel?.({ total: next.total, stats: next.response.stats, response: next.response }); return }
            // Something changed meanwhile: AG asks again in place and gets the new answer from here.
            ready.set(key, Date.now() + AHEAD_MS)
            params.api.refreshServerSide({ purge: false })
          } catch (err) {
            if (rootVersion === rootRequest) onError?.(err instanceof Error ? err.message : String(err), true, false)
          }
          return
        }
        onRequest?.()
      }
      try {
        give(await (ahead.get(key) ?? readRoot(body, key)))
        ready.delete(key)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const own = kept.get(key)
        const last = own ?? (root && isSilence(message) && screen?.startRow === (request.startRow ?? 0) ? screen.answer : undefined)
        if (rootVersion == null || rootVersion === rootRequest) onError?.(message, !!last, !own && !!last)
        // Never AG's failed-block state: its cells say "ERR" where the page can keep the rows or say what failed.
        params.success(last ? { rowData: patched(last.rows), rowCount: last.total } : { rowData: [], rowCount: 0 })
      }
    },
  }
}
