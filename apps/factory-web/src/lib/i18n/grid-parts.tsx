'use client'

import { useCallback, useMemo, type ComponentProps } from 'react'
import { LoadedRowsSelectionHeader as DsLoadedRowsSelectionHeader, type NexusGridProps } from '@nexus/ui/grid'
import { createTranslator, catalogueFor, type Reader } from './messages'
import type { Locale } from './locales'
import { readsLists } from './program-lists'
import { useLocale, useReader } from './provider'

readsLists('ds-words')

/**
 * The grid's own words in the person's language: the menu of a column ("Pin column"), the menu of a cell ("Copy"), an empty list, and what a screen reader says
 * of a tick, an order and a menu. The design system's grid speaks English; here are the words of `ds-words` (`grid.*`) for it. A page takes `NexusGrid`
 * from `#table` (lib/table), which gives it these words, and the tick of the loaded rows from here, never from @nexus/ui/grid (a test holds it). Kept apart from
 * ds-parts.tsx: that one is on every page.
 */
type Reach = 'all' | 'filtered' | 'currentPage'
const REACHES: readonly Reach[] = ['all', 'filtered', 'currentPage']

const CACHE = new Map<string, Readonly<Record<string, string>>>()

/** `reach`: how far the tick over the list goes, as the grid's `rowSelection.selectAll` says it. */
export function gridTextFor(locale: Locale, reader: Reader, reach: Reach): Readonly<Record<string, string>> {
  const id = `${locale}:${reader}:${reach}`
  let text = CACHE.get(id)
  if (!text) {
    const words = catalogueFor(locale, 'ds-words', reader)
    const t = createTranslator(locale, words)
    const own = Object.keys(words).filter((key) => key.startsWith('grid.text.')).map((key): [string, string] => [key.slice('grid.text.'.length), t(key)])
    text = Object.freeze({ ...Object.fromEntries(own), ariaHeaderSelection: t(`grid.reach.${reach}.name`), ariaRowSelectAll: t(`grid.reach.${reach}.hint`) })
    CACHE.set(id, text)
  }
  return text
}

const reachOf = (rowSelection: unknown): Reach => {
  const asked = rowSelection && typeof rowSelection === 'object' ? (rowSelection as { selectAll?: Reach }).selectAll : undefined
  return REACHES.find((reach) => reach === asked) ?? 'all'
}

type Worded<T> = Pick<NexusGridProps<T>, 'rowSelection' | 'localeText' | 'noRowsOverlayComponentParams'>
/** The words of a table that has these props, as its props (lib/table/table.tsx); the page's own go before. The part that says "Nothing here" has a title of its own. */
export function useGridWords<T>({ rowSelection, localeText, noRowsOverlayComponentParams }: Worded<T>) {
  const text = gridTextFor(useLocale(), useReader(), reachOf(rowSelection))
  return useMemo(
    () => ({ localeText: localeText ? { ...text, ...localeText } : text, noRowsOverlayComponentParams: noRowsOverlayComponentParams ?? { title: localeText?.['noRowsToShow'] ?? text['noRowsToShow'] } }),
    [text, localeText, noRowsOverlayComponentParams],
  )
}

/** The tick over a list that reads on as one goes down: every row that is there now. */
export function LoadedRowsSelectionHeader(props: ComponentProps<typeof DsLoadedRowsSelectionHeader>) {
  const locale = useLocale()
  const reader = useReader()
  const name = useMemo(() => createTranslator(locale, catalogueFor(locale, 'ds-words', reader))('grid.loaded'), [locale, reader])
  // The part names its tick itself and takes no words; the name is a fixed one, so it is never written over again.
  const named = useCallback((host: HTMLSpanElement | null) => void host?.querySelector('input')?.setAttribute('aria-label', name), [name])
  return (
    <span ref={named} style={{ display: 'contents' }}>
      <DsLoadedRowsSelectionHeader {...props} />
    </span>
  )
}
