import type { Prisma } from '@nexus/factory-db'
import { toMinorUnits } from '@nexus/factory-domain/core/money'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { chooseAbroad, chooseInvoiceType, immediateDeadline, presetDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { notInvoiced, type NotInvoicedRow } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { monthOf } from '@nexus/factory-domain/invoicing/fatturapa/format'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { lineAmount } from '@nexus/factory-domain/tax/vat-summary'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companiesAbroad } from '../abroad'
import { officeContextOf } from '../store'
import { freightBilledOf, invoicedOf, orderPrices, presetsOf, readDdts, shippedOf, type DdtRow } from './store'
// B-W2b-GB02 (G148): goods shipped without a DDT (their immediate invoice) are in the list too.
import { queueWithoutDdt } from './without-ddt'
// owb- (order workflow, S3 ss1 step 1.3): our warehouse first.
import { BILLABLE_DDT } from '../../shipping/warehouse-leg/invoice-filter'
import { noteOfShipments } from '../../shipping/warehouse-parts/store'
import { dayToSay, groupToday } from '../../../core/today'

/**
 * Shipped, not invoiced (B-W1-51; FIN-054, FIN-116; A2 SCR-080 "Shipped, not invoiced"): every live DDT of a SHIPPED or
 * DELIVERED shipment with goods no issued invoice bills, grouped by customer (and company), with what each DDT carried
 * per order line and size, what is invoiced and what sits in a draft, its value at the order's prices (price grain),
 * the deposits paid on its orders, and the legal deadlines in words: the DDT's own (TD01, 12 days) and the month's
 * (TD24, the 15th of the next month), with the type the rule suggests for the month's DDTs of the customer. N33: every one of
 * them, whole (it read the 500 oldest DDTs and dropped the invoiced ones after, so behind 500 invoiced DDTs a new one was never
 * listed): the page filters this answer in the browser, its Export file with the same test (SHIPPED_VALUES).
 *
 * B-W2a-54: the customer's preset (Party.invoiceTiming: per shipment TD01, monthly TD24) is the suggestion whenever the
 * law allows it, and each DDT carries its own deadline by it (`deadline`, the one the date timers count down to:
 * deadlines.ts); each DDT says its shipment's freight (price grain) and whether an invoice or a draft bills it already.
 */

const BATCH = 500

export interface QueueQuery {
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
}

