import type { Prisma } from '@nexus/factory-db'
import { can, holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { supplierInvoiceYesWords } from '@nexus/factory-domain/insights/words'
import { addDays } from '@nexus/factory-domain/money/currency/rates'
import { PAYABLES_APPROVE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { capped, CHECK_LIMIT, dayOrNull, partyNames, type Source } from '../../insights/sources/common'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'
import { firstYesOf } from '../approve'
import { INVOICE_COLUMNS, peopleNames, preparationOf, RECORD } from '../store'
import { awaitedYesOf, newSupplierRefusals, whoSaysYes } from './who-says-yes'

/**
 * An invoice of a supplier that waits for somebody else's yes is heard by the ones who may say it: a row on Today while it waits, and one bell
 * when it begins to wait. Who prepared it (typed it in, took a difference, said the first of two yeses) hears the answer: yes, or no with its
 * reason on the invoice. No amount in any of them; nobody is told of what they did themselves.
 */

const COMPANY_SCOPE = { company: 'companyId', party: 'partyId' } as const
/** Due by then: it stands before the others. */
const SOON = 3

/** Today: the supplier invoices this reader may say yes to now. The first ones to pay stand first. */
export const supplierInvoiceYes: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.supplierInvoice.findMany({
      where: { AND: [scopeWhere(viewer.actor, PAYABLES_APPROVE, COMPANY_SCOPE) as Prisma.SupplierInvoiceWhereInput, { kind: 'INVOICE', status: 'RECEIVED', matchStatus: { notIn: ['PENDING', 'WAITING_GOODS'] } }] },
      select: INVOICE_COLUMNS,
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: CHECK_LIMIT + 1,
    })
    const { rows, complete } = capped(found, CHECK_LIMIT)
    const mine = []
    for (const row of rows) {
      const awaited = await awaitedYesOf(db, row)
      if (!awaited || !(await awaited.may(viewer.personId))) continue
      // The first invoice of a supplier they added is somebody else's yes, when somebody else may.
      if ((await newSupplierRefusals(db, row, viewer.personId, viewer.now, true)).length > 0) continue
      mine.push({ row, firstById: awaited.firstById })
    }
    const suppliers = await partyNames(db, mine.map(({ row }) => row.partyId))
    const people = await peopleNames(db, mine.map(({ firstById }) => firstById))
    const candidates: AttentionCandidate[] = mine.map(({ row, firstById }) => {
      const due = dayOrNull(row.dueDate)
      const first = firstById ? (people.get(firstById) ?? null) : null
      return {
        kind: 'SUPPLIER_INVOICE_YES',
        state: first ? 'SECOND' : 'WAITING',
        severity: due !== null && due <= addDays(viewer.today, SOON) ? 'HIGH' : 'MEDIUM',
        record: { type: RECORD, id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.partyId },
        ...supplierInvoiceYesWords({ number: row.number, supplier: suppliers.get(row.partyId) ?? '—', first }),
        due,
        since: row.updatedAt,
      }
    })
    return { kind: 'SUPPLIER_INVOICE_YES', candidates, complete }
  })

interface Payload {
  readonly supplierInvoiceId: string
}
const ASKED = 'notifications.payables.yesAsked'
/** What makes an invoice wait again: a yes taken back, a no opened again. */
const AGAIN: Readonly<Record<string, string>> = { 'supplier_invoice.approval_withdrawn': 'payables.withdrawApproval', 'supplier_invoice.reopened': 'payables.reopen' }
/** What makes an invoice wait for a yes. */
const ASKS = ['supplier_invoice.received', 'supplier_invoice.matched', 'supplier_invoice.difference_accepted', 'supplier_invoice.first_approved', ...Object.keys(AGAIN)]
const openAsks = (context: RuleContext, invoiceId: string) => openNoticesOn(context.tx, { eventTypes: ASKS, messageKeys: [ASKED], recordType: RECORD, recordIds: [invoiceId] })
const nameOf = async (context: RuleContext, partyId: string): Promise<string> => (await context.tx.party.findUnique({ where: { id: partyId }, select: { legalName: true } }))?.legalName ?? '—'
const read = (context: RuleContext, raw: unknown) => context.tx.supplierInvoice.findUnique({ where: { id: (raw as Payload).supplierInvoiceId }, select: INVOICE_COLUMNS })

