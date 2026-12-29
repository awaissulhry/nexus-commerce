'use client'

/** Pack station › Box: the business's own box sizes (saved in Outbound › FBA, on a send). Picking one fills length, width and height; the weight stays as it is. */
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Menu, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { loadBoxSizes } from '../fba/send/BoxSizePicker'
import { boxWords } from '../fba/send/boxSizesModel'
import { SAVED_BOXES, savedBoxesHeld, type SavedBox, type SavedBoxesRead } from './packModel'

export function SavedBoxes({ onPick }: { onPick: (box: SavedBox) => void }) {
  const narrow = useNarrow()
  const [read, setRead] = useState<SavedBoxesRead>(null)
  useEffect(() => {
    const ac = new AbortController()
    loadBoxSizes(ac.signal).then(setRead)
      .catch(() => { if (!ac.signal.aborted) setRead({ ok: false }) })
    return () => ac.abort()
  }, [])
  const held = savedBoxesHeld(read)
  if (held || !read?.ok) return <Button size="sm" touch={narrow} heldReason={held}>{SAVED_BOXES} <ChevronDown size={13} aria-hidden /></Button>
  return (
    <Menu
      label={<>{SAVED_BOXES} <ChevronDown size={13} aria-hidden /></>}
      touch={narrow}
      triggerProps={{ className: 'nds-btn sm' }}
      items={read.sizes.map((x) => ({ id: x.id, label: x.name, description: boxWords(x), onSelect: () => onPick(x) }))}
    />
  )
}
