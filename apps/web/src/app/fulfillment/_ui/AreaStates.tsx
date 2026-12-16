'use client'

/**
 * ISR v2 (P2 §1a, Addendum 1) — the two state banners every Fulfillment area page shares. Same words on all pages.
 *
 *   <RefreshFailedBanner thing="the stock" error={live.refreshFailed} at={live.updatedAt} onRetry={live.refresh} />
 *     a refresh of data already on screen failed: one warning Banner "Could not refresh the stock", the server's words
 *     + when the shown data was read, one "Try again"; the page keeps its data (words: `_lib/readErrorWords.ts`)
 *   <ConflictBanner sentence={answer.error} onReload={load} />
 *     a 409: one danger Banner with the server's own sentence, one "Load the new numbers"
 *
 * No error / no sentence → nothing. A read that failed with nothing on screen is `ReadError` (its EmptyState form).
 */
import { Banner, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { refreshFailedTitle, refreshFailedWords } from '../_lib/readErrorWords'

export interface RefreshFailedBannerProps {
  /** A noun phrase with its article: "the stock". */
  thing: string
  /** The server's words; empty = no error, nothing drawn. */
  error: string | null | undefined
  /** When the shown data was read (the banner says so). */
  at?: string | number | Date | null
  onRetry: () => void
  /** A read is running: Try again is held with "Reading…". */
  reading?: boolean
}

/** The refresh failed, the data stays: a warning banner (role=status) with one "Try again". */
export function RefreshFailedBanner({ thing, error, at, onRetry, reading }: RefreshFailedBannerProps) {
  const narrow = useNarrow()
  if (!error) return null
  const retry = <Button size="sm" variant="secondary" touch={narrow} onClick={onRetry} heldReason={reading ? 'Reading…' : null}>Try again</Button>
  return <Banner tone="warning" title={refreshFailedTitle(thing)} action={retry}>{refreshFailedWords(error, at)}</Banner>
}

export interface ConflictBannerProps {
  /** The server's own sentence from the 409 answer; empty = nothing drawn. */
  sentence: string | null | undefined
  onReload: () => void
  /** A read is running: the button is held with "Reading…". */
  reading?: boolean
}

/** A 409: the change was refused because the numbers moved. A danger banner (role=alert) with one "Load the new numbers". */
export function ConflictBanner({ sentence, onReload, reading }: ConflictBannerProps) {
  const narrow = useNarrow()
  const words = sentence?.trim()
  if (!words) return null
  const reload = <Button size="sm" variant="secondary" touch={narrow} onClick={onReload} heldReason={reading ? 'Reading…' : null}>Load the new numbers</Button>
  return <Banner tone="danger" title={words} action={reload} />
}
