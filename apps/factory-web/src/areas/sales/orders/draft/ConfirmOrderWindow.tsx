'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { isApiError } from '../../../../lib/api/errors'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { todayIn } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { DRAFT_NS, DraftDoorProvider, useDraftWords } from '../../../../lib/order-draft/words'
import { useFlowWords } from '../record/flow-words'
import { confirmDraft, officeDraftPort, readOfficeRequest, type ConfirmAnswer } from './api'
import { readStyleChoices } from '../confirm-row/api'
import type { StyleChoice } from '../confirm-row/view/ConfirmLines'
import { useConfirmOrder } from './use-confirm-order'
import { useConfirmUndo } from './use-confirm-undo'
import { ConfirmOrderWindowView } from './view/ConfirmOrderWindowView'
import { useReadFirst } from '../../../../lib/read-first/read-first'
import { MadeNotes } from './view/MadeNotes'
import { pictureReader } from '../../../../lib/record-picture/api' // owr-s2-4 step 5 (O13)

export interface ConfirmOrderWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The Draft or Sent order (the PortalOrderRequest id). */
  readonly requestId: string
  /** After the confirm: what it made (the order, or a quote for a custom size); the window has closed. */
  readonly onConfirmed?: (made: ConfirmAnswer['made']) => void
  /** The Undo was answered (undone, or no): the page reads again. */
  readonly onUndone?: () => void
}

/**
 * owb-of5 step 4 — THE Confirm window for a page that does not hold the draft (the orders sheet, Incoming, Today, a customer's page): it reads
 * the draft and the customer's styles itself, then draws the same window the draft page draws (ConfirmOrderWindowView through useConfirmOrder).
 * One command, today's `…/confirm`; what it made is told, and the message with Undo stands at the foot of the page that opened it.
 */
export function ConfirmOrderWindow(props: ConfirmOrderWindowProps) {
  if (!props.open) return null
  return (
    <WithMessages namespaces={[DRAFT_NS, 'ds-words']}>
      <DraftDoorProvider door="office">
        <ConfirmOrderContainer {...props} />
      </DraftDoorProvider>
    </WithMessages>
  )
}

function ConfirmOrderContainer({ onClose, requestId, onConfirmed, onUndone }: ConfirmOrderWindowProps) {
  const api = useOfficeApi()
  const pictures = useMemo(() => pictureReader(api), [api]) // owr-s2-4 step 5 (O13): the order's picture, the ONE batch read
  const session = useOfficeSession()
  const { t, locale } = useDraftWords()
  const f = useFlowWords()
  const today = useMemo(() => todayIn(), [])
  const port = useMemo(() => officeDraftPort(api), [api])
  const [record, setRecord] = useState<DraftRecord | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [styles, setStyles] = useState<readonly StyleChoice[] | null>(null)
  // owr-s2-30 (look round 5, M-2): the customer's short name for the card's line ("Volta Riders · 1 piece"), from the office read.
  const [customer, setCustomer] = useState<string | null>(null)
  const [customerId, setCustomerId] = useState<string | null>(null)
  const recordRef = useRef<DraftRecord | null>(null)
  recordRef.current = record

  useEffect(() => {
    const abort = new AbortController()
    setRecord(null)
    setProblem(null)
    port
      .read(requestId, abort.signal)
      .then(setRecord)
      .catch((error: unknown) => setProblem(isApiError(error) && error.message ? error.message : 'cf.readFailed'))
    readOfficeRequest(api, requestId, abort.signal)
      .then((office) => {
        setCustomer(office.request.party.name || null)
        setCustomerId(office.request.party.id)
        return office
      })
      .then((office) => readStyleChoices(api, office.request.party.id, abort.signal).then(setStyles))
      .catch(() => setStyles([]))
    return () => abort.abort()
  }, [api, port, requestId])

  // In a run of several orders the next one opens in this window by itself: it takes a yes once it is read and has stood here for a moment, and never
  // from the key or the click that answered the one before.
  const { waits } = useReadFirst(record?.request.id ?? null)
  const [made, setMade] = useState<ConfirmAnswer['made'] | null>(null)
  const confirmed = useConfirmUndo(onUndone)
  const finish = (answer: ConfirmAnswer['made']) => {
    onConfirmed?.(answer)
    onClose()
    // After the window is gone: an open window makes the message under it dead.
    if (answer.as === 'ORDER' && answer.salesOrderId !== null) confirmed({ orderId: answer.salesOrderId, number: answer.number, told: answer.told, confirmed: answer.confirmed, waitsFor: answer.waitsFor })
  }
  const confirm = useConfirmOrder({
    api,
    record,
    companyId: session.company?.id ?? null,
    customerId,
    mayMake: session.permissions.includes('product.styles.manage'),
    locale,
    today,
    send: (body) => confirmDraft(api, requestId, { version: recordRef.current?.request.version ?? 0, ...body }),
    // What the order made says beside it is read before the window goes (Incoming and the sheet open the next order's right after).
    onDone: (made) => (made.warnings.length + made.dropped.length > 0 ? setMade(made) : finish(made)),
    onReread: () => void port.read(requestId).then(setRecord).catch(() => undefined), // gh-s1-quote (D6): it changed meanwhile
  })
  // The window opens on the draft as soon as it is read.
  const opened = useRef(false)
  useEffect(() => {
    if (record && !opened.current) {
      opened.current = true
      confirm.actions.onOpen?.()
    }
  }, [record, confirm.actions])

  const leave = () => {
    if (confirm.state?.busy) return
    confirm.actions.onClose?.()
    onClose()
  }
  if (made) {
    const read = () => finish(made)
    return (
      <Modal
        open
        size="md"
        onClose={read}
        title={t(made.as === 'QUOTE' ? 'cf.doneQuote' : 'cf.done', { number: made.number })}
        footer={
          <Button variant="primary" onClick={read}>
            {f('cf.madeRead')}
          </Button>
        }
      >
        <MadeNotes made={made} />
      </Modal>
    )
  }
  if (!record || !confirm.state) {
    return (
      <Modal
        open
        size="md"
        onClose={onClose}
        title={f('cf.windowTitle')}
        footer={
          <Button variant="secondary" onClick={onClose}>
            {t('pc.cancel')}
          </Button>
        }
      >
        {problem ? <Banner tone="danger" title={problem === 'cf.readFailed' ? f('cf.readFailed') : problem} /> : <Skeleton height={96} />}
      </Modal>
    )
  }
  return (
    <ConfirmOrderWindowView
      model={{ record, confirm: confirm.state, lines: confirm.lines, styles, writeHeld: !session.permissions.includes('orders.manage') ? t('save.readonly') : waits ? f('cr.reading') : null, today, picture: { read: pictures } /* owr-s2-4 step 5 (O13): the ONE batch read */, customer /* owr-s2-30 (M-2) */, mayQuote: session.permissions.includes('quotes.manage'), ahead: confirm.ahead, prefix: companyPrefix(session.company?.code ?? '') }}
      actions={{ ...confirm.actions, onClose: leave }}
    />
  )
}
