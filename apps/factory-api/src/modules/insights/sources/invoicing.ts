import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { deadlineSeverity } from '@nexus/factory-domain/insights/states'
import { depositInvoiceWaitsWords, invoiceSdiWords, invoiceToIssueShipmentWords, invoiceToIssueWords, type SdiAttentionState } from '@nexus/factory-domain/insights/words' // B-W2b-GB02 (G148): + the shipments without a DDT
import { depositWaitsFor } from '@nexus/factory-domain/invoicing/deposit-waits'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { DUE_SOON_DAYS } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { deadlineState } from '@nexus/factory-domain/invoicing/sdi/deadline'
import { shippedNotInvoiced } from '../../invoicing/from-shipment/queue'
import { readCopies } from '../../invoicing/sdi/copy'
import { filesPending } from '../../invoicing/store'
import { groupToday } from '../../../core/today'
import { depositsThatWait } from '../../payments/deposit-waits'
import { notSentOf } from '../../invoicing/work/tax-office'
import { asDay, capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Money (B-W1-28 invoices, B-W1-50 SDI, B-W1-51 shipped goods): issued invoices that SDI rejected (with the 5-working-day
 * resend deadline of the invoicing module), that nobody sent there (the rule and the last day of the page Invoices), that did not reach SDI, that SDI could not deliver while no courtesy copy
 * went out, or whose XML or PDF is not stored yet; credit notes that are written and not issued; drafts that name an annulled delivery note; and shipped goods not invoiced, per customer, company and month, with
 * the deadline the invoicing module's own queue (GET /invoicing/shipped-not-invoiced) gives them.
 */

const ANNULLED_NOTE = { ddt: { is: { cancellations: { some: {} } } } } as const satisfies Prisma.InvoiceLineWhereInput

/** INVOICE_SDI: invoices that need a person before SDI holds them for the customer. */
export const invoiceSdi: Source = async ({ caller, viewer }) => {
  const scope = scopeWhere(viewer.actor, INVOICES_VIEW, { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput
  return caller.withClient(async (db) => {
    const found = await db.invoice.findMany({
      where: { AND: [scope, { status: { not: 'DRAFT' } }, { OR: [{ status: { in: ['REJECTED', 'ERROR', 'NOT_DELIVERABLE'] } }, { xmlFileId: null, seller: { path: ['taxRegime'], string_starts_with: 'RF' } }, { pdfFileId: null }] }] }, // only an Italian invoice has an e-invoice file
      orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, number: true, companyId: true, buyerPartyId: true, status: true, issuedAt: true, updatedAt: true, createdAt: true, currency: true, netTotal: true, seller: true, xmlFileId: true, pdfFileId: true },
    })
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((row) => row.buyerPartyId))
    // The Italian tax office counts its days in Italy.
    // What nobody sent, as the page Invoices has it. A company without a connection sends nothing from here: its page says so once.
    const unsent = (await notSentOf(db, scope, businessDate(viewer.now, BUSINESS_TIME_ZONE))).rows.filter((row) => row.why !== 'NO_LINK')
    const nobodySent = new Set(unsent.map((row) => row.id))
    const candidates: AttentionCandidate[] = unsent.map((row) => {
      const number = row.number ?? 'without a number'
      return {
        kind: 'INVOICE_SDI',
        state: 'NOT_SENT',
        severity: row.daysLeft <= DUE_SOON_DAYS ? 'HIGH' : 'MEDIUM',
        record: { type: 'Invoice', id: row.id, label: number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.party.id },
        ...invoiceSdiWords({ number, customer: row.party.name, state: 'NOT_SENT', deadline: row.until, late: row.daysLeft < 0 }),
        due: row.until,
        since: asDay(row.issueDate),
      }
    })
    // Credit notes that are written and not issued: a decided return writes one by itself, and nobody else says so.
    const drafts = capped(await db.invoice.findMany({ where: { AND: [scope, { status: 'DRAFT', docType: 'TD04' }] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: SOURCE_LIMIT + 1, select: { id: true, companyId: true, buyerPartyId: true, createdAt: true, currency: true, netTotal: true, creditOf: { select: { number: true } } } }), SOURCE_LIMIT)
    const buyers = await partyNames(db, drafts.rows.map((row) => row.buyerPartyId))
    for (const row of drafts.rows) {
      const customer = buyers.get(row.buyerPartyId) ?? 'the customer'
      candidates.push({
        kind: 'INVOICE_SDI',
        state: 'CREDIT_DRAFT',
        severity: 'MEDIUM',
        record: { type: 'Invoice', id: row.id, label: customer },
        scope: { companyId: row.companyId, siteId: null, partyId: row.buyerPartyId },
        ...invoiceSdiWords({ number: row.creditOf?.number ?? null, customer, state: 'CREDIT_DRAFT', deadline: null }),
        due: null,
        since: row.createdAt,
        amounts: { currency: row.currency, netAmount: row.netTotal },
      })
    }
    // Drafts that bill goods of a delivery note that was annulled since: they are never issued so, and only the press "Issue" said it.
    const stale = capped(
      await db.invoice.findMany({
        where: { AND: [scope, { status: 'DRAFT', lines: { some: ANNULLED_NOTE } }] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: SOURCE_LIMIT + 1,
        select: { id: true, companyId: true, buyerPartyId: true, createdAt: true, currency: true, netTotal: true, lines: { where: ANNULLED_NOTE, select: { ddt: { select: { number: true, cancellations: { select: { cancelledAt: true } } } } } } },
      }),
      SOURCE_LIMIT,
    )
    const billed = await partyNames(db, stale.rows.map((row) => row.buyerPartyId))
    for (const row of stale.rows) {
      const customer = billed.get(row.buyerPartyId) ?? 'the customer'
      const notes = row.lines.flatMap((line) => line.ddt ?? [])
      const annulled = notes.flatMap((note) => note.cancellations.map((entry) => entry.cancelledAt.getTime()))
      candidates.push({
        kind: 'INVOICE_SDI',
        state: 'NOTE_ANNULLED',
        severity: 'MEDIUM',
        record: { type: 'Invoice', id: row.id, label: customer },
        scope: { companyId: row.companyId, siteId: null, partyId: row.buyerPartyId },
        ...invoiceSdiWords({ number: [...new Set(notes.map((note) => note.number))].sort().join(', '), customer, state: 'NOTE_ANNULLED', deadline: null }),
        due: null,
        since: annulled.length > 0 ? new Date(Math.min(...annulled)) : row.createdAt,
        amounts: { currency: row.currency, netAmount: row.netTotal },
      })
    }
    for (const row of rows) {
      // Its files are made when it is sent: that is the job, not the files.
      if (nobodySent.has(row.id)) continue
      let state: SdiAttentionState
      let deadline: string | null = null
      let since = row.issuedAt ?? row.createdAt
      if (row.status === 'REJECTED') {
        state = 'REJECTED'
        const latest = await db.sdiSubmission.findFirst({ where: { invoiceId: row.id }, orderBy: { attempt: 'desc' }, select: { id: true, outcomeAt: true } })
        const ns = latest ? await db.sdiNotification.findFirst({ where: { submissionId: latest.id, type: 'NS' }, orderBy: { receivedAt: 'asc' }, select: { receivedAt: true } }) : null
        const rejectedAt = ns?.receivedAt ?? latest?.outcomeAt ?? null
        if (rejectedAt) {
          deadline = deadlineState(rejectedAt, businessDate(viewer.now, BUSINESS_TIME_ZONE)).deadline
          since = rejectedAt
        }
      } else if (row.status === 'ERROR') {
        state = 'ERROR'
        since = row.updatedAt
      } else if (row.status === 'NOT_DELIVERABLE') {
        // The courtesy copy goes out by itself (worker handler invoicing.sdiCourtesyCopy): a person only when none did.
        if ((await readCopies(db, row.id)).queued.length > 0) continue
        state = 'NOT_DELIVERABLE'
        since = row.updatedAt
      } else if (filesPending(row)) {
        state = 'FILES_PENDING'
      } else {
        continue
      }
      const number = row.number ?? 'without a number'
      candidates.push({
        kind: 'INVOICE_SDI',
        state,
        severity: state === 'REJECTED' || state === 'ERROR' ? 'HIGH' : 'MEDIUM',
        record: { type: 'Invoice', id: row.id, label: number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.buyerPartyId },
        ...invoiceSdiWords({ number, customer: names.get(row.buyerPartyId) ?? 'the customer', state, deadline }),
        due: deadline,
        since,
        amounts: { currency: row.currency, netAmount: row.netTotal },
      })
    }
    return { kind: 'INVOICE_SDI', candidates, complete: complete && drafts.complete && stale.complete }
  })
}

/** INVOICE_TO_ISSUE: per customer, company and month, the DDTs whose goods no issued invoice bills yet. */
export const invoiceToIssue: Source = async ({ caller, viewer }) => {
  const queue = await shippedNotInvoiced(caller, {})
  const candidates: AttentionCandidate[] = []
  for (const customer of queue.customers) {
    for (const month of customer.months) {
      const ddts = customer.ddts.filter((ddt) => month.ddtIds.includes(ddt.ddtId))
      if (ddts.length === 0 || month.deadline === null) continue
      const oldest = ddts.map((ddt) => ddt.date).sort()[0]!
      candidates.push({
        kind: 'INVOICE_TO_ISSUE',
        state: month.deadline.state,
        severity: deadlineSeverity(month.deadline.state),
        record: { type: 'Party', id: customer.partyId, label: customer.legalName },
        scope: { companyId: customer.companyId, siteId: null, partyId: customer.partyId },
        ...invoiceToIssueWords({ customer: customer.legalName, month: month.month, ddts: ddts.map((ddt) => ddt.number), docType: month.deadline.docType, dueBy: month.deadline.dueBy, daysLeft: month.deadline.daysLeft }),
        due: month.deadline.dueBy,
        since: asDay(oldest),
        subKey: `${customer.companyId}:${month.month}`,
        condition: ddts.map((ddt) => ddt.ddtId),
      })
    }
  }
  // ---- B-W2b-GB02 (G148): each shipment that left without a DDT and is not invoiced (its immediate invoice: 12 days).
  for (const customer of queue.customers) {
    for (const shipment of customer.shipments) {
      if (shipment.deadline === null) continue // outside Italy: no last day; its row on Today is "Shipped, not invoiced"
      candidates.push({
        kind: 'INVOICE_TO_ISSUE',
        state: shipment.deadline.state,
        severity: deadlineSeverity(shipment.deadline.state),
        record: { type: 'Party', id: customer.partyId, label: customer.legalName },
        scope: { companyId: customer.companyId, siteId: null, partyId: customer.partyId },
        ...invoiceToIssueShipmentWords({ customer: customer.legalName, shipment: shipment.number, shippedDate: shipment.shippedOn, dueBy: shipment.deadline.dueBy, daysLeft: shipment.deadline.daysLeft }),
        due: shipment.deadline.dueBy,
        since: asDay(shipment.shippedOn),
        subKey: `${customer.companyId}:shipment:${shipment.shipmentId}`,
        condition: [shipment.shipmentId],
      })
    }
  }
  // ---- end B-W2b-GB02
  // Paid deposits whose own invoice was refused, or was never made: what they wait for, and the day of the law. What is missing at the customer
  // is the customer's row (the press opens the place that takes it); the rest is the order's.
  const scope = scopeWhere(viewer.actor, INVOICES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.DepositRequestWhereInput
  const { waits, names } = await caller.withClient(async (db) => {
    const found = await depositsThatWait(db, scope, await groupToday(db, viewer.now), viewer.now)
    return { waits: found, names: await partyNames(db, found.map((row) => row.partyId)) }
  })
  for (const row of waits) {
    if (row.order === null) continue
    const customer = names.get(row.partyId) ?? 'the customer'
    const waitsFor = depositWaitsFor(row.problems, row.vatFirst)
    const atCustomer = waitsFor === 'CUSTOMER_TAX' || waitsFor === 'CUSTOMER'
    candidates.push({
      kind: 'INVOICE_TO_ISSUE',
      state: `DEPOSIT_${row.state}`,
      // Never "when you can": nobody but a person can end it, and the day of the law runs.
      severity: row.state === 'OPEN' ? 'MEDIUM' : 'HIGH',
      record: atCustomer ? { type: 'Party', id: row.partyId, label: customer } : { type: 'SalesOrder', id: row.order.id, label: row.order.number },
      scope: { companyId: row.companyId, siteId: null, partyId: row.partyId },
      ...depositInvoiceWaitsWords({ customer, order: row.order.number, waitsFor, dueBy: row.until, daysLeft: row.daysLeft }),
      due: row.until,
      since: asDay(row.paidOn),
      subKey: `${row.companyId}:deposit:${row.depositRequestId}`,
      condition: [waitsFor],
    })
  }
  // N33: the queue reads every one of them.
  return { kind: 'INVOICE_TO_ISSUE', candidates, complete: true }
}