export async function shippedNotInvoiced(caller: CommandCaller, query: QueueQuery) {
  const context = officeContextOf(caller)
  const where: Prisma.DdtWhereInput = {
    AND: [
      scopeWhere(actorOf(context), INVOICES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.DdtWhereInput,
      { cancellations: { none: {} } },
      noteOfShipments({ status: { in: ['SHIPPED', 'DELIVERED'] } }),
      BILLABLE_DDT, // owb- (S3 ss1): never the transfer to our warehouse, nothing not sent on from it
      query.companyId ? { companyId: query.companyId } : {},
      query.partyId ? { partyId: query.partyId } : {},
    ],
  }
  return caller.withClient(async (client) => {
    const today = await groupToday(client, serverClock.now())
    // N33: 500 DDTs at a time until none is left; what is still to invoice of each batch is kept.
    const open: NotInvoicedRow[] = []
    const openDdts: DdtRow[] = []
    for (let skip = 0; ; skip += BATCH) {
      const ddts = await readDdts(client, where, BATCH, skip)
      const left = notInvoiced(await shippedOf(client, ddts), await invoicedOf(client, ddts.map((ddt) => ddt.id))).filter((row) => row.notInvoiced.gt(0))
      open.push(...left)
      openDdts.push(...ddts.filter((ddt) => left.some((row) => row.ddtId === ddt.id)))
      if (ddts.length < BATCH) break
    }
    const prices = await orderPrices(client, open.map((row) => row.salesOrderLineId))
    const parties = await client.party.findMany({ where: { id: { in: [...new Set(openDdts.map((ddt) => ddt.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } })
    const orderIds = [...new Set([...prices.values()].map((price) => price.orderId))]
    const paid = orderIds.length > 0 ? await client.paymentAllocation.findMany({ where: { depositRequest: { orderId: { in: orderIds } } }, select: { amount: true, depositRequest: { select: { orderId: true } } } }) : []
    const presets = await presetsOf(client, openDdts.map((ddt) => ddt.partyId))
    const abroad = await companiesAbroad(client, openDdts.map((ddt) => ddt.companyId))
    const freightTaken = await freightBilledOf(client, openDdts.map((ddt) => ddt.id))

    const ddtViews = openDdts.map((ddt) => {
      const lines = open
        .filter((row) => row.ddtId === ddt.id)
        .map((row) => {
          const price = prices.get(row.salesOrderLineId)
          const unit = price ? (price.sizePrices[row.size] ?? price.unitPrice) : null
          const currency = price?.currency ?? 'EUR'
          return {
            salesOrderLineId: row.salesOrderLineId,
            orderId: price?.orderId ?? null,
            orderNumber: price?.orderNumber ?? null,
            description: price?.description ?? null,
            size: row.size,
            shipped: row.shipped.toString(),
            invoiced: row.invoiced.toString(),
            inDraft: row.inDraft.toString(),
            notInvoiced: row.notInvoiced.toString(),
            unitPrice: asMoney('price', unit),
            netAmount: asMoney('price', unit === null ? null : toMinorUnits(lineAmount(new Dec(unit), row.notInvoiced), currency)),
            drafts: row.invoices.filter((invoice) => invoice.draft).map((invoice) => invoice.invoiceId),
          }
        })
      const orders = [...new Map(lines.flatMap((line) => (line.orderId ? [[line.orderId, { id: line.orderId, number: line.orderNumber! }] as const] : []))).values()]
      return {
        ddtId: ddt.id,
        number: ddt.number,
        date: ddt.date,
        companyId: ddt.companyId,
        partyId: ddt.partyId,
        shipmentId: ddt.shipmentId,
        shipmentNumber: ddt.shipmentNumber,
        orders,
        lines,
        valueAmount: asMoney('price', lines.reduce((sum, line) => sum + (line.netAmount ?? 0), 0)),
        depositPaidAmount: asMoney('price', paid.filter((row) => orders.some((order) => order.id === row.depositRequest?.orderId)).reduce((sum, row) => sum + row.amount, 0)),
        drafts: [...new Set(lines.flatMap((line) => line.drafts))],
        immediate: abroad.has(ddt.companyId) ? null : immediateDeadline({ number: ddt.number, date: ddt.date }, today.of(ddt.companyId)),
        deadline: abroad.has(ddt.companyId) ? null : presetDeadline({ number: ddt.number, date: ddt.date }, presets.get(ddt.partyId)?.preset ?? 'TD01', today.of(ddt.companyId)),
        freight: { amount: asMoney('price', ddt.freightCharge), currency: ddt.orderCurrency, billed: freightTaken.some((row) => row.ddtId === ddt.id) },
      }
    })

    // ---- B-W2b-GB02 (G148): the shipments without a DDT, in the same scope, grouped with the customer's DDTs.
    const shipmentWhere = { AND: [scopeWhere(actorOf(context), INVOICES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.ShipmentWhereInput, query.companyId ? { companyId: query.companyId } : {}, query.partyId ? { partyId: query.partyId } : {}] }
    const withoutDdt = await queueWithoutDdt(client, shipmentWhere, today)
    const keyOf = (view: { partyId: string; companyId: string }) => `${view.partyId}|${view.companyId}`
    const missing = [...new Set(withoutDdt.map((view) => view.partyId))].filter((id) => !parties.some((entry) => entry.id === id))
    if (missing.length > 0) parties.push(...(await client.party.findMany({ where: { id: { in: missing } }, select: { id: true, code: true, legalName: true, tradeName: true } })))
    for (const [id, preset] of await presetsOf(client, missing)) presets.set(id, preset)
    // ---- end B-W2b-GB02
    const groups = new Map<string, typeof ddtViews>()
    for (const view of ddtViews) {
      const key = `${view.partyId}|${view.companyId}`
      groups.set(key, [...(groups.get(key) ?? []), view])
    }
    // B-W2b-GB02 (G148): a customer with shipments without a DDT only.
    for (const view of withoutDdt) if (!groups.has(keyOf(view))) groups.set(keyOf(view), [])
    const customers = [...groups.entries()].map(([groupKey, views]) => {
      // B-W2b-GB02 (G148): the group's own key (it may hold no DDT).
      const [groupParty, groupCompany] = groupKey.split('|') as [string, string]
      const shipments = withoutDdt.filter((view) => keyOf(view) === groupKey)
      const party = parties.find((entry) => entry.id === groupParty)
      const preset = presets.get(groupParty) ?? { timing: 'PER_SHIPMENT' as const, preset: 'TD01' as const }
      const months = [...new Set(views.map((view) => monthOf(view.date)))].sort().map((month) => {
        const inMonth = views.filter((view) => monthOf(view.date) === month)
        const choice = abroad.has(groupCompany) ? chooseAbroad(inMonth) : chooseInvoiceType(inMonth.map((view) => ({ number: view.number, date: view.date })), today.of(groupCompany), undefined, 'body/docType', preset.preset)
        return { month, ddtIds: inMonth.map((view) => view.ddtId), suggested: choice.suggested, allowed: [...choice.allowed], deadline: choice.deadline ?? choice.deferred, words: choice.words }
      })
      return {
        partyId: groupParty,
        companyId: groupCompany,
        code: party?.code ?? '',
        name: party ? partyNameOf(party) : '',
        legalName: party?.legalName ?? '',
        invoiceTiming: preset.timing,
        preset: preset.preset,
        // B-W2b-GB02 (G148): with the shipments without a DDT.
        valueAmount: asMoney('price', views.reduce((sum, view) => sum + view.valueAmount, 0) + shipments.reduce((sum, view) => sum + view.valueAmount, 0)),
        oldestDate: [...views.map((view) => view.date), ...shipments.map((view) => view.shippedOn)].sort()[0]!,
        months,
        ddts: views,
        shipments,
      }
    })
    customers.sort((a, b) => a.oldestDate.localeCompare(b.oldestDate) || a.name.localeCompare(b.name))
    return { asOf: dayToSay(today, query.companyId), customers }
  })
}
