'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { readPrintNeeds, type PrintNeedRow } from './api'
import { needHref, ordersOf, plainAmount } from './model'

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

/** The cards of Today: "Race suit: the certificate is missing · SO-1, SO-2 wait for it", each with the door to the place where it is solved. */
export function PrintNeedCards({ rows, prefix }: { readonly rows: readonly PrintNeedRow[]; readonly prefix: string }) {
  const t = useT('today')
  return (
    <>
      {rows.map((row) => {
        const { named, more } = ordersOf(row)
        const href = needHref(prefix, row)
        return (
          <RowCard
            key={`${row.kind}:${row.on.id}`}
            tone={row.kind === 'CERTIFICATE' ? 'red' : 'yellow'}
            href={href}
            plain
            title={t(`orders.lacks.${row.kind}`, { name: row.on.name, amount: row.amount ? `${plainAmount(row.amount.quantity)} ${row.amount.uom}` : '' })}
            sub={more > 0 ? t('orders.lacks.waitsMore', { orders: named, count: more }) : t('orders.lacks.waits', { orders: named, count: row.count })}
          >
            <Link className="nds-btn sm" href={href}>
              {t(`orders.lacks.press.${row.kind}`)}
            </Link>
          </RowCard>
        )
      })}
    </>
  )
}
