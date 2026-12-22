'use client'

import { useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import { useLocale } from '../../../../lib/i18n/provider'
import { DRAFT_NS, DraftDoorProvider } from '../../../../lib/order-draft/words'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useNewLines, type NewLinesDone } from '../confirm-row/use-new-lines'
import { ConfirmNewLinesView } from '../confirm-row/view/ConfirmNewLinesView'
import { useFlowWords } from './flow-words'

export interface ConfirmNewLinesWindowProps {
  readonly orderId: string
  /** The new lines to confirm: one ("Confirm this line…") or all that wait ("Confirm all new lines…"). */
  readonly asks: readonly { readonly id: string }[]
  /** The window closes. `changed`: a line was confirmed or refused, so the order and its lines are read again. */
  readonly onDone: (changed: boolean) => void
}

/**
 * Session 2 PR 4 (O1; design 4w) — the Confirm window of new lines a customer asked for after Confirm, for the order's Lines tab. It reads
 * what it needs itself (the order, the lines as they are now), and says after it what the server did: the customer was asked to accept the
 * changed order, a size that was made in the nearest one. Mounted = open.
 */
export function ConfirmNewLinesWindow(props: ConfirmNewLinesWindowProps) {
  return (
    <WithMessages namespaces={[DRAFT_NS, 'ds-words']}>
      <DraftDoorProvider door="office">
        <ConfirmNewLines {...props} />
      </DraftDoorProvider>
    </WithMessages>
  )
}

function ConfirmNewLines({ orderId, asks, onDone }: ConfirmNewLinesWindowProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const f = useFlowWords()
  const { toast } = useToast()
  const opened = useRef(asks.map((ask) => ask.id)) // the window keeps the lines it was opened for, also when the page behind reads again
  const changed = useRef(false)
  const onConfirmed = ({ confirmed, kept }: NewLinesDone) => {
    const count = confirmed.lines.length
    toast([f('cn.done', { count }), confirmed.askedCustomer ? f('cn.customerAsked') : null].filter(Boolean).join(' '), 'success', { duration: 6000 })
    for (const warning of confirmed.warnings) toast(warning[locale], 'warning', { duration: 10_000 })
    if (kept !== null) toast(f(kept ? 'cn.kept' : 'cn.notKept'), kept ? 'success' : 'warning', { duration: 8000 })
    onDone(true)
  }
  const { model, actions } = useNewLines({
    api,
    orderId,
    ids: opened.current,
    companyId: session.company?.id ?? null,
    permissions: session.permissions,
    locale,
    onConfirmed,
    onRefused: (left) => {
      changed.current = true
      toast(f('cn.refused'), 'success')
      if (left === 0) onDone(true)
    },
  })
  return <ConfirmNewLinesView model={model} actions={actions} onClose={() => (model.busy ? undefined : onDone(changed.current || (model.ready && model.asked.length < opened.current.length)))} />
}
