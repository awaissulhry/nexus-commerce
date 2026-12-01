'use client'

import { useSearchParams } from 'next/navigation' // owr-s2-39a step 5: a row's Copy link keeps the page's address terms
import { ChevronDown } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { money } from '../../../../quotes/model'
import { dayInstant } from '../../../model'
import { recordAddress } from '../../../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../../../shell/nav/office-nav'
import { orderProfitabilityHref } from '../../../../../finance/margins/model'
import type { ChainInvoice, Order } from '../../../api'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name'
import { useFlowWords } from '../../flow-words'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { invoicesOf } from '../invoices'
import { marginOf } from '../margin'
import { planHistoryHref, planOf } from '../plan'
import { priceCheckOf } from '../price'
import { stillToPayOf, totalsOf } from '../totals'
import { invoiceRowItems, invoicesHeadItems } from './InvoicesSection'
import { marginItems } from './MarginSection'
import { planHeadItems } from './PaymentsSection'
import { designPlanOf } from '../pay-rows'
import { paymentActs, planRowActs, receivedPaymentsOf } from './PlanRow'
import { priceCheckItems } from './PriceCheckSection'
import { totalsCloseItems } from './TotalsSection'
import { useSay } from './say'

/**
 * owr-s2-37a step 4 (look round 6 S2-15: "a ⋯ on Totals, Payments, Invoices, Price check" · the design draws none; the Owner's D12 rule: an act
 * the design has no place for lives in ONE More actions menu, never dropped) — the Money tab's ONE "More ▾", in the tab's answer line, on the
 * design face only. It holds, by card and in the cards' order, what their head ⋯ and extra head buttons held — the SAME items, from each
 * card's own builder (never a copy): Payments (Change payment terms… · Add a step… · History ›), Invoices & credit notes (Open in Finance ›
 * Invoices › · All money of <customer> › while nothing is invoiced), Price check (Customer's price… · Change our price › · Accept the
 * difference… · Undo the acceptance… · History ›), Margin (Set target… · Open in Finance › Margins ›), Totals (Close unsettled…). Each card
 * keeps its own reader's rule (the price grain, the margin grain, invoices.view): an item is here only where its card would draw it.
 * Draws nothing without an item. Fetches nothing (the same models the cards draw).
 */
