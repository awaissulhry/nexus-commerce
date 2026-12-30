import { isEuMemberState } from '@nexus/factory-domain/tax/eu'
import type { Prisma } from '@nexus/factory-db'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { deadlineStateOf, DEADLINE_STATES, SELF_INVOICE_KINDS, selfInvoiceDeadline, selfInvoiceNeed, throughCustoms, type SelfInvoiceKind } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import { z } from 'zod'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { officeContextOf, type Reader } from '../store'
import { sentElsewhere, taxOfficeOf } from '../tax-office'
import { readSettings } from '../test-mode/store'

/**
 * The bills that ask for a document of our own with the Italian VAT (./self-invoices.ts makes it) and have none that went to the tax office. One
 * read for everybody who says it: the bill's page, the checks of the month (accounting/facts.ts), the page Today (insights/sources/eu-papers.ts).
 * Nothing is made by itself.
 *
 *   GET  /invoicing/self-invoices/needs/:supplierInvoiceId   payables.view: whether this bill needs one, by when, where it stands, who makes them
 *   POST /invoicing/self-invoices/made-by                    invoices.manage: "our accountant makes them", or "we do": said once for the company,
 *                                                            kept in its history (the newest word counts). While the accountant makes them
 *                                                            nobody here is reminded, and the check of the month passes.
 *   POST /invoicing/self-invoices/needs/:supplierInvoiceId/customs   invoices.manage: "these goods came through customs" (or not, after all): the customs'
 *                                                            paper is the document then, and the bill asks for none. Kept in the bill's history.
 */
export const MADE_BY = ['US', 'ACCOUNTANT'] as const
export type MadeBy = (typeof MADE_BY)[number]
const MADE_BY_ACTION = 'invoices.selfInvoicesMadeBy'
const CUSTOMS_ACTION = 'invoices.goodsThroughCustoms'

/** NONE: nobody made it; DRAFT: made, not issued; NOT_SENT: it has its number and is not at the tax office. */
export const NEED_STANDS = ['NONE', 'DRAFT', 'NOT_SENT'] as const
export type NeedStands = (typeof NEED_STANDS)[number]

export interface SelfInvoiceNeed {
  readonly supplierInvoiceId: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  readonly receivedOn: string
  readonly deadline: string
  /** Null: goods and services on one bill, the kind is a person's word. */
  readonly kind: SelfInvoiceKind | null
  /** The supplier is in the EU: its goods have a TD18; goods from elsewhere come through customs. */
  readonly eu: boolean
  /** Its goods come through customs (not from San Marino). */
  readonly viaCustoms: boolean
  readonly stands: NeedStands
  readonly invoiceId: string | null
}

const day = (value: Date): string => value.toISOString().slice(0, 10)

/** Who makes them for these companies; a company that never said: nothing. */
export async function madeByOf(db: Pick<Reader, 'auditLog'>, companyIds: readonly string[]): Promise<Map<string, MadeBy>> {
  const rows = companyIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'Company', recordId: { in: [...companyIds] }, action: MADE_BY_ACTION }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  return new Map(rows.map((row) => [row.recordId!, (row.after as { by?: unknown } | null)?.by === 'ACCOUNTANT' ? 'ACCOUNTANT' : 'US']))
}

/** Of these bills, those whose goods came through customs, as a person said it: the newest word counts. */
async function saidCustoms(db: Pick<Reader, 'auditLog'>, billIds: readonly string[]): Promise<Set<string>> {
  const rows = billIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'SupplierInvoice', recordId: { in: [...billIds] }, action: CUSTOMS_ACTION }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  const said = new Map(rows.map((row) => [row.recordId!, (row.after as { customs?: unknown } | null)?.customs === true]))
  return new Set([...said].flatMap(([id, customs]) => (customs ? [id] : [])))
}

