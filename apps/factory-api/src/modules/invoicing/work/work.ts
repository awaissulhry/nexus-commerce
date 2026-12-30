import type { Prisma } from '@nexus/factory-db'
import { holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toMinorUnits } from '@nexus/factory-domain/core/money'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import type { InvoiceDocType } from '@nexus/factory-domain/invoicing/invoices'
import { deadlineState } from '@nexus/factory-domain/invoicing/sdi/deadline'
import { sdiErrorsOf } from '@nexus/factory-domain/invoicing/sdi/errors'
import { failureOf } from '@nexus/factory-domain/invoicing/sdi/states'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYMENTS_RECORD, PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { daysBetween } from '@nexus/factory-domain/receivables/ledger'
import { RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { lineAmount } from '@nexus/factory-domain/tax/vat-summary'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { freeMoneyOf } from '../../payments/deposit-free'
import { openInvoices, settingsFor } from '../../receivables/store'
import { invoiceWall } from '../invoices'
import { depositWaitRows } from './deposit-waits'
import { depositsWaitingForVat } from '../order-vat/reads'
import { termsOfOrders } from '../terms'
import { mayOn, officeContextOf, type Reader } from '../store'
import { priceHoldsInvoice } from '../../sales/order-price/may-invoice'
import { ddtDeadlines } from '../from-shipment/deadlines'
import { shippedNotInvoiced } from '../from-shipment/queue'
import { orderPrices, readDdts } from '../from-shipment/store'
import { readNotifications, readSends } from '../sdi/store'
import { MAX_WORK_ROWS } from './contract'
import { notSentOf } from './tax-office'
import { dayToSay, groupToday, type GroupToday } from '../../../core/today'

/**
 * GET /invoicing/work (invoices.view): everything about invoices that waits for a person, in one answer: goods that left without an invoice,
 * paid deposits whose own invoice was refused (./deposit-waits.ts), files the tax office refused or never got (./tax-office.ts), customers who say "I paid", invoices past their day, drafts. Each group is read with its own right and is
 * null without it; every row over its company and its customer. The presses that are under way are a read of their own (../presses/reads.ts):
 * the draft of one is not a draft that waits. Read only.
 */

/** Goods of a company outside Italy have no last day: after those that have one. */
const NO_LAST_DAY = Number.MAX_SAFE_INTEGER

const page = <T>(rows: readonly T[]): { count: number; rows: T[] } => ({ count: rows.length, rows: rows.slice(0, MAX_WORK_ROWS) })
const nameOf = (party: { readonly legalName: string; readonly tradeName: string | null } | undefined): string => party?.tradeName?.trim() || party?.legalName || '—'
const day = (value: Date): string => value.toISOString().slice(0, 10)

async function namesOf(db: Reader, ids: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)]
  return new Map((wanted.length === 0 ? [] : await db.party.findMany({ where: { id: { in: wanted } }, select: { id: true, legalName: true, tradeName: true } })).map((row) => [row.id, nameOf(row)]))
}

