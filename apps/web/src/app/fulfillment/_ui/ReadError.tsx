'use client'

/**
 * Outbound v2 — THE failed-read state of every Outbound page (lead ruling R-V1). Words in `_lib/readErrorWords.ts`.
 *
 *   <ReadError thing="the ship queue" error={read.error} shown={rows.length > 0} at={read.at} onRetry={load} reading={reading} />
 *
 *   shown = false → DS EmptyState: "Could not read the ship queue", the server's words, one "Try again"
 *   shown = true  → one warning Banner: "Could not refresh the ship queue", the server's words + when the shown data was
 *                   read, one "Try again"; the page keeps its data
 *   no error      → nothing
 *   a missing right (403) → "You cannot see the ship queue", whom to ask, no "Try again"
 *
 * One per failed read: where several reads fail together, render ONE ReadError (the page's main read).
 */
import { AlertTriangle, Lock } from 'lucide-react'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { isNoRight, NO_RIGHT_WORDS, noRightTitle, readErrorForm, readFailedTitle, refreshFailedTitle, refreshFailedWords } from '../_lib/readErrorWords'

export interface ReadErrorProps {
  /** A noun phrase with its article: "the ship queue". */
  thing: string
  /** The server's words (`readAnswerWords` / `thrownWords`); empty = no error, nothing drawn. */
  error: string | null | undefined
  /** Data from an earlier read is on screen (then a banner, and the data stays). */
  shown: boolean
  /** When the shown data was read (the banner says so). */
  at?: string | number | Date | null
  onRetry: () => void
  /** A read is running: Try again is held with "Reading…". */
  reading?: boolean
}

export function ReadError({ thing, error, shown, at, onRetry, reading }: ReadErrorProps) {
  const narrow = useNarrow()
  const form = readErrorForm(error, shown)
  if (!form) return null
  // A missing right is no failure: no "Try again", and it says who can help.
  if (isNoRight(error)) return <EmptyState icon={<Lock size={20} aria-hidden />} title={noRightTitle(thing)} description={NO_RIGHT_WORDS} />
  const retry = <Button size="sm" variant="secondary" touch={narrow} onClick={onRetry} heldReason={reading ? 'Reading…' : null}>Try again</Button>
  if (form === 'banner') {
    return <Banner tone="warning" title={refreshFailedTitle(thing)} action={retry}>{refreshFailedWords(error ?? '', at)}</Banner>
  }
  return <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title={readFailedTitle(thing)} description={error} action={retry} />
}
