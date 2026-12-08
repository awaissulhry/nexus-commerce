'use client'

/**
 * The bulk sheet's data: the studio's `useMasterSheet` (the same writer, tracker, read-back and quiet re-read), fed this
 * page's read (contract C3: the page on screen, and a read-back of only the touched families with the same scope and
 * `columns=`) and this page's sender (`catalogueBulkPost`: `startDrafts: false`, whole families of at most 25 products
 * per request, each part counted first against the cap, the counts of what was sent).
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { useMasterSheet, type UseMasterSheetOptions } from '@/app/products/[id]/edit/_studio/sheet/master/useMasterSheet'
import type { CatalogueRead } from './catalogueRead'
import { addSends, createCatalogueBulkPost, NO_SENDS, type CatalogueSends } from './catalogueBulkPost'
import { countReach, saveWithoutDrafts } from './catalogueSenders'
import { catalogueSheetUrl, type CatalogueSheetAddress } from './catalogueSheetUrl'

export interface CatalogueSheetOptions extends Omit<CatalogueSheetAddress, 'base'> {
  onWriteStart?: UseMasterSheetOptions['onWriteStart']
  onWriteEnd?: UseMasterSheetOptions['onWriteEnd']
  onSettled?: UseMasterSheetOptions['onSettled']
  onRefused?: UseMasterSheetOptions['onRefused']
}

/** What the last operation sent (summed over its requests), and when it was answered. */
export interface SentNote { operation: string; sends: CatalogueSends; at: number }

export function useCatalogueSheet(options: CatalogueSheetOptions) {
  const { market, locale, page, limit, search, status, productTypes, brands, missing, noBase, listedOn, priceMin, priceMax, stock, columns } = options
  const address = useMemo<CatalogueSheetAddress>(() => ({ base: getBackendUrl(), market, locale, page, limit, search, status, productTypes, brands, missing, noBase, listedOn, priceMin, priceMax, stock, columns }),
    [market, locale, page, limit, search, status, productTypes, brands, missing, noBase, listedOn, priceMin, priceMax, stock, columns])
  const read = useMemo(() => ({ url: (rootIds?: readonly string[]) => catalogueSheetUrl(address, rootIds) }), [address])

  /* A product's family, from the rows on screen, for cutting an operation at family borders. Read at send time. */
  const familyRef = useRef<(productId: string) => string | null>(() => null)
  const [sent, setSent] = useState<SentNote | null>(null)
  const onSent = useCallback((operation: string, sends: CatalogueSends) => {
    // One operation can leave as several requests (rounds, parts): their counts add up under the operation's id.
    setSent((previous) => ({ operation, at: Date.now(), sends: previous?.operation === operation ? addSends(previous.sends, sends) : sends }))
  }, [])
  const familySizeRef = useRef<(family: string) => number>(() => 0)
  const post = useMemo(() => createCatalogueBulkPost({ familyOf: (id) => familyRef.current(id), familySize: (family) => familySizeRef.current(family), save: saveWithoutDrafts, reach: countReach, onSent }), [onSent])

  const state = useMasterSheet<CatalogueRead>({
    read, market, locale, post,
    onWriteStart: options.onWriteStart, onWriteEnd: options.onWriteEnd, onSettled: options.onSettled, onRefused: options.onRefused,
  })
  familyRef.current = (productId) => {
    const row = state.sheet?.rows.find((r) => r.id === productId)
    return row ? row.parentId ?? row.id : null
  }
  // A family is never split across pages, so its rows on the sheet are all its members (SAFE-4 counts them all).
  familySizeRef.current = (family) => state.sheet?.rows.filter((r) => r.id === family || r.parentId === family).length ?? 0
  return { ...state, sent: sent ?? { operation: '', sends: NO_SENDS, at: 0 } }
}