/** The goods, one row for each thing one press invoices. */
async function goodsOf(caller: CommandCaller, companyId: string | undefined) {
  const { customers } = await shippedNotInvoiced(caller, { companyId })
  const lineIds = customers.flatMap((customer) => [...customer.ddts, ...customer.shipments].flatMap((entry) => entry.lines.map((line) => line.salesOrderLineId)))
  const { prices, names } = await caller.withClient(async (db) => ({ prices: await orderPrices(db, lineIds), names: await namesOf(db, customers.map((customer) => customer.partyId)) }))
  // The payment terms of the orders on a row: goods of other terms are another invoice.
  const terms = await caller.withClient((db) => termsOfOrders(db, customers.flatMap((customer) => [...customer.ddts.flatMap((ddt) => ddt.orders), ...customer.shipments.flatMap((shipment) => shipment.orders)].map((order) => order.id))))
  const termsOf = (orders: readonly { readonly id: string }[]): string => [...new Set(orders.map((order) => terms.get(order.id) ?? ''))].sort().join('+')
  type Line = (typeof customers)[number]['ddts'][number]['lines'][number]
  // What a draft holds already waits as that draft.
  const free = (lines: readonly Line[]): Line[] => lines.filter((line) => new Dec(line.notInvoiced).minus(line.inDraft).gt(0))
  const about = (lines: readonly Line[]) => ({
    pieces: lines.reduce((sum, line) => sum.plus(line.notInvoiced).minus(line.inDraft), new Dec(0)).toString(),
    what: [...new Set(lines.flatMap((line) => (line.description ? [line.description] : [])))].slice(0, 2).join(', ') || null,
    // Only the pieces that are still free, as they become one invoice: what a draft holds already is that draft's.
    amount: asMoney('price', lines.reduce((sum, line) => sum + (line.unitPrice === null ? 0 : toMinorUnits(lineAmount(new Dec(line.unitPrice as unknown as string), new Dec(line.notInvoiced).minus(line.inDraft)), prices.get(line.salesOrderLineId)?.currency ?? 'EUR')), 0)),
    currency: lines.map((line) => prices.get(line.salesOrderLineId)?.currency).find((value) => value !== undefined) ?? 'EUR',
    lineIds: lines.map((line) => line.salesOrderLineId),
  })
  const rows = customers.flatMap((customer) => {
    const party = { id: customer.partyId, name: names.get(customer.partyId) ?? customer.legalName }
    const monthly = customer.preset === 'TD24'
    return [
      ...customer.ddts.flatMap((ddt) => {
        const lines = free(ddt.lines)
        return lines.length === 0 ? [] : [{ key: `ddt|${ddt.ddtId}`, ddtId: ddt.ddtId, shipmentId: null, salesOrderId: null, companyId: ddt.companyId, party, orders: ddt.orders, terms: termsOf(ddt.orders), ...about(lines), leftOn: ddt.date, until: ddt.deadline?.dueBy ?? null, daysLeft: ddt.deadline?.daysLeft ?? null, monthly }]
      }),
      // A shipment without a delivery note is invoiced order by order.
      ...customer.shipments.flatMap((shipment) =>
        shipment.orders.flatMap((order) => {
          const lines = free(shipment.lines).filter((line) => (line.orderId ?? shipment.orders[0]!.id) === order.id)
          return lines.length === 0 ? [] : [{ key: `shipment|${shipment.shipmentId}|${order.id}`, ddtId: null, shipmentId: shipment.shipmentId, salesOrderId: order.id, companyId: shipment.companyId, party, orders: [order], terms: termsOf([order]), ...about(lines), leftOn: shipment.shippedOn, until: shipment.deadline?.dueBy ?? null, daysLeft: shipment.deadline?.daysLeft ?? null, monthly: false }]
        }),
      ),
    ]
  })
  const shown = page(rows.sort((a, b) => (a.daysLeft ?? NO_LAST_DAY) - (b.daysLeft ?? NO_LAST_DAY) || a.leftOn.localeCompare(b.leftOn) || a.key.localeCompare(b.key)))
  // The rule the invoice itself asks (no price yet, or the customer did not agree to it), so no row looks ready that the press would refuse.
  // Asked for the rows that are shown only: it reads each order's history.
  const holds = await caller.withClient((db) => priceHoldsInvoice(db, shown.rows.flatMap((row) => row.lineIds)))
  return { count: shown.count, rows: shown.rows.map(({ lineIds, ...row }) => ({ ...row, noPrice: lineIds.some((id) => holds.has(id)) })) }
}

async function refusedOf(db: Reader, where: Prisma.InvoiceWhereInput, now: Date) {
  const rows = await db.invoice.findMany({ where: { AND: [where, { status: { in: ['REJECTED', 'ERROR'] } }] }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }], select: { id: true, number: true, companyId: true, status: true, grossTotal: true, currency: true, buyer: { select: { id: true, legalName: true, tradeName: true } } } })
  const views = []
  for (const row of rows.slice(0, MAX_WORK_ROWS)) {
    const send = (await readSends(db, row.id)).at(-1) ?? null
    const refusal = send ? (await readNotifications(db, row.id)).filter((note) => note.submissionId === send.id && note.type === 'NS').sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())[0] : undefined
    const error = refusal ? (sdiErrorsOf(refusal.payload)[0] ?? null) : null
    const failure = row.status === 'ERROR' ? failureOf(send?.failureReason ?? null) : null
    const rejectedAt = refusal?.receivedAt ?? send?.outcomeAt ?? null
    views.push({
      id: row.id,
      number: row.number,
      companyId: row.companyId,
      party: { id: row.buyer.id, name: nameOf(row.buyer) },
      gross: asMoney('price', row.grossTotal),
      currency: row.currency,
      state: row.status as 'REJECTED' | 'ERROR',
      code: error?.code ?? failure?.code ?? null,
      words: error?.words ?? failure?.words ?? null,
      until: row.status === 'REJECTED' && rejectedAt ? deadlineState(rejectedAt, businessDate(now)).deadline : null,
    })
  }
  return { count: rows.length, rows: views }
}