export const SUPPLIER_INVOICE_YES_NOTICES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'payables.yesAsked',
    events: ASKS,
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const invoice = await read(context, raw)
      if (!invoice || invoice.kind !== 'INVOICE') return []
      const people = (await whoSaysYes(context.tx, invoice, context.now)) ?? []
      if (people.length === 0) return []
      // One bell while it waits: whoever was told already is not told again.
      const told = new Set((await context.tx.notification.findMany({ where: { recordType: RECORD, recordId: invoice.id, messageKey: ASKED, doneAt: null, userId: { in: people.map((person) => person.id) } }, select: { userId: true } })).map((row) => row.userId))
      // Who let it wait again knows it.
      const again = context.event ? AGAIN[context.event.type] : undefined
      if (again) {
        const by = await context.tx.auditLog.findFirst({ where: { recordType: RECORD, recordId: invoice.id, action: again }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { actorId: true } })
        if (by) told.add(by.actorId)
      }
      const supplier = await nameOf(context, invoice.partyId)
      const drafts: Draft[] = []
      for (const person of people) {
        if (told.has(person.id)) continue
        const reader = await context.reader(person.id)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PAYABLES_APPROVE, { companyId: invoice.companyId, partyId: invoice.partyId })) continue
        drafts.push({ userId: person.id, category: 'APPROVAL', record: { type: RECORD, id: invoice.id, label: invoice.number }, companyId: invoice.companyId, anchor: null, messageKey: ASKED, params: { title: supplier }, actorId: null })
      }
      return drafts
    },
    // Who said the first of two yeses is asked no more.
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      if (context.event?.type !== 'supplier_invoice.first_approved') return []
      const invoice = await read(context, raw)
      const firstById = invoice ? (await firstYesOf(context.tx, invoice)).first?.byId : null
      if (!invoice || !firstById) return []
      const open = (await openAsks(context, invoice.id)).map((row) => row.id)
      return open.length === 0 ? [] : (await context.tx.notification.findMany({ where: { id: { in: open }, userId: firstById }, select: { id: true } })).map((row) => row.id)
    },
  },
  {
    name: 'payables.yesAnswered',
    events: ['supplier_invoice.approved', 'supplier_invoice.disputed', 'supplier_invoice.voided'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const invoice = await read(context, raw)
      if (!invoice || invoice.kind !== 'INVOICE' || (invoice.status !== 'APPROVED' && invoice.status !== 'DISPUTED')) return []
      const yes = invoice.status === 'APPROVED'
      const { acceptedByIds } = await preparationOf(context.tx, invoice.id)
      const { first } = await firstYesOf(context.tx, invoice)
      const supplier = await nameOf(context, invoice.partyId)
      const by = yes ? invoice.approvedById : invoice.disputedById
      const drafts: Draft[] = []
      for (const userId of new Set([invoice.createdById, ...acceptedByIds, first?.byId ?? null])) {
        const reader = userId ? await context.reader(userId) : null
        if (!userId || !reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PAYABLES_VIEW, { companyId: invoice.companyId, partyId: invoice.partyId })) continue
        drafts.push({
          userId,
          category: 'APPROVAL',
          record: { type: RECORD, id: invoice.id, label: invoice.number },
          companyId: invoice.companyId,
          anchor: null,
          messageKey: yes ? 'notifications.payables.yesSaid' : 'notifications.payables.noSaid',
          params: { actorId: by, title: supplier },
          actorId: by,
        })
      }
      return drafts
    },
    // It waits for nobody any more.
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      return (await openAsks(context, (raw as Payload).supplierInvoiceId)).map((row) => row.id)
    },
  },
])
