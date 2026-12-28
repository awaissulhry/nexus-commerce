'use client'

/** The small messages at the bottom: what was done, with its Undo, and what went wrong. */
import { useCallback } from 'react'
import { useToast } from '@/design-system/components'
import { UndoWords } from '../../insights/_parts/UndoWords'

/** "Done. Undo": `undo` answers with a problem in words, or null. */
export function useOffer(): (words: string, undo?: () => Promise<string | null>, after?: string) => void {
  const { toast } = useToast()
  return useCallback((words, undo, after) => toast(undo ? <UndoWords words={words} undo={undo} after={after} /> : words, 'success', { duration: undo ? 12_000 : 5_000 }), [toast])
}
export function useProblem(): (words: string) => void {
  const { toast } = useToast()
  return useCallback((words) => toast(words, 'danger', { duration: 9_000 }), [toast])
}
