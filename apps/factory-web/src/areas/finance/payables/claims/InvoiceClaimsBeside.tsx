'use client'

import { useCallback, useEffect, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLive } from '../../_shared/hooks'
import { refusalCode } from '../../money/to-pay/model'
import type { SupplierInvoice } from '../api'
import { readInvoiceClaims, settleClaim, type InvoiceClaims } from './api'
import { ClaimsNote } from './view/ClaimsNote'

/** The claims of an invoice's order, or the claim a credit note is for: read beside the record, and said with one press. */
export function InvoiceClaimsBeside({ invoice, prefix, onSettled }: { readonly invoice: SupplierInvoice; readonly prefix: string; readonly onSettled: () => void }) {
  const api = useOfficeApi()
  const t = useT('finance-payables')
  const { toast } = useToast()
  const [claims, setClaims] = useState<InvoiceClaims | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const read = useCallback(async () => {
    try {
      setClaims(await readInvoiceClaims(api, invoice.id))
    } catch {
      // Beside the invoice, never in its way: the page says what it is about without it.
      setClaims(null)
    }
  }, [api, invoice.id])
  useEffect(() => {
    void read()
  }, [read, invoice.version])
  useLive((change) => {
    if (change.type.startsWith('supplier_claim.')) void read()
  }, () => void read(), true)
  if (!claims) return null
  return (
    <ClaimsNote
      model={{ prefix, kind: invoice.kind === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'INVOICE', currency: invoice.currency, claims, busy, problem }}
      onSettle={(claimId) => {
        if (busy) return
        setBusy(true)
        setProblem(null)
        settleClaim(api, invoice.id, invoice.version, claimId, newIdempotencyKey())
          .then((answer) => {
            toast(t(answer.invoice.status === 'PAID' ? 'claims.doneSettled' : answer.claimClosed ? 'claims.done' : 'claims.doneMatched', { number: answer.claim.number }), 'success')
            onSettled()
          })
          .catch((error: unknown) => setProblem(refusalCode(error) === 'IN_PAYMENT_LIST' ? 'claims.inList' : 'claims.failed'))
          .finally(() => setBusy(false))
      }}
    />
  )
}
