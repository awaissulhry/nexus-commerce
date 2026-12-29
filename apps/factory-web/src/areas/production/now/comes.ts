import { useCallback, useRef, useState } from 'react'
import { STANDS_MS, useReadFirst } from '../../home/approvals/read-first'

/**
 * After an act on a row the next one opens by itself, with its buttons in the same place; and in the list it moves up under the pointer. The end of the last press
 * (a finger that stays on Enter, the second half of a double click) must never act on that one. A row that a person opened works at once.
 */
export function useComes(open: string | null): {
  /** The open row came by itself, a moment ago: its buttons do not work yet. */
  readonly settles: boolean
  /** A person opened this row. */
  readonly pick: (key: string) => void
  /** An act is done, and the rows are read again. */
  readonly acted: () => void
  /** Whether a button in the list that acts at once takes a press now. */
  readonly takes: () => boolean
} {
  const [picked, setPicked] = useState<string | null>(null)
  const actedAt = useRef(-STANDS_MS)
  const came = open !== null && open !== picked
  const { waits } = useReadFirst(came ? open : '')
  const acted = useCallback(() => void (actedAt.current = performance.now()), [])
  const takes = useCallback(() => performance.now() - actedAt.current >= STANDS_MS, [])
  return { settles: came && waits, pick: setPicked, acted, takes }
}