/** What of these bills still needs its document (`where`: which the reader may see), the soonest day first. Read only. */
export async function selfInvoiceNeeds(db: Reader, where: Prisma.SupplierInvoiceWhereInput): Promise<SelfInvoiceNeed[]> {
  const rows = await db.supplierInvoice.findMany({
    where: { AND: [where, { kind: 'INVOICE', status: { not: 'VOIDED' }, fromBefore: false /* of the old program: its books are closed there */, OR: [{ party: { country: { not: 'IT' } } }, { lines: { some: { vatNature: { startsWith: 'N6' } } } }] }] },
    select: {
      id: true,
      companyId: true,
      partyId: true,
      number: true,
      receivedOn: true,
      vatTotal: true,
      source: true,
      party: { select: { country: true } },
      lines: { select: { kind: true, vatNature: true } },
      selfInvoices: { where: { status: { not: 'CANCELLED' } }, select: { kind: true, deadline: true, status: true, invoice: { select: { id: true, status: true } } } },
    },
    orderBy: [{ receivedOn: 'asc' }, { id: 'asc' }],
  })
  if (rows.length === 0) return []
  const companies = await db.company.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.companyId))] } }, select: { id: true, country: true, address: true } })
  const italian = new Set(companies.filter((company) => inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })).map((company) => company.id))
  const waits = new Set<string>()
  for (const companyId of italian) if ((await taxOfficeOf(db, companyId)) !== null) waits.add(companyId)
  const elsewhere = await sentElsewhere(db, rows.flatMap((row) => row.selfInvoices.flatMap((self) => (self.invoice?.status === 'ISSUED' ? [self.invoice.id] : []))))
  // Only where goods come through customs: within the EU, and from San Marino, they do not, and their bill asks again if the supplier's country was wrong.
  const customs = await saidCustoms(db, rows.flatMap((row) => (throughCustoms(row.party.country) ? [row.id] : [])))
  return rows
    .filter((row) => italian.has(row.companyId))
    .filter((row) => row.selfInvoices.length > 0 || !customs.has(row.id))
    .flatMap((row): SelfInvoiceNeed[] => {
      const self = row.selfInvoices[0] ?? null
      const own = { eu: isEuMemberState(row.party.country.toUpperCase()), viaCustoms: throughCustoms(row.party.country), supplierInvoiceId: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, receivedOn: day(row.receivedOn), deadline: self ? day(self.deadline) : selfInvoiceDeadline(day(row.receivedOn)), invoiceId: self?.invoice?.id ?? null }
      if (self) {
        if (self.status === 'PENDING') return [{ ...own, kind: self.kind as SelfInvoiceKind, stands: self.invoice ? 'DRAFT' : 'NONE' }]
        return self.invoice?.status === 'ISSUED' && waits.has(row.companyId) && !elsewhere.has(self.invoice.id) ? [{ ...own, kind: self.kind as SelfInvoiceKind, stands: 'NOT_SENT' }] : []
      }
      const need = selfInvoiceNeed({ country: row.party.country, lineKinds: row.lines.map((line) => line.kind), lineNatures: row.lines.map((line) => line.vatNature), vatTotal: row.vatTotal, typed: row.source === 'MANUAL' })
      return need ? [{ ...own, kind: need.kind, stands: 'NONE' }] : []
    })
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
}

export const billNeedContract = defineContract({
  params: input({ supplierInvoiceId: id() }),
  response: {
    200: output({
      need: output({
        kind: z.enum(SELF_INVOICE_KINDS).nullable(),
        eu: z.boolean(),
        viaCustoms: z.boolean(),
        stands: z.enum(NEED_STANDS),
        invoiceId: id().nullable(),
        deadline: businessDate(),
        state: z.enum(DEADLINE_STATES),
        daysLeft: z.number().int(),
      }).nullable(),
      madeBy: z.enum(MADE_BY).nullable(),
      /** A person said that its goods came through customs: it needs none. */
      customs: z.boolean(),
      may: output({ make: z.boolean(), say: z.boolean() }),
    }),
  },
})

