'use client'

/** What a press did, in one sentence, with Undo where it can be taken back; and what went wrong. Everything reads again after an Undo. */
import { useMemo, type ReactNode } from 'react'
import { useToast } from '@/design-system/components'
import { UndoWords } from '../../../insights/_parts/UndoWords'
import { changedReturn } from '../_window/useReturn'

export interface Told { done: (words: string, undo?: () => Promise<string | null>, tone?: 'success' | 'warning') => void; fail: (words: ReactNode) => void }
export function useTold(): Told {
  const { toast } = useToast()
  return useMemo(() => ({
    done: (words, undo, tone = 'success') => toast(undo ? <UndoWords words={words} undo={async () => { const wrong = await undo(); changedReturn(null); return wrong }} /> : words, tone, { duration: undo ? 10_000 : 7_000 }),
    fail: (words) => toast(words, 'danger', { duration: 9_000 }),
  }), [toast])
}
