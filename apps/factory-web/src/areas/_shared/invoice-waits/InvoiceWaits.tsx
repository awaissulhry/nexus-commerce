'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { StepUpModal } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { isStepUpCancelled, useStepUp } from '../../finance/_shared/hooks'
import { abilitiesOf } from '../../finance/_shared/model'
import { makeDepositInvoice } from '../vat-check/api'
import { asksReason, vatProblem, type VatSaid } from '../vat-check/model'
import { readOrderWaits, type DepositWait } from './api'
import { InvoiceWaitsContext } from './slot'
import { InvoiceWaitsView } from './view/InvoiceWaitsView'

/** A paid deposit whose own invoice waits, with its cure; where no cure lets it go by itself, one press of who may issue invoices (a fresh code). */
export function InvoiceWaits({ wait, onDone }: { readonly wait: DepositWait; readonly onDone: () => void }) {
  return (
    <WithMessages namespaces={['invoice-waits', 'finance', 'finance-desk', 'vat-check']}>
      <Part wait={wait} onDone={onDone} />
    </WithMessages>
  )
}

function Part({ wait, onDone }: { readonly wait: DepositWait; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const f = useT('finance')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<VatSaid | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const locale = useLocale()
  const make = async () => {
    if (busy) return
    setBusy(true)
    setSaid(null)
    try {
      await ensureFresh('stepUp.sentence.issue')
      const key = newIdempotencyKey()
      const made = await guard('stepUp.sentence.issue', () => makeDepositInvoice(api, wait.depositRequestId, key, reason))
      setSaid({ tone: 'success', key: 'said.made', params: { number: made.map((invoice) => invoice.number).join(', ') } })
      setReason(null)
      onDone()
    } catch (error) {
      if (isStepUpCancelled(error)) return
      const problem = vatProblem(error, 'invoice', locale)
      setSaid(problem)
      if (asksReason(problem)) setReason((current) => current ?? '')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <InvoiceWaitsView model={{ wait, prefix: companyPrefix(session.company?.code ?? ''), can, busy, said, reason }} onMake={() => void make()} onReason={setReason} />
      <StepUpModal open={stepUp.open} title={f('stepUp.title')} sentence={stepUp.sentence ? f(stepUp.sentence) : ''} busy={stepUp.busy} error={stepUp.problem ? f(stepUp.problem) : null} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} confirmLabel={f('stepUp.confirm')} />
    </>
  )
}

/** The slots under it say it for one order, read on their own; the page reads itself again after a press. */
export function InvoiceWaitsProvider({ onDone, children }: { readonly onDone?: () => void; readonly children?: ReactNode }) {
  const done = useRef(onDone)
  done.current = onDone
  const render = useMemo(() => (orderId: string, version: number | string | null) => <OfOrder orderId={orderId} version={version} onDone={() => done.current?.()} />, [])
  return <InvoiceWaitsContext.Provider value={render}>{children}</InvoiceWaitsContext.Provider>
}

function OfOrder({ orderId, version, onDone }: { readonly orderId: string; readonly version: number | string | null; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const mayRead = useOfficeSession().permissions.includes('invoices.view')
  const [waits, setWaits] = useState<readonly DepositWait[]>([])
  const read = useCallback(
    async (signal?: AbortSignal) => {
      if (!mayRead) return
      try {
        setWaits(await readOrderWaits(api, orderId, signal))
      } catch {
        // Not there now: the page says nothing of it, and reads it again at the next change.
      }
    },
    [api, orderId, mayRead],
  )
  useEffect(() => {
    const controller = new AbortController()
    void read(controller.signal)
    return () => controller.abort()
  }, [read, version])
  useLiveBus({
    onChange: (change) => {
      if (change.type.startsWith('payment.') /* taken back, too */ || change.type === 'invoice.issued' || change.type.startsWith('party.')) void read()
    },
    onReconnect: () => void read(),
  })
  const again = () => {
    void read()
    onDone()
  }
  // One that waits for a word on the VAT is said by the check of the VAT, with both its ways on (../vat-check).
  return <>{waits.filter((wait) => !wait.vatFirst).map((wait) => <InvoiceWaits key={wait.depositRequestId} wait={wait} onDone={again} />)}</>
}