export function MoneyMore({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const frameWords = useT('record-frame')
  const locale = useLocale()
  const frame = useRecordFrame()
  const search = useSearchParams()?.toString() ?? ''
  const say = useSay(order.currency)
  const words = { t, say, actions }
  const settlementPart = model.can.viewInvoices ? model.settlement : null
  const settlement = settlementPart?.value ?? null
  const groups: { readonly id: string; readonly title: string; readonly items: readonly MenuItemDef[] }[] = []

  // Payments (the plan read): the head's acts.
  const schedule = model.schedule?.value ?? null
  if (schedule) {
    const plan = planOf({ order, schedule, settlement, can: model.can, stepCan: model.scheduleSteps?.can ?? null, today: model.today, stillToPay: stillToPayOf(order, settlement) })
    groups.push({ id: 'payments', title: t('moneyTab.payments.title'), items: planHeadItems(plan, { ...words, auditRead: model.can.auditRead === true, historyHref: planHistoryHref(model.prefix, order.id) }) })
    // owr-s2-39a step 5 (look round 7 S2-15: no unfold and no ⋯ on the rows): each step's other acts and doors, under its name — the
    // SAME builder as the old face's row ⋯ (planRowActs); "Change the payment step" stays the row's own sliders button.
    const design = designPlanOf(plan)
    const rowCtx = { t, frameWords, say, order, model, actions, frame, search }
    for (const row of design.rows) groups.push({ id: `row-${row.anchor}`, title: say(row.title), items: planRowActs(row, rowCtx, ['CHANGE_STEP']).items })
    // Each payment received: Open in Finance › Payments › and Copy the bank reference (its take-out is the row's own ✕).
    if (model.can.viewPayments) {
      for (const { payment, request } of receivedPaymentsOf(design.rows)) {
        const day = formatDate(dayInstant(payment.receivedOn), { locale })
        const title = model.can.price && payment.amount !== undefined ? `${money(payment.amount, request.currency, locale)} · ${day}` : day
        groups.push({ id: `pay-${payment.allocationId}`, title: f('owr.money.paymentOf', { what: title }), items: paymentActs(payment, request, { t, locale, model, actions }).doors })
      }
    }
  }
  // Invoices & credit notes (invoices.view): Finance's list; the statement while nothing is invoiced (else the card's foot link).
  if (model.can.viewInvoices) {
    const invoiceHref = (invoice: ChainInvoice) => `${model.prefix}${recordAddress({ type: 'Invoice', id: invoice.id, label: invoice.number ?? undefined, companyId: order.companyId }, OFFICE_PAGES)}`
    const empty = invoicesOf({ order, settlement: model.settlement?.value ?? null, sdi: model.sdi, can: model.can, invoiceHref, prefix: model.prefix }).rows.length === 0 && !model.settlement?.problem
    const statementHref = `${model.prefix}/sales/customers/${encodeURIComponent(order.partyId)}?tab=money#invoices`
    groups.push({ id: 'invoices', title: t('moneyTab.invoices.title'), items: invoicesHeadItems({ t, prefix: model.prefix, statement: empty && order.party ? { customer: customerNameOf(order.party), href: statementHref } : null }) })
    // owr-s2-39a step 5 (look round 7 S2-15: "and the invoice row"): each invoice's doors under its number — the SAME builder as the old ⋯.
    const rows = invoicesOf({ order, settlement: model.settlement?.value ?? null, sdi: model.sdi, can: model.can, invoiceHref, prefix: model.prefix }).rows
    for (const row of rows) groups.push({ id: `inv-${row.id}`, title: row.invoice.number ?? t('money.draft'), items: invoiceRowItems(row, { t, frameWords, say, order, model, frame, search }) })
  }
  // Price check (the price grain, its read in): Customer's price… and Change our price › first, then the card's own ⋯.
  const read = model.can.price ? model.priceCheck?.read : undefined
  if (read && read.state === 'ready') {
    const view = priceCheckOf({ check: read.check, order, can: model.can, prefix: model.prefix, canHistory: model.priceCheck?.canHistory ?? false, taking: read.taking })
    groups.push({ id: 'price', title: t('moneyTab.price.title'), items: priceCheckItems(view, words, true) })
  }
  // Margin (the margin grain, its read in): Set target… and Open in Finance › Margins ›.
  const margin = model.margin
  if (model.can.margin && margin?.can.view && margin.can.margin) {
    const detail = margin.part?.value ?? null
    groups.push({ id: 'margin', title: t('moneyTab.margin.title'), items: detail ? marginItems(marginOf({ detail, order, can: model.can, marginCan: margin.can, prefix: model.prefix }), words, true) : marginItems({ setTarget: null, finance: orderProfitabilityHref(model.prefix, order.id) }, words, true) })
  }
  // Totals: Close unsettled… (orders.close).
  groups.push({ id: 'totals', title: t('moneyTab.totals.title'), items: totalsCloseItems(totalsOf({ order, settlement, can: model.can, marginNow: margin?.part?.value?.estimateMarginPct ?? null, today: model.today }).close, words) })

  const items = moneyMoreEntries(groups)
  if (items.length === 0) return null
  return <Menu align="right" label={<>{f('lm.band.more')} <ChevronDown size={14} aria-hidden /></>} items={items} triggerProps={{ 'aria-label': f('owr.money.more') }} />
}

/** The groups as ONE menu: each card's title as a heading over its items, a rule between two cards; a card with no item says nothing. */
export function moneyMoreEntries(groups: readonly { readonly id: string; readonly title: string; readonly items: readonly MenuItemDef[] }[]): MenuItemDef[] {
  const out: MenuItemDef[] = []
  for (const group of groups) {
    if (group.items.length === 0) continue
    if (out.length > 0) out.push({ id: `sep-${group.id}`, separator: true })
    out.push({ id: `head-${group.id}`, heading: true, label: group.title }, ...group.items.map((item) => ({ ...item, id: `${group.id}-${item.id}` })))
  }
  return out
}
