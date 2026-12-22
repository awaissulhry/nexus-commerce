'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { dayInstant, money } from '../../../finance/_shared/model'
import { readToInvoice, type ToInvoiceRow } from './api'
import { readsToInvoice, toInvoiceHref } from './model'

/**
 * Today's cards "Shipped, not invoiced: <order> · <sum>": goods that left while nobody made their invoice. Only for who may issue it and
 * sees prices; one press leads to the invoice, and with the invoice the card is gone. `cards` come after the orders' own next acts.
 */
export function useToInvoice(prefix: string): { readonly cards: readonly ReactNode[]; readonly ready: boolean } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('home-to-invoice')
  const locale = useLocale()
  const mine = readsToInvoice(session.permissions)
  const companyId = session.company?.id ?? null
  const [rows, setRows] = useState<readonly ToInvoiceRow[] | null>(null)
  useEffect(() => {
    if (!mine) return
    const control = new AbortController()
    readToInvoice(api, companyId, control.signal)
      .then((answer) => !control.signal.aborted && setRows(answer))
      .catch(() => !control.signal.aborted && setRows([]))
    return () => control.abort()
  }, [api, mine, companyId])
  return {
    ready: !mine || rows !== null,
    cards: (rows ?? []).map((row) => (
      <RowCard
        key={`to-invoice:${row.orderId}`}
        tone="yellow"
        href={toInvoiceHref(prefix, row)}
        plain
        title={t('row', { order: row.number, amount: money(row.amount, row.currency, locale) })}
        sub={t(row.draftId ? 'draft' : 'left', { customer: row.party.name, day: formatDate(dayInstant(row.leftOn), { locale }) })}
      />
    )),
  }
}