async function saidOf(db: Reader, where: Prisma.PaymentNoticeWhereInput) {
  const rows = await db.paymentNotice.findMany({
    where: { AND: [where, { state: 'OPEN' }] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, version: true, companyId: true, partyId: true, amount: true, currency: true, paidOn: true, method: true, note: true, fileId: true, createdAt: true, salesOrder: { select: { id: true, number: true } } },
  })
  const names = await namesOf(db, rows.map((row) => row.partyId))
  return page(
    rows.map((row) => ({
      id: row.id,
      version: row.version,
      companyId: row.companyId,
      party: { id: row.partyId, name: names.get(row.partyId) ?? '—' },
      order: { id: row.salesOrder.id, number: row.salesOrder.number },
      amount: asMoney('price', row.amount),
      currency: row.currency,
      paidOn: day(row.paidOn),
      method: row.method,
      note: row.note,
      hasFile: row.fileId !== null,
      at: toUtcIso(row.createdAt),
    })),
  )
}

async function lateOf(db: Reader, may: (scope: { companyId: string; partyId: string }) => boolean, companyId: string | undefined, days: GroupToday) {
  const open = (await openInvoices(db, { companyId: companyId ?? null, partyId: null, asOf: days })).filter(may)
  const late = open
    .flatMap((row) => {
      const today = days.of(row.companyId)
      const dueDate = row.instalments.filter((instalment) => instalment.open > 0 && instalment.dueDate !== null && instalment.dueDate < today).map((instalment) => instalment.dueDate!).sort()[0]
      return dueDate ? [{ row, dueDate, daysLate: daysBetween(dueDate, today) }] : []
    })
    .sort((a, b) => b.daysLate - a.daysLate || a.row.number.localeCompare(b.row.number))
  const shown = late.slice(0, MAX_WORK_ROWS)
  const ids = shown.map(({ row }) => row.id)
  const names = await namesOf(db, shown.map(({ row }) => row.partyId))
  const orderIds = [...new Set(shown.flatMap(({ row }) => (row.salesOrderId ? [row.salesOrderId] : [])))]
  const orders = new Map((orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true } })).map((row) => [row.id, row]))
  const reminders = ids.length === 0 ? [] : await db.paymentReminder.findMany({ where: { invoiceIds: { hasSome: ids }, status: { in: ['PREPARED', 'APPROVED', 'SENT'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, version: true, action: true, status: true, sentAt: true, invoiceIds: true } })
  return {
    count: late.length,
    rows: shown.map(({ row, dueDate, daysLate }) => {
      const own = reminders.filter((reminder) => reminder.invoiceIds.includes(row.id))
      const sent = own.filter((reminder) => reminder.status === 'SENT')
      const ready = own.find((reminder) => reminder.status !== 'SENT') ?? null
      const last = sent.map((reminder) => reminder.sentAt).filter((value) => value !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
      return {
        id: row.id,
        number: row.number,
        companyId: row.companyId,
        party: { id: row.partyId, name: names.get(row.partyId) ?? '—' },
        order: (row.salesOrderId ? orders.get(row.salesOrderId) : undefined) ?? null,
        open: asMoney('price', row.instalments.reduce((sum, instalment) => sum + instalment.open, 0)),
        /** What of it is past its day: a reminder asks for this and no more. */
        lateOpen: asMoney('price', row.instalments.reduce((sum, instalment) => (instalment.dueDate !== null && instalment.dueDate < days.of(row.companyId) ? sum + instalment.open : sum), 0)),
        currency: row.currency,
        dueDate,
        dueDateKnown: row.dueDateKnown,
        daysLate,
        reminded: sent.length,
        remindedAt: last ? toUtcIso(last) : null,
        reminder: ready ? { id: ready.id, version: ready.version, action: ready.action as 'EMAIL' | 'CALL' | 'LETTER', status: ready.status as 'PREPARED' | 'APPROVED' } : null,
      }
    }),
  }
}

async function draftsOf(db: Reader, where: Prisma.InvoiceWhereInput, today: GroupToday) {
  const waiting = await db.moneyPress.findMany({ where: { kind: 'INVOICE_SEND', status: { in: ['WAITING', 'ACTED'] } }, select: { recordId: true } })
  const wanted: Prisma.InvoiceWhereInput = { AND: [where, { status: 'DRAFT' }, waiting.length === 0 ? {} : { id: { notIn: waiting.map((row) => row.recordId) } }] }
  const count = await db.invoice.count({ where: wanted })
  const rows = await db.invoice.findMany({
    where: wanted,
    orderBy: { id: 'asc' },
    take: MAX_WORK_ROWS,
    select: { id: true, version: true, docType: true, companyId: true, grossTotal: true, currency: true, createdAt: true, createdById: true, buyer: { select: { id: true, legalName: true, tradeName: true } }, salesOrder: { select: { id: true, number: true } }, lines: { select: { kind: true, quantity: true, ddtId: true, salesOrderLine: { select: { order: { select: { id: true, number: true } } } } } } },
  })
  const authors = [...new Set(rows.flatMap((row) => (row.createdById ? [row.createdById] : [])))]
  const people = new Map((authors.length === 0 ? [] : await db.user.findMany({ where: { id: { in: authors } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
  const ddtIds = [...new Set(rows.flatMap((row) => row.lines.flatMap((line) => (line.ddtId ? [line.ddtId] : []))))]
  const deadlines = ddtIds.length === 0 ? new Map() : await ddtDeadlines(db, await readDdts(db, { id: { in: ddtIds } }), today)
  return {
    count,
    rows: rows.map((row) => {
      const goods = row.lines.filter((line) => line.kind === 'GOODS')
      const until = goods.flatMap((line) => (line.ddtId && deadlines.has(line.ddtId) ? [deadlines.get(line.ddtId)!] : [])).sort((a, b) => a.daysLeft - b.daysLeft)[0] ?? null
      const orders = new Map([...(row.salesOrder ? [row.salesOrder] : []), ...goods.flatMap((line) => (line.salesOrderLine ? [line.salesOrderLine.order] : []))].map((order) => [order.id, order]))
      return {
        id: row.id,
        version: row.version,
        docType: row.docType as InvoiceDocType,
        companyId: row.companyId,
        party: { id: row.buyer.id, name: nameOf(row.buyer) },
        orders: [...orders.values()],
        pieces: goods.reduce((sum, line) => sum.plus(line.quantity), new Dec(0)).toString(),
        gross: asMoney('price', row.grossTotal),
        currency: row.currency,
        startedAt: toUtcIso(row.createdAt),
        startedBy: row.createdById ? (people.get(row.createdById) ?? null) : null,
        until: until?.dueBy ?? null,
        daysLeft: until?.daysLeft ?? null,
      }
    }),
  }
}

async function freeRows(db: Reader, context: OfficeContext, company: { readonly companyId?: string }) {
  const seen = (await freeMoneyOf(db, company)).filter((row) => mayOn(context, PAYMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId }))
  const names = new Map((seen.length === 0 ? [] : await db.party.findMany({ where: { id: { in: [...new Set(seen.map((row) => row.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })).map((row) => [row.id, nameOf(row)]))
  return seen.map((row) => ({
    depositRequestId: row.depositRequestId,
    companyId: row.companyId,
    party: { id: row.partyId, name: names.get(row.partyId) ?? '—' },
    order: row.order,
    amount: asMoney('price', row.amount),
    currency: row.currency,
    mayFree: mayOn(context, PAYMENTS_RECORD, { companyId: row.companyId, partyId: row.partyId }),
  }))
}

export async function invoiceWork(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const company = query.companyId ? { companyId: query.companyId } : {}
  const goods = await goodsOf(caller, query.companyId)
  return caller.withClient(async (db) => {
    const days = await groupToday(db, now)
    const where: Prisma.InvoiceWhereInput = { AND: [invoiceWall(actor), company] }
    const seesLate = holds(actor, RECEIVABLES_VIEW)
    const late = seesLate ? await lateOf(db, (scope) => mayOn(context, RECEIVABLES_VIEW, scope), query.companyId, days) : null
    const remindersOn: string[] = []
    if (seesLate) for (const row of await db.company.findMany({ where: { AND: [scopeWhere(actor, RECEIVABLES_VIEW, { company: 'id' }) as Prisma.CompanyWhereInput, query.companyId ? { id: query.companyId } : {}] }, select: { id: true } })) if ((await settingsFor(db, row.id)).remindersEnabled) remindersOn.push(row.id)
    return {
      asOf: dayToSay(days, query.companyId),
      goods,
      deposits: page((await depositWaitRows(db, context, company, days, now)).filter((row) => !row.vatFirst)),
      free: holds(actor, PAYMENTS_VIEW) ? page(await freeRows(db, context, company)) : null,
      vat: await depositsWaitingForVat(db, context, company),
      refused: await refusedOf(db, where, now),
      notSent: await notSentOf(db, where, businessDate(now)), // the Italian tax office counts its days in Italy
      said: holds(actor, PAYMENTS_VIEW) ? await saidOf(db, { AND: [scopeWhere(actor, PAYMENTS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.PaymentNoticeWhereInput, company] }) : null,
      late,
      remindersOn,
      drafts: await draftsOf(db, where, days),
    }
  })
}
