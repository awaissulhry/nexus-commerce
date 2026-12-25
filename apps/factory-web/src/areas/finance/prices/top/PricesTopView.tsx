'use client'

import { Info } from 'lucide-react'
import { DetailPopover, Tabs } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import '../../_shared/finance.css'
import './top.css'

export type PricesTab = 'agree' | 'agreed' | 'lists'
export const PRICES_PAGES: Readonly<Record<PricesTab, string>> = Object.freeze({ agree: '/finance/prices-by-customer', agreed: '/finance/agreed-prices', lists: '/sales/price-lists' })

/** The three lists of Prices, and what the open one is for behind the info button. A tab the reader has no right to is not drawn. */
export function PricesTopView({ prefix, tab, notEqual, tabs, onTab }: { readonly prefix: string; readonly tab: PricesTab; readonly notEqual: number | null; readonly tabs: Readonly<Record<PricesTab, boolean>>; readonly onTab?: (href: string) => void }) {
  const t = useT('finance-prices')
  const shown = (['agree', 'agreed', 'lists'] as const).filter((id) => tabs[id])
  return (
    <div className="fw-prt">
      {shown.length > 1 ? (
        <Tabs overflow="scroll" ariaLabel={t('tab.label')} active={tab} onChange={(id) => id !== tab && onTab?.(`${prefix}${PRICES_PAGES[id as PricesTab]}`)} tabs={shown.map((id) => ({ id, label: t(`tab.${id}`), ...(id === 'agree' && notEqual ? { count: notEqual } : {}) }))} />
      ) : (
        <span />
      )}
      <DetailPopover trigger={<Info size={16} aria-hidden />} triggerLabel={t('info.label')} triggerClassName="nds-btn icon" label={t('info.label')} hoverDelay={0}>
        <p className="fw-prt-info">{t(`info.${tab}`)}</p>
      </DetailPopover>
    </div>
  )
}
