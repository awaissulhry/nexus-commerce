'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { StepUpModal } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { isStepUpCancelled, useStepUp } from '../../finance/_shared/hooks'
import { checkNumber, makeDepositInvoice, readOrderVat, type OrderVat } from './api'
import { asksReason, checkSaid, vatProblem, type VatSaid } from './model'
import { VatCheckContext } from './slot'
import { VatCheckView } from './view/VatCheckView'

/**
 * An order that says VAT 0 while nothing proves the customer's number (domain invoicing/order-vat): said on the order before anything is paid,
 * and in the list of what is to do once money of its deposit waits. Two ways on, one press each: ask VIES now, or make the deposit's invoice
 * with the VAT of today (a fresh code: it gets its number for good).
 */
export function VatCheck({ vat, onDone }: { readonly vat: OrderVat; readonly onDone: () => void }) {
  return (
    <WithMessages namespaces={['vat-check', 'finance']}>
      <Part vat={vat} onDone={onDone} />
    </WithMessages>
  )
}

function Part({ vat, onDone }: { readonly vat: OrderVat; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const f = useT('finance')
  const prefix = companyPrefix(useOfficeSession().company?.code ?? '')
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const [busy, setBusy] = useState<'check' | 'invoice' | null>(null)
  const [said, setSaid] = useState<VatSaid | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const locale = useLocale()
  const act = async (kind: 'check' | 'invoice', work: (api: ApiClient) => Promise<VatSaid>) => {
    if (busy) return
    setBusy(kind)
    setSaid(null)
    try {
      setSaid(await work(api))
      onDone()
    } catch (error) {
      if (isStepUpCancelled(error)) return
      const problem = vatProblem(error, kind, locale)
      setSaid(problem)
      if (asksReason(problem)) setReason((current) => current ?? '')
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <VatCheckView
        model={{ vat, busy, said, reason, customerHref: `${prefix}/sales/customers/${vat.party.id}?tab=terms` }}
        actions={{
          onReason: setReason,
          onCheck: () => void act('check', async () => checkSaid(await checkNumber(api, vat, newIdempotencyKey()), vat.waiting.length > 0)),
          onInvoice: () =>
            void act('invoice', async () => {
              await ensureFresh('stepUp.sentence.issue')
              const numbers: string[] = []
              for (const row of vat.waiting) {
                const key = newIdempotencyKey()
                numbers.push(...(await guard('stepUp.sentence.issue', () => makeDepositInvoice(api, row.depositRequestId, key, reason))).map((invoice) => invoice.number))
              }
              setReason(null)
              return { tone: 'success', key: 'said.made', params: { number: numbers.join(', ') } }
            }),
        }}
      />
      <StepUpModal open={stepUp.open} title={f('stepUp.title')} sentence={stepUp.sentence ? f(stepUp.sentence) : ''} busy={stepUp.busy} error={stepUp.problem ? f(stepUp.problem) : null} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} confirmLabel={f('stepUp.confirm')} />
    </>
  )
}

/** The slots under it say it for one order, read on their own; the page reads itself again after a press. */
export function VatCheckProvider({ onDone, children }: { readonly onDone?: () => void; readonly children?: ReactNode }) {
  const done = useRef(onDone)
  done.current = onDone
  const render = useMemo(() => (orderId: string, version: number | string | null) => <OfOrder orderId={orderId} version={version} onDone={() => done.current?.()} />, [])
  return <VatCheckContext.Provider value={render}>{children}</VatCheckContext.Provider>
}

function OfOrder({ orderId, version, onDone }: { readonly orderId: string; readonly version: number | string | null; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const [vat, setVat] = useState<OrderVat | null>(null)
  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setVat(await readOrderVat(api, orderId, signal))
      } catch {
        // Not for this reader, or not there now: the page says nothing of it.
      }
    },
    [api, orderId],
  )
  useEffect(() => {
    const controller = new AbortController()
    void read(controller.signal)
    return () => controller.abort()
  }, [read, version])
  useLiveBus({
    onChange: (change) => {
      if (change.type === 'party.vies_checked' || change.type.startsWith('payment.') /* taken back, too */ || change.type === 'invoice.issued') void read()
    },
    onReconnect: () => void read(),
  })
  const again = () => {
    void read()
    onDone()
  }
  return vat ? <VatCheck vat={vat} onDone={again} /> : null
}
