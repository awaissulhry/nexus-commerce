'use client'

/** What a press did, in one sentence, with Undo where it can be taken back; and what went wrong. Everything reads again after an Undo. */
import { useMemo } from 'react'
import { useToast } from '@/design-system/components'
import { UndoWords } from '../../insights/_parts/UndoWords'
import { changedOrder } from '../_window/useOrder'

export interface Told { done: (words: string, undo?: () => Promise<string | null>) => void; fail: (words: string) => void }
export function useTold(): Told {
  const { toast } = useToast()
  return useMemo(() => ({
    done: (words, undo) => toast(undo ? <UndoWords words={words} undo={async () => { const wrong = await undo(); changedOrder(null); return wrong }} /> : words, 'success', { duration: undo ? 10_000 : 6_000 }),
    fail: (words) => toast(words, 'danger', { duration: 9_000 }),
  }), [toast])
}
