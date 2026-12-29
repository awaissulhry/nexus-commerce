'use client'

/**
 * Stands once in a page with ticked products: shows "Copy to other markets" when a button asks for it (`openCopyMany(ids)`). What was
 * copied can still be taken back for some seconds after the window is closed; after that, in the window itself for a day.
 */
import { useCallback } from 'react'
import dynamic from 'next/dynamic'
import { useToast } from '@/design-system/components'
import { WithToasts } from '../_tabs/TabsPage'
import { UndoMessage } from '../next/UndoMessage'
import { closeCopyMany, useCopyManyAsk } from './ask'
import { copiedWords } from './model'
import type { Copied } from './useCopyMany'

const CopyMany = dynamic(() => import('./CopyMany').then((m) => m.CopyMany), { ssr: false })

function Inside({ onSaved }: { onSaved?: () => void }) {
  const ids = useCopyManyAsk(), { toast } = useToast()
  const close = useCallback((copied: Copied | null) => { closeCopyMany(); if (copied) toast(<UndoMessage words={copiedWords(copied.values, copied.products)} onUndo={copied.undo} />, 'success', { duration: 12_000 }) }, [toast])
  return ids && <CopyMany key={ids.join()} ids={ids} onClose={close} onSaved={onSaved} />
}
export function CopyManyHost({ onSaved }: { /** Something changed in Nexus, or was taken back. */ onSaved?: () => void }) {
  return <WithToasts><Inside onSaved={onSaved} /></WithToasts>
}
