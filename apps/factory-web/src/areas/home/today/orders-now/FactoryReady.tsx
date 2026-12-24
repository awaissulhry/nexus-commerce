'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { READ_RIGHTS, readyLists } from '../../../admin/overview/model'
import { readOverviewFacts } from '../../../admin/overview/reads'
import type { SheetRowRead } from '../../../sales/orders/list/office-sheet/api'

/** The right of the page "Get the factory ready" (its own read of the companies). */
const PAGE_RIGHT = READ_RIGHTS.companies!
export const mayReady = (permissions: readonly string[]): boolean => permissions.includes(PAGE_RIGHT) && permissions.includes('companies.manage')

/** No order works yet. A draft is none, nor one that was taken back: somebody who tried the page out once must not lose the help by it. */
export const notBegun = (rows: readonly { readonly life: SheetRowRead['life'] }[]): boolean => rows.every((row) => row.life === 'DRAFT' || row.life === 'WITHDRAWN')

/** In a factory without an order yet: how many things are still to do before the first one (the page's own count); null: not asked, or being read. */
export function useFactoryReady(asked: boolean, permissions: readonly string[], prefix: string): number | null {
  const api = useOfficeApi()
  const held = useMemo(() => new Set(permissions), [permissions])
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    if (!asked) return
    let gone = false
    void readOverviewFacts(api, held).then((facts) => {
      if (!gone) setOpen(readyLists(facts, 0, prefix, OFFICE_PAGES).order.filter((point) => point.state === 'open' || point.state === 'waiting' || point.state === 'blocked').length)
    })
    return () => {
      gone = true
    }
  }, [api, asked, held, prefix])
  return asked ? open : 0
}

export function FactoryReadyCard({ count, prefix }: { readonly count: number; readonly prefix: string }) {
  const t = useT('today')
  return (
    <RowCard tone="blue" href={`${prefix}/admin`} plain title={t('orders.ready.title')} sub={t('orders.ready.sub', { count })}>
      <Link className="nds-btn sm primary" href={`${prefix}/admin`}>
        {t('orders.ready.press')}
      </Link>
    </RowCard>
  )
}
