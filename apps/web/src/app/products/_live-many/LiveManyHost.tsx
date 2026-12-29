'use client'

/**
 * Stands in the band of Products: opens "Read from the shop" when `openReadLive(ids)` asks for it. What came in can still be taken
 * back for some seconds after the window is closed.
 */
import { useCallback } from 'react'
import { useToast } from '@/design-system/components'
import dynamic from 'next/dynamic'
import { WithToasts } from '../_tabs/TabsPage'
import { UndoMessage } from '../next/UndoMessage'
import { takenWords } from './model'
import { closeReadLive, useReadLiveAsk } from './readLive'
import type { Taken } from './useReadLive'

const LiveMany = dynamic(() => import('./LiveMany').then((m) => m.LiveMany), { ssr: false })

function Inside({ onSaved }: { onSaved?: () => void }) {
  const ids = useReadLiveAsk(), { toast } = useToast()
  const close = useCallback((taken: Taken | null) => { closeReadLive(); if (taken) toast(<UndoMessage words={takenWords(taken.n)} onUndo={taken.undo} />, 'success', { duration: 12_000 }) }, [toast])
  return ids && <LiveMany key={ids.join()} ids={ids} onClose={close} onSaved={onSaved} />
}
export function LiveManyHost({ onSaved }: { /** Something changed in Nexus, or was taken back. */ onSaved?: () => void }) {
  return <WithToasts><Inside onSaved={onSaved} /></WithToasts>
}