export async function billNeed(caller: CommandCaller, supplierInvoiceId: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (db) => {
    const bill = isUuid(supplierInvoiceId) ? await db.supplierInvoice.findUnique({ where: { id: supplierInvoiceId }, select: { id: true, companyId: true, partyId: true } }) : null
    const scope = bill ? { companyId: bill.companyId, partyId: bill.partyId } : null
    if (!bill || !scope || !can(actor, PAYABLES_VIEW, scope)) throw new NotFoundError('Supplier invoice not found.')
    const [need = null] = await selfInvoiceNeeds(db, { id: bill.id })
    const state = need ? deadlineStateOf(need.deadline, await companyDay(db, bill.companyId, serverClock.now()), 'PENDING') : null
    return {
      need: need && state ? { kind: need.kind, eu: need.eu, viaCustoms: need.viaCustoms, stands: need.stands, invoiceId: need.invoiceId, deadline: need.deadline, state: state.state, daysLeft: state.daysLeft } : null,
      madeBy: (await madeByOf(db, [bill.companyId])).get(bill.companyId) ?? null,
      customs: need === null && (await saidCustoms(db, [bill.id])).has(bill.id),
      may: { make: can(actor, INVOICES_VIEW, scope) && can(actor, INVOICES_MANAGE, scope) && can(actor, 'money.cost', scope), say: can(actor, INVOICES_MANAGE, { companyId: bill.companyId }) },
    }
  })
}

export const customsContract = defineContract({ params: input({ supplierInvoiceId: id() }), body: input({ customs: z.boolean() }), response: { 200: output({ supplierInvoiceId: id(), customs: z.boolean() }) } })

/** The goods of this bill came through customs (or did not, after all): a word about one bill of a supplier outside the EU. */
export async function sayCustoms(caller: CommandCaller, supplierInvoiceId: string, customs: boolean, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const bill = await caller.withClient(async (db) => (isUuid(supplierInvoiceId) ? await db.supplierInvoice.findUnique({ where: { id: supplierInvoiceId }, select: { id: true, companyId: true, partyId: true, status: true, matchStatus: true, party: { select: { country: true } } } }) : null))
  const scope = bill ? { companyId: bill.companyId, partyId: bill.partyId } : null
  if (!bill || !scope || !can(actorOf(context), PAYABLES_VIEW, scope)) throw new NotFoundError('Supplier invoice not found.', 'Fattura non trovata.')
  if (!can(actorOf(context), INVOICES_MANAGE, scope)) throw new ForbiddenError()
  if (customs && !throughCustoms(bill.party.country)) throw new InvalidStateError('Goods from this country come without customs.', 'La merce da questo paese arriva senza dogana.')
  const { result } = await command(caller, { name: CUSTOMS_ACTION, idempotencyKey, input: { supplierInvoiceId, customs } }, async (tools) => {
    tools.audit({ action: CUSTOMS_ACTION, recordType: 'SupplierInvoice', recordId: bill.id, companyId: bill.companyId, before: { customs: (await saidCustoms(tools.tx, [bill.id])).has(bill.id) }, after: { customs } })
    tools.emit({ type: 'supplier_invoice.changed', subject: bill.id, companyId: bill.companyId, payload: { supplierInvoiceId: bill.id, partyId: bill.partyId, status: bill.status, matchStatus: bill.matchStatus, fields: ['customs'] } })
    return { supplierInvoiceId: bill.id, customs }
  })
  return result
}

export const madeByContract = defineContract({ body: input({ companyId: id(), by: z.enum(MADE_BY) }), response: { 200: output({ companyId: id(), by: z.enum(MADE_BY) }) } })

/** Who makes these documents for the company, from now on. */
export async function sayMadeBy(caller: CommandCaller, body: { readonly companyId: string; readonly by: MadeBy }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const company = await caller.withClient((db) => db.company.findUnique({ where: { id: body.companyId }, select: { id: true } }))
  if (!company || !can(actorOf(context), INVOICES_MANAGE, { companyId: company.id })) throw new NotFoundError('Company not found.')
  const { result } = await command(caller, { name: MADE_BY_ACTION, idempotencyKey, input: body }, async (tools) => {
    const before = (await madeByOf(tools.tx, [company.id])).get(company.id) ?? null
    tools.audit({ action: MADE_BY_ACTION, recordType: 'Company', recordId: company.id, companyId: company.id, before: { by: before }, after: { by: body.by } })
    const { testMode, simulateOutcome, selfInvoicesOn } = await readSettings(tools.tx, company.id)
    tools.emit({ type: 'e_invoicing.settings_changed', subject: company.id, companyId: company.id, payload: { companyId: company.id, action: 'WHO_MAKES', testMode, simulateOutcome, selfInvoicesOn } })
    return { companyId: company.id, by: body.by }
  })
  return result
}
