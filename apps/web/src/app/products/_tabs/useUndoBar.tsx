'use client'

/** What happened, with Undo beside it. `undo` answers a problem in words, or null when everything is back. */
import { useCallback, useMemo, type ReactNode } from 'react'
import { useToast } from '@/design-system/components'
import { UndoMessage } from '../next/UndoMessage'

export function useSay() {
  const { toast } = useToast()
  const done = useCallback((words: string, undo?: () => Promise<string | null>, more?: ReactNode) => {
    if (!undo && !more) { toast(words, 'success'); return }
    toast(<>{undo ? <UndoMessage words={words} onUndo={undo} /> : words}{more}</>, 'success', { duration: 12_000 })
  }, [toast])
  const failed = useCallback((words: string) => { if (words) toast(words, 'danger', { duration: 12_000 }) }, [toast])
  // One object for as long as the page lives: the columns of a grid hang on it, and new columns take the focus away.
  return useMemo(() => ({ done, failed }), [done, failed])
}
