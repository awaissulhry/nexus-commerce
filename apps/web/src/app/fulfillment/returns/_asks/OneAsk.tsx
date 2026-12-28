'use client'

/** One question about a return that is known only by its id: from the order window ("Pay back") and from a chat. It reads the return first. */
import { useState } from 'react'
import { Button } from '@/design-system/primitives'
import { Reading } from '../_parts/parts'
import { ReturnWindow } from '../_window/ReturnWindow'
import type { ReturnTab } from '../_window/returnDoor'
import { useReturn } from '../_window/useReturn'
import { AskWindow, type AskKind } from './ask'
import { Compare } from './Compare'
import { Pay } from './Pay'

export function PayOneReturn({ returnId, onClose }: { returnId: string; onClose: () => void }) {
  const { data, error, refresh } = useReturn(returnId)
  const [kind, setKind] = useState<AskKind>('pay')
  const [open, setOpen] = useState(false)
  if (open) return <ReturnHere returnId={returnId} onClose={onClose} />
  if (!data) return <AskWindow title="Pay the money back" size="xl" busy={false} onClose={onClose}><Reading error={error} again={() => void refresh()} /></AskWindow>
  // A channel that never answered, or a return that cannot be paid now: said, with the way to see it.
  if (kind === 'compare' || data.row.verb?.id === 'compare') return <Compare row={data.row} onClose={onClose} onNext={setKind} />
  if (data.acts.pay.held) return <AskWindow title="Nothing to pay here now" about={data.row.number} size="sm" busy={false} onClose={onClose} no="Close" main={<Button variant="primary" onClick={() => setOpen(true)}>Open the return</Button>}><p>{data.acts.pay.held}</p></AskWindow>
  return <Pay row={data.row} onClose={onClose} onNext={setKind} />
}
/** The one return window over another window: its tab lives here and not in the address. */
export function ReturnHere({ returnId, onClose }: { returnId: string; onClose: () => void }) {
  const [at, setAt] = useState<{ id: string; tab: ReturnTab }>({ id: returnId, tab: 'overview' })
  return <ReturnWindow inOrder returnId={at.id} tab={at.tab} onGo={(id) => setAt({ id, tab: 'overview' })} onTab={(tab) => setAt((was) => ({ ...was, tab }))} onClose={onClose} />
}
