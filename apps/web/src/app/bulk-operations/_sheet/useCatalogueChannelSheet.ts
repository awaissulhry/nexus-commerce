'use client'

/**
 * A channel × market view's data (PAGE-3): the studio's own channel read (`useChannelSheet`, fed this page's read —
 * contract C3) and the studio's ONE channel writer (`useChannelSheetWriter`, PAGE-3a), with this page's sender: the same
 * `catalogueBulkPost` as the Shared product view (`startDrafts: false`, whole families of at most 25 products per request,
 * each part counted first against the cap) and a read-back of only the touched families, with the same scope and
 * `columns=`. No draft listing is ever started from here: a row with no listing here takes no value (the read holds it).
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { CellSaveTracker, type GridApi } from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'
import { useChannelSheet } from '@/app/products/[id]/edit/_studio/sheet/channel/useChannelSheet'
import { useChannelSheetWriter } from '@/app/products/[id]/edit/_studio/sheet/channel/useChannelSheetWriter'
import { keepUnsettledCells } from '@/app/products/[id]/edit/_studio/sheet/channel/saveSettle'
import { withRowIdentity } from '@/app/products/[id]/edit/_studio/sheet/channel/rows'
import type { ChannelScopeChannel, ChannelScopePage, ChannelSheetRow } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import type { CatalogueRead } from './catalogueRead'
import { addSends, createCatalogueBulkPost, NO_SENDS, type CatalogueSends } from './catalogueBulkPost'
import { countReach, saveWithoutDrafts } from './catalogueSenders'
import { catalogueSheetUrl, type CatalogueSheetAddress } from './catalogueSheetUrl'
import type { SentNote } from './useCatalogueSheet'

/** The channel read as this page gets it: the studio's channel page plus the page's own facts (counts, notes). */
export type CatalogueChannelRead = ChannelScopePage & Pick<CatalogueRead, 'families' | 'page' | 'totals'> & {
  meta: ChannelScopePage['meta'] & CatalogueRead['meta']
}

export interface CatalogueChannelSheetOptions extends Omit<CatalogueSheetAddress, 'base' | 'channel'> {
  channel: ChannelScopeChannel
  getGridApi: () => GridApi<ChannelSheetRow> | null
  onRefused: (refusals: ReadonlyArray<{ rowId: string; colId: string; reason?: string }>) => unknown
  /** A save was confirmed (the footer's "Saved 14:02"). */
  onSaved: (at: string) => void
}

/** No save reporter on this page: the footer's save status is the sheet's own (`useSheetSaveStatus`). */
const NO_REPORTER = { pending: () => undefined, resolved: () => undefined }
const NO_LISTINGS_STARTED = { current: () => undefined }

export function useCatalogueChannelSheet(options: CatalogueChannelSheetOptions) {
  const { channel, accountId, market, locale, page, limit, search, status, productTypes, brands, listed, follows, priceMin, priceMax, stock, columns, getGridApi } = options
  const address = useMemo<CatalogueSheetAddress>(() => ({ base: getBackendUrl(), channel, accountId, listed, follows, market, locale, page, limit, search, status, productTypes, brands, priceMin, priceMax, stock, columns }),
    [channel, accountId, listed, follows, market, locale, page, limit, search, status, productTypes, brands, priceMin, priceMax, stock, columns])
  const read = useMemo(() => ({ url: (rootIds?: readonly string[]) => catalogueSheetUrl(address, rootIds) }), [address])
  const { data: loaded, loading, switching, error, reload, refresh } = useChannelSheet({ read, channel, marketplace: market, locale, accountId: accountId ?? undefined })
  const data = loaded as CatalogueChannelRead | null

  /* A server row keeps its grid row object across reads (an edit settled in place survives a quiet re-read). */
  const rowObjects = useRef(new WeakMap<object, ChannelSheetRow>())
  const rows = useMemo(() => (data ? withRowIdentity(data.rows, data.aliases, rowObjects.current) : []), [data])
  const dataRef = useRef(data)
  dataRef.current = data
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  const [tracker] = useState(() => new CellSaveTracker())
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  /* A quiet re-read waits only for edits still on their way; a refused cell keeps the value it shows (the studio's rule). */
  const quietRefresh = useCallback((canApply: () => boolean) => refreshRef.current(canApply, (next) => keepUnsettledCells(next, rowsRef.current,
    (rowId, colId) => tracker.get(rowId, colId)?.state, (rowId, colId, words) => tracker.set(rowId, colId, 'refused', words))), [tracker])

  /* The sender: one operation's requests (rounds, parts) add their counts under the operation's id. */
  const [sent, setSent] = useState<SentNote | null>(null)
  const onSent = useCallback((operation: string, sends: CatalogueSends) => {
    setSent((previous) => ({ operation, at: Date.now(), sends: previous?.operation === operation ? addSends(previous.sends, sends) : sends }))
  }, [])
  const familyOf = useCallback((productId: string) => {
    const row = rowsRef.current.find((r) => r.id === productId)
    return row ? row.parentId ?? row.id : null
  }, [])
  // A family is never split across pages: its rows on the sheet are all its members (SAFE-4 counts them all).
  const familySize = useCallback((family: string) => rowsRef.current.filter((r) => r.id === family || r.parentId === family).length, [])
  const bulkPost = useMemo(() => createCatalogueBulkPost({ familyOf, familySize, save: saveWithoutDrafts, reach: countReach, onSent }), [familyOf, familySize, onSent])

  const savedAtRef = useRef(options.onSaved)
  savedAtRef.current = options.onSaved
  const writeInstanceId = useId()
  /* The read-back after a lost answer: only the touched families, with this page's scope and columns=. */
  const addressRef = useRef(address)
  addressRef.current = address
  const { writer, followUp, writeSeq } = useChannelSheetWriter({
    channel, marketplace: market, accountId: accountId ?? undefined, locale, writeInstanceId, tracker, getGridApi, dataRef, rowsRef,
    reporterRef: { current: NO_REPORTER }, savedAtRef, onListingsCreatedRef: NO_LISTINGS_STARTED,
    // No readiness menu on this page: the rows' own Readiness cells are read again with the quiet re-read.
    onMasterTouched: () => undefined, refreshReadinessSoonRef: { current: () => undefined },
    quietRefresh, onRefused: options.onRefused,
    readBackUrl: (requests) => catalogueSheetUrl(addressRef.current, [...new Set(requests.map((r) => r.row?.parentId ?? r.row?.id ?? r.rowId.replace(/^[^:]*:/, '')))]),
    post: () => bulkPost,
  })
  return { data, rows, rowsRef, dataRef, loading, switching, error, reload, quietRefresh, tracker, writer, followUp, writeSeq, writeInstanceId, sent: sent ?? { operation: '', sends: NO_SENDS, at: 0 } }
}
