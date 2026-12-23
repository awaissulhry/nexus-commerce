'use client'

import { useState } from 'react'
import { FilePlus2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../lib/i18n/provider'
import { WithMessages } from '../i18n'
import { AddPaperWindow } from './AddPaperWindow'
import { ADD_PAPER_NS } from './model'

/** "Add the paper…" beside what waits for it: the window opens over the page, and the page goes on when the paper is in. */
export function AddPaperAct({ styleId, workOrderId, onAdded }: { readonly styleId: string; readonly workOrderId: string | null; readonly onAdded: (all: boolean) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <WithMessages namespaces={[ADD_PAPER_NS]}>
      <Act onOpen={() => setOpen(true)} />
      {open ? <AddPaperWindow styleId={styleId} workOrderId={workOrderId} onAdded={onAdded} onClose={() => setOpen(false)} /> : null}
    </WithMessages>
  )
}

function Act({ onOpen }: { readonly onOpen: () => void }) {
  const t = useT(ADD_PAPER_NS)
  return (
    <Button size="sm" variant="primary" onClick={onOpen}>
      <FilePlus2 size={14} aria-hidden /> {t('act')}
    </Button>
  )
}
