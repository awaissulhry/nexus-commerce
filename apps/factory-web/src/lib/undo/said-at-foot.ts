'use client'

import { useLayoutEffect, useRef } from 'react'
import { useToast } from '@nexus/ui/components'

/**
 * What an act did, said at the foot of the page, where every message stands. As a line at the top of a page it stood out of sight when the person had
 * scrolled, and it pushed all under it down. `words`: the sentence, null when there is none; `onSaid` takes the line away, before it was drawn once.
 * Without `onSaid` (a page that only shows) nothing is said here and the line stays.
 */
export function useSaidAtFoot(words: string | null, onSaid: (() => void) | undefined): void {
  const { toast } = useToast()
  const said = useRef(onSaid)
  said.current = onSaid
  useLayoutEffect(() => {
    if (words === null || !said.current) return
    toast(words, 'success')
    said.current()
  }, [words, toast])
}
