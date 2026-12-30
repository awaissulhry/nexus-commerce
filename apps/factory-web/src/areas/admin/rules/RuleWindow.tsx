'use client'

import { createElement, Suspense, useEffect, useRef, useState, type ComponentType } from 'react'
import { laterPart } from '../../../lib/ahead/later-part'
import { PartComes } from '../../../lib/ahead/PartComes'
import { useSearchParams } from 'next/navigation'
import { useOfficeSession } from '../../../lib/session/context'
import { ShowOneCard } from '../../../lib/one-card/OneCard'
import { cardOf, type RulePage } from './cards'
import type { RuleRow } from './model'
import { RuleWindowView } from './view/RuleWindowView'
import { readsLists } from '../../../lib/i18n/program-lists'

// A settings page that a window loads reads this by itself (Products: the departments); named here, it is on the page before the window opens.
readsLists('department')

/** What a settings page needs from here: only the company (the pages of today read the rest from the session and the address). */
type Shown = ComponentType<{ readonly companyId: string; /** The company's money, for a card of the list itself. */ readonly currency?: string | null }>
const page = (load: () => Promise<Shown>): Shown => laterPart(load, () => createElement(PartComes)).Part

const PAGES: Readonly<Record<RulePage, Shown>> = {
  sales: page(() => import('../../sales/settings/SalesSettingsPage').then((module) => module.SalesSettingsPage)),
  purchasing: page(() => import('../../purchasing/settings/PurchasingSettingsPage').then((module) => module.PurchasingSettingsPage)),
  finance: page(() => import('../../finance/settings/approvals/MoneyApprovals').then((module) => module.MoneyApprovals)),
  production: page(() => import('../../production/settings/FloorRulesPage').then((module) => module.FloorRulesPage)),
  quality: page(() => import('../../quality/settings/RulesPage').then((module) => module.RulesPage)),
  products: page(() => import('../../products/settings/ProductSettingsPage').then((module) => module.ProductSettingsPage)),
  plant: page(() => import('../../plant/settings/PlantSettingsPage').then((module) => module.PlantSettingsPage)),
  warehouse: page(() => import('../../warehouse/settings/WarehouseSettingsPage').then((module) => module.WarehouseSettingsPage)),
  shipping: page(() => import('../../warehouse/shipping/ShippingSettingsPage').then((module) => module.ShippingSettingsPage)),
  planning: page(() => import('../../planning/settings/PlanningSettingsPage').then((module) => module.PlanningSettingsPage)),
  people: page(() => import('../../people/settings/PeopleSettingsPage').then((module) => module.PeopleSettingsPage)),
  orders: page(() => import('./own/OrderCutoffs').then((module) => module.OrderCutoffs)),
  leather: page(() => import('./own/LeatherTolerance').then((module) => module.LeatherTolerance)),
  invoices: page(() => import('./own/InvoiceTolerance').then((module) => module.InvoiceTolerance)),
  compliance: page(() => import('../../compliance/settings/RulesMarketsPage').then((module) => module.RulesMarketsPage)),
}

/**
 * "Change…" of a rule: the card it is changed on today, alone, in a window (lib/one-card). The page's own container runs in it, so it saves,
 * asks for the code, warns and refuses as on its page. It waits until the address names the tab and the site the card needs (the pages
 * read them there), and no `rule`: that word is the pages' own. Something typed and not saved is said once before the window closes.
 */
export function RuleWindow({ row, siteId, currency, leaving = false, onClose }: {
  row: RuleRow
  siteId: string | null
  currency: string | null
  /** Another rule was asked for over this window (the search): it closes, and says first what is not saved. */
  leaving?: boolean
  onClose: () => void
}) {
  const session = useOfficeSession()
  const params = useSearchParams()
  const { page: name, card, tab } = cardOf(row.id)
  const here = (tab === undefined || params?.get('tab') === tab) && (siteId === null || params?.get('site') === siteId) && !params?.get('rule')
  // Once there, it stays: a page may write its own terms into the address while it is open.
  const [ready, setReady] = useState(here)
  useEffect(() => {
    if (here) setReady(true)
  }, [here])
  const body = useRef<HTMLDivElement>(null)
  const [warned, setWarned] = useState(false)
  // The bar with "Save" stands in the card while something is changed and not saved; a card with a Save button of its own says it itself.
  const unsaved = () => !!body.current?.querySelector('.nds-actionbar, [data-unsaved]')
  const close = () => {
    if (!warned && unsaved()) setWarned(true)
    else onClose()
  }
  const leave = useRef(onClose)
  leave.current = onClose
  useEffect(() => {
    if (!leaving) return
    if (unsaved()) setWarned(true)
    else leave.current()
  }, [leaving])
  // Saved or taken back: nothing is left to warn of.
  useEffect(() => {
    if (!warned || !body.current) return
    const watch = new MutationObserver(() => !unsaved() && setWarned(false))
    watch.observe(body.current, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-unsaved'] })
    return () => watch.disconnect()
  }, [warned])
  const Page = PAGES[name]
  return (
    <RuleWindowView row={row} warned={warned} onClose={close} bodyRef={body}>
      {ready && session.company && (
        <Suspense>
          <ShowOneCard card={card}>
            <Page companyId={session.company.id} currency={currency} />
          </ShowOneCard>
        </Suspense>
      )}
    </RuleWindowView>
  )
}
