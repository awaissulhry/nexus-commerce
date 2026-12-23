'use client'

import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Check, Pencil } from 'lucide-react'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useFlowWords } from '../../../sales/orders/record/flow-words'
import { useFloorAsks } from '../../../sales/orders/record/production/use-floor-asks'
import { FloorDoneWindow } from '../../../sales/orders/record/view/production/FloorAsks'
import type { QueueItem } from '../model'
import { askOfRow, floorDoorsOf } from './model'

/**
 * A worker's question on Today, done from its row: "Give it to Dina" (one press: Dina is on the order and has it) and "Done — tell the worker…"
 * (one line, the worker reads it on the basket). The order page's own reads, acts and window (use-floor-asks, FloorDoneWindow); who may what is
 * the server's. Read when the row is drawn.
 */
export function FloorAskDoor(props: { readonly item: Pick<QueueItem, 'key' | 'record'>; readonly onDone: () => void }) {
  return (
    <WithMessages namespaces={['orders', 'design-desk', 'stock' /* the kit's unit words */]}>
      <Doors {...props} />
    </WithMessages>
  )
}

function Doors({ item, onDone }: { readonly item: Pick<QueueItem, 'key' | 'record'>; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const f = useFlowWords()
  const t = useT('orders')
  const d = useT('design-desk')
  const { toast } = useToast()
  const { model, actions } = useFloorAsks({
    api,
    orderId: item.record.id,
    enabled: true,
    setNotice: (notice) => void (notice && toast(t(notice.words.key, notice.words.params), notice.tone === 'danger' ? 'danger' : 'success')),
    onMoved: onDone,
  })
  const ask = askOfRow(item, model?.asks.value ?? null)
  if (!ask) return null
  const doors = floorDoorsOf(ask, session.permissions)
  return (
    <>
      {doors.giveTo ? (
        <Button size="sm" variant="primary" heldReason={model?.busy ? f('owr.floorAsk.giving') : null} onClick={() => doors.giveTo && actions.onGiveDesigner?.(doors.giveTo)}>
          <Pencil size={14} aria-hidden /> {f('owr.floorAsk.giveTo', { name: doors.giveTo.name })}
        </Button>
      ) : null}
      {doors.answer ? (
        <Button size="sm" variant="secondary" onClick={() => actions.onDoneOpen?.(ask.callId)}>
          <Check size={14} aria-hidden /> {d('floor.done')}
        </Button>
      ) : null}
      <FloorDoneWindow model={model} actions={actions} />
    </>
  )
}
