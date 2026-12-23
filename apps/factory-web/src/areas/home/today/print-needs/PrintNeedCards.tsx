'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { readPrintNeeds, type PrintNeedRow } from './api'
import { needHref, ordersOf, plainAmount, solverOf } from './model'

/** What the confirmed orders lack before their print and this person solves; null while it is read. A read that fails says nothing: the order's own page still does. */
export function usePrintNeeds(): readonly PrintNeedRow[] | null {
  const api = useOfficeApi()
  const [rows, setRows] = useState<readonly PrintNeedRow[] | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    readPrintNeeds(api, abort.signal).then(setRows, () => (abort.signal.aborted ? undefined : setRows([])))
    return () => abort.abort()
  }, [api])
  return rows
}

/**
 * One card of Today: "Race suit: the certificate is missing · SO-1, SO-2 wait for it", with the door to the place where it is solved. Who may not
 * solve it reads the same and which role does ("Buyer orders it."); the card then opens the order, when one waits.
 */
export function PrintNeedCard({ row, prefix, picture, more: also }: { readonly row: PrintNeedRow; readonly prefix: string; readonly picture?: ReactNode; readonly more?: ReactNode }) {
  const t = useT('today')
  const locale = useLocale()
  const { named, more } = ordersOf(row)
  // What stops the print is waited for; a short material is not: the print may start without it, with a reason.
  const waits = row.stopsPrint ? 'waits' : 'needs'
  const solver = solverOf(row, t)
  const place = needHref(prefix, row)
  const href = row.maySolve ? place : row.count === 1 && row.orders[0] ? `${prefix}/sales/orders/${encodeURIComponent(row.orders[0].id)}` : undefined
  return (
    <RowCard
      tone={row.stopsPrint ? 'red' : 'yellow'}
      picture={picture}
      href={href}
      plain
      title={row.said ? row.said[locale === 'it' ? 'it' : 'en'] : t(row.written ? 'orders.lacks.written' : `orders.lacks.${row.kind}`, { name: row.on.name, amount: row.amount ? plainAmount(row.amount, locale, t) : '', order: row.written?.number ?? '' })}
      sub={more > 0 ? t(`orders.lacks.${waits}More`, { orders: named, count: more }) : t(`orders.lacks.${waits}`, { orders: named, count: row.count })}
    >
      {row.maySolve ? (
        <Link className="nds-btn sm" href={place}>
          {t(row.written ? 'orders.lacks.press.written' : `orders.lacks.press.${row.kind}`)}
        </Link>
      ) : (
        <span className="fw-onow-then">{solver ? t(`orders.lacks.by.${row.kind}`, { who: solver }) : t('orders.lacks.byNobody')}</span>
      )}
      {also}
    </RowCard>
  )
}
