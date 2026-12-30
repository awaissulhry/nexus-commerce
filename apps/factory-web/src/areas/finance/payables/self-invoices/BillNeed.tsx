'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../_shared/hooks'
import type { Phrase } from '../../_shared/model'
import { depthProblem } from '../../invoices/test-mode/depth'
import { createSelfInvoice, selfInvoicesTouched, type SelfInvoiceKind } from './api'
import { SELF_REFUSALS } from './model'
import { readBillNeed, sayCustoms, sayMadeBy, type BillNeed as Need, type MadeBy } from './need-api'
import { BillNeedView } from './view/BillNeedView'

/** The word on a supplier's bill from abroad: our own Italian document, and who makes it. The making opens the document, to look at and to issue; nothing goes by itself. */
export function BillNeed({ supplierInvoiceId, companyId, version, prefix }: { readonly supplierInvoiceId: string; readonly companyId: string; readonly version: number; readonly prefix: string }) {
  return (
    <WithMessages namespaces={['self-invoice-need', 'finance-invoices-depth', 'finance']}>
      <Inner supplierInvoiceId={supplierInvoiceId} companyId={companyId} version={version} prefix={prefix} />
    </WithMessages>
  )
}

function Inner({ supplierInvoiceId, companyId, version, prefix }: { readonly supplierInvoiceId: string; readonly companyId: string; readonly version: number; readonly prefix: string }) {
  const api = useOfficeApi()
  const router = useRouter()
  const t = useT('self-invoice-need')
  const { doneWithUndo } = useUndo()
  const [value, setValue] = useState<Need | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Phrase | null>(null)
  // A bill whose need could not be read says nothing: the page Self-invoices has them all.
  const read = useCallback(() => readBillNeed(api, supplierInvoiceId).then(setValue).catch(() => setValue(null)), [api, supplierInvoiceId])
  useEffect(() => void read(), [read, version])
  const reread = useCoalesced(() => void read(), 700)
  useLive((change) => (selfInvoicesTouched(change) || change.type.startsWith('invoice.') ? reread() : undefined), () => reread(), true)

  const act = async (run: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      const words = depthProblem(error, SELF_REFUSALS)
      setProblem({ key: words.key, ...(words.params ? { params: words.params } : {}) })
    } finally {
      setBusy(false)
    }
  }
  const make = (kind: SelfInvoiceKind) =>
    act(async () => {
      const made = await createSelfInvoice(api, { supplierInvoiceId, kind }, newIdempotencyKey())
      if (made.invoice) router.push(`${prefix}/finance/invoices/${encodeURIComponent(made.invoice.id)}`)
      else await read()
    })
  const say = (by: MadeBy) =>
    act(async () => {
      const before: MadeBy = value?.madeBy ?? 'US'
      await sayMadeBy(api, companyId, by, newIdempotencyKey())
      await read()
      doneWithUndo({
        message: t(by === 'ACCOUNTANT' ? 'said.accountant' : 'said.us'),
        undo: async (key) => {
          await sayMadeBy(api, companyId, before === by ? 'US' : before, key)
          await read()
          return undefined
        },
        undone: t('said.undone'),
      })
    })
  const customs = (came: boolean) =>
    act(async () => {
      await sayCustoms(api, supplierInvoiceId, came, newIdempotencyKey())
      await read()
      doneWithUndo({
        message: t(came ? 'customs.done' : 'customs.back'),
        undo: async (key) => {
          await sayCustoms(api, supplierInvoiceId, !came, key)
          await read()
          return undefined
        },
        undone: t('said.undone'),
      })
    })
  return value ? <BillNeedView model={{ value, prefix, busy, problem }} onMake={(kind) => void make(kind)} onSay={(by) => void say(by)} onCustoms={(came) => void customs(came)} /> : null
}
