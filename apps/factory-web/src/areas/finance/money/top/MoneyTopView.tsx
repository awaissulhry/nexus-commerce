'use client'

import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import type { MoneyNumbers } from '../../_shared/numbers/api'
import { NumbersView } from '../../_shared/numbers/NumbersView'
import '../../_shared/finance.css'
import './top.css'

export type MoneyTab = 'in' | 'bank' | 'pay'
export const MONEY_PAGES: Readonly<Record<MoneyTab, string>> = Object.freeze({ in: '/finance/payments', bank: '/finance/bank', pay: '/finance/payables' })

/** How the money stands, and the three lists of Money. A tab the reader has no right to is not drawn; one tab alone draws no row of tabs. */
export function MoneyTopView({ prefix, tab, numbers, tabs, onTab }: { readonly prefix: string; readonly tab: MoneyTab; readonly numbers: MoneyNumbers | null; readonly tabs: Readonly<Record<MoneyTab, boolean>>; readonly onTab?: (href: string) => void }) {
  const t = useT('finance-money')
  const shown = (['in', 'bank', 'pay'] as const).filter((id) => tabs[id])
  const waiting = { in: numbers?.waiting.cameIn ?? null, bank: numbers?.waiting.bank ?? null, pay: numbers?.waiting.toPay ?? null }
  return (
    <div className="fw-mtop">
      <NumbersView numbers={numbers} prefix={prefix} />
      {shown.length > 1 && <Tabs ariaLabel={t('tab.label')} active={tab} onChange={(id) => id !== tab && onTab?.(`${prefix}${MONEY_PAGES[id as MoneyTab]}`)} tabs={shown.map((id) => ({ id, label: t(`tab.${id}`), count: waiting[id] }))} />}
    </div>
  )
}
