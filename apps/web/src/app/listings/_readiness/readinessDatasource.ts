/**
 * Listing readiness — the grid's Server-Side Row Model datasource, the Products page's shape (`productsDatasource.ts`).
 *
 * TOP LEVEL   `GET /api/catalog-transfer/readiness/families` — one row per family root or single product, worst
 *             first. One AG block is one API page (`cacheBlockSize = pageSize`, 50 / 100 / 200).
 * OPEN FAMILY `GET …/families/:rootId/members?limit=11&offset=0` (10 variations + the parent's own listing), then the family footer row (a sentinel AG lays out
 *             full width), which closes the block so AG never asks for more: "View all 40" opens the family's page.
 * FAMILY PAGE `?parent=<rootId>`: the members endpoint IS the top level, flat, paged with `limit` + `offset`.
 *
 * It remembers the last good answers (2026-12-24): a refresh that fails keeps the rows on the screen, and the page says since
 * when they are old. A family that does not load says so in its own row, with "Try again"; the rest of the page stays.
 *
 * Step 4: a header click (the server's order) and a column filter reach the request through AG's own `sortModel` and
 * `filterModel` (`listingColumns.ts` `requestQuery`): AG starts the read before the page hears of the click.
 */
import type { ReadinessFamiliesPage, ReadinessMembersPage } from '@nexus/shared/listing-readiness'
import type { GridFilterModel } from '@nexus/shared/products-grid'
import type { IServerSideDatasource, IServerSideGetRowsParams } from '@/design-system/grid'

import { isSilence } from '@/components/no-answer/noAnswerWords'
import { transferApi } from '@/app/products/catalog-transfer/transferApi'
import { familiesParams, membersParams, MEMBER_PREVIEW_LIMIT, pageOfBlock, type ReadinessPageQuery } from './readinessQuery'
import { failedFamily, familyPreview, type ReadinessGridRow } from './readinessRows'
import type { SortEntry } from './listingColumns'

export type ReadinessTopLevel = { kind: 'families'; page: ReadinessFamiliesPage } | { kind: 'members'; page: ReadinessMembersPage }

/** The grid's sort and filters as one request carries them. */
export interface ReadinessGridModels { sortModel: readonly SortEntry[]; filterModel: GridFilterModel }

export interface ReadinessDatasourceOptions {
  /**
   * Read at request time, so a filter change followed by a refresh sends the new filters. `grid`: this request's own
   * sort and filters (AG's), which the page merges in where their columns exist.
   */
  getQuery: (grid: ReadinessGridModels) => ReadinessPageQuery
  /** A top-level read started (the live pill says "Updating…"). */
  onRequest?: () => void
  /** The latest top-level answer: the header, the tiles, the toolbar count and the chip labels read it. */
  onTopLevel: (top: ReadinessTopLevel) => void
  /**
   * A read of the page's own rows failed. `kept`: the rows of the last good answer stay on the screen. `before`: they answer the
   * question of before, because Nexus was silent when the new one was asked.
   */
  onError: (message: string, kept: boolean, before: boolean) => void
}

const ROOT = 'catalog-transfer/readiness/families'
/** Answers kept for a refresh that fails: the page on screen, and a few before it. */
const KEPT_ANSWERS = 12
const membersPath = (rootId: string) => `${ROOT}/${encodeURIComponent(rootId)}/members`

export function createReadinessDatasource({ getQuery, onRequest, onTopLevel, onError }: ReadinessDatasourceOptions): IServerSideDatasource<ReadinessGridRow> {
  let rootRequest = 0
  const kept = new Map<string, { rowData: ReadinessGridRow[]; rowCount: number }>()
  let screen: { startRow: number; answer: { rowData: ReadinessGridRow[]; rowCount: number } } | null = null
  const keep = (key: string, answer: { rowData: ReadinessGridRow[]; rowCount: number }) => {
    kept.delete(key)
    kept.set(key, answer)
    if (kept.size > KEPT_ANSWERS) kept.delete(kept.keys().next().value as string)
    return answer
  }
  const keepRoot = (key: string, startRow: number, answer: { rowData: ReadinessGridRow[]; rowCount: number }) => {
    screen = { startRow, answer }
    return keep(key, answer)
  }
  return {
    getRows: async (params: IServerSideGetRowsParams<ReadinessGridRow>) => {
      const { request } = params
      const query = getQuery({
        sortModel: (request.sortModel ?? []).map((e) => ({ colId: e.colId, sort: e.sort === 'desc' ? 'desc' : 'asc' })),
        filterModel: (request.filterModel ?? {}) as GridFilterModel,
      })
      const groupKeys = request.groupKeys ?? []
      const isRoot = groupKeys.length === 0
      const version = isRoot ? ++rootRequest : null
      if (isRoot) onRequest?.()
      const startRow = request.startRow ?? 0
      const endRow = request.endRow ?? startRow + query.pageSize
      const block = pageOfBlock(startRow, endRow, query.pageSize)
      const path = !isRoot
        // One more than the preview: the parent's own listing comes first and must not cost a variation.
        ? `${membersPath(String(groupKeys[groupKeys.length - 1]))}?${membersParams(query, MEMBER_PREVIEW_LIMIT + 1, 0)}`
        // One family's own page: its members, flat, paged by the pager.
        : query.parent ? `${membersPath(query.parent)}?${membersParams(query, endRow - startRow, startRow)}`
          : `${ROOT}?${familiesParams(query, block.page, block.pageSize)}`
      try {
        if (isRoot && query.parent) {
          const page = await transferApi<ReadinessMembersPage>(path)
          if (version === rootRequest) onTopLevel({ kind: 'members', page })
          params.success(keepRoot(path, startRow, { rowData: page.rows, rowCount: page.total }))
          return
        }
        if (isRoot) {
          const page = await transferApi<ReadinessFamiliesPage>(path)
          // The answer lands BEFORE the rows, so the chip labels and the destinations order are current when cells draw.
          if (version === rootRequest) onTopLevel({ kind: 'families', page })
          params.success(keepRoot(path, startRow, { rowData: page.rows.slice(block.skip, block.skip + block.take), rowCount: page.total }))
          return
        }
        // An open family: the capped preview, then the footer that closes the block.
        const rootId = String(groupKeys[groupKeys.length - 1])
        const members = await transferApi<ReadinessMembersPage>(path)
        const rows = familyPreview(rootId, members, MEMBER_PREVIEW_LIMIT)
        params.success(keep(path, { rowData: rows, rowCount: rows.length }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const own = kept.get(path)
        const last = own ?? (isRoot && isSilence(message) && screen?.startRow === startRow ? screen.answer : undefined)
        if (isRoot && version === rootRequest) onError(message, !!last, !own && !!last)
        // Never AG's failed-block state: its cells say "ERR" where the page can keep the rows or say what failed.
        if (last) params.success(last)
        else if (isRoot) params.success({ rowData: [], rowCount: 0 })
        else params.success({ rowData: [failedFamily(String(groupKeys[groupKeys.length - 1]), message)], rowCount: 1 })
      }
    },
  }
}
