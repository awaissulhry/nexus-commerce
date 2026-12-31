import { said, DomainError, ForbiddenError, isDomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { newParty, type PartyRole } from '@nexus/factory-domain/parties/rules'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { suggestPartyCode } from '@nexus/factory-domain/parties/new-customer'
import { PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { FROM_BEFORE_RULE, fromBeforeProblems, type FromBeforeSide } from '@nexus/factory-domain/payments/from-before/rules'
import { PAYMENTS_RECORD, PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { insertParty } from '../../parties/store'
import { rematchInCommand } from '../../payables/matching'
import { voidInvoice } from '../../payables/invoices'
import { paidOnDeposits } from '../paid-on-deposit'
import { oldInvoicesOf } from './owed'
import { lockMoney } from '../locks'
import { assertMay, officeContextOf } from '../store'
import { orderTermsSource, termsJsonOf } from '../../invoicing/terms'
import { addDays } from '@nexus/factory-domain/money/currency/rates'

/**
 * WHAT WAS OPEN ON THE FIRST DAY (domain payments/from-before): the invoices of the old program that customers still pay, and those we still pay.
 *
 *   a customer's   a request for money that stands for an old invoice: its number, its day, what is still open. The bank's lines, the money that came
 *                  in and part payments know it like every other request; no invoice of ours comes of it, no order is behind it
 *   a supplier's   a supplier invoice marked "from before": what is still to pay, without VAT, goods or a file. It stands in "We must pay", another person
 *                  says yes to it like to every other one, and the bank's line pays it. The books do not see it: they had it already
 *
 * Written many at once, each by itself: one that is not right holds up nobody. A name nobody typed in yet becomes a customer or a supplier to be looked
 * at later (a prospect). Taken out again while nothing was paid on it.
 */

interface Row {
  readonly partyId?: string | undefined
  readonly name?: string | undefined
  readonly number: string
  readonly day: string
  readonly due?: string | undefined
  readonly currency?: string | undefined
  /** Absent: the person may not say what it is; then it is asked for. */
  readonly amount?: number | undefined
}

const SEE = { CUSTOMER: PAYMENTS_VIEW, SUPPLIER: PAYABLES_VIEW } as const
const WRITE = { CUSTOMER: PAYMENTS_RECORD, SUPPLIER: PAYABLES_MANAGE } as const
const ROLES: Readonly<Record<FromBeforeSide, readonly PartyRole[]>> = { CUSTOMER: ['CUSTOMER', 'BRAND'], SUPPLIER: ['SUPPLIER', 'SUBCONTRACTOR'] }
/** The names a page helps with while somebody types; past these the name itself still finds them. */
const KNOWN_MOST = 3000
const WORDS = { CUSTOMER: 'customer', SUPPLIER: 'supplier' } as const
const at = (day: string): Date => new Date(`${day}T00:00:00.000Z`)
const dayOf = (value: Date): string => value.toISOString().slice(0, 10)
const no = (code: string, message: string): DomainError => new DomainError('conflict', message, [{ path: `refusal/${code}`, message }])

interface Kept {
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  readonly day: string
  readonly due: string | null
  readonly currency: string
  readonly amount: number
  readonly open: number
  /** Nothing was paid on it, and nobody said yes to it. */
  readonly untouched: boolean
}

/** The list of one side: what is still open first, then who, then its day. The amounts by the side's own grain. */
async function listOf<S extends FromBeforeSide>(caller: CommandCaller, side: S, companyId: string, grain: S extends 'CUSTOMER' ? 'price' : 'cost') {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!can(actor, SEE[side], { companyId })) throw new NotFoundError('Company not found.')
  return caller.withClient(async (db) => {
    const rows = (await (side === 'CUSTOMER' ? owedOf(db, companyId) : toPayOf(db, companyId))).filter((row) => can(actor, SEE[side], { companyId, partyId: row.partyId }))
    const names = new Map((await db.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })).map((party) => [party.id, partyNameOf(party)]))
    const items = rows
      .map((row) => ({
        id: row.id,
        party: { id: row.partyId, name: names.get(row.partyId) ?? '' },
        number: row.number,
        day: row.day,
        due: row.due,
        currency: row.currency,
        state: row.open > 0 ? ('OPEN' as const) : ('DONE' as const),
        mayGoOut: row.untouched && can(actor, WRITE[side], { companyId, partyId: row.partyId }),
        amount: asMoney(grain, row.amount),
        openAmount: asMoney(grain, row.open),
      }))
      .sort((a, b) => (a.state === b.state ? 0 : a.state === 'OPEN' ? -1 : 1) || a.party.name.localeCompare(b.party.name) || a.day.localeCompare(b.day) || a.number.localeCompare(b.number))
    const write = can(actor, WRITE[side], { companyId })
    const known = write
      ? (await db.party.findMany({ where: { OR: [{ companyId: null }, { companyId }], roles: { hasSome: [...ROLES[side]] }, status: { not: 'ARCHIVED' } }, select: { id: true, legalName: true, tradeName: true, currency: true }, orderBy: [{ legalName: 'asc' }, { id: 'asc' }], take: KNOWN_MOST }))
          .filter((party) => can(actor, WRITE[side], { companyId, partyId: party.id }))
          .map((party) => ({ id: party.id, name: party.legalName, called: party.tradeName, currency: party.currency }))
      : []
    const { currency } = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { currency: true } })
    return { items, currency, known, may: { write, newOnes: write && can(actor, PARTIES_MANAGE, { companyId }) } }
  })
}
/** GET /payments/from-before?companyId */
export const listOwedBefore = (caller: CommandCaller, query: { readonly companyId: string }) => listOf(caller, 'CUSTOMER', query.companyId, 'price')
/** GET /payables/from-before?companyId */
export const listToPayBefore = (caller: CommandCaller, query: { readonly companyId: string }) => listOf(caller, 'SUPPLIER', query.companyId, 'cost')

type Db = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]
const owedOf = async (db: Db, companyId: string): Promise<Kept[]> =>
  (await oldInvoicesOf(db, { companyIds: [companyId] })).map((row) => {
    const paid = row.placed.reduce((sum, entry) => sum + entry.amount, 0)
    return { ...row, open: Math.max(0, row.amount - paid), untouched: paid === 0 }
  })
const toPayOf = async (db: Db, companyId: string): Promise<Kept[]> =>
  (await db.supplierInvoice.findMany({ where: { companyId, fromBefore: true, status: { not: 'VOIDED' } }, select: { id: true, companyId: true, partyId: true, number: true, issueDate: true, dueDate: true, currency: true, grossTotal: true, status: true } })).map((row) => ({
    id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, day: dayOf(row.issueDate), due: row.dueDate ? dayOf(row.dueDate) : null, currency: row.currency, amount: row.grossTotal,
    open: row.status === 'PAID' ? 0 : row.grossTotal, untouched: row.status === 'RECEIVED' || row.status === 'DISPUTED',
  }))

/** Who a row is about: named by the page, or by their name; a new one is made to be looked at later. */
async function partyOf(tools: CommandTools, side: FromBeforeSide, companyId: string, row: Row): Promise<{ id: string; currency: string; made: boolean }> {
  const { tx, context } = tools
  const actor = actorOf(context)
  const roles = ROLES[side]
  const columns = { id: true, companyId: true, legalName: true, tradeName: true, roles: true, status: true, currency: true } as const
  const fits = (party: { readonly roles: readonly string[] }): boolean => party.roles.some((role) => (roles as readonly string[]).includes(role))
  if (row.partyId !== undefined) {
    const party = await tx.party.findUnique({ where: { id: row.partyId }, select: columns })
    if (!party || (party.companyId !== null && party.companyId !== companyId) || !can(actor, WRITE[side], { companyId, partyId: party.id })) throw no('NOT_FOUND', said('Not somebody you can see.', 'Questo nome non c’è, o non lo puoi vedere.'))
    if (!fits(party)) throw no('OTHER_ROLE', said(`${party.tradeName ?? party.legalName} is not a ${WORDS[side]}.`, side === 'CUSTOMER' ? `${party.tradeName ?? party.legalName} non è un cliente: prima apri la sua scheda e aggiungi il ruolo.` : `${party.tradeName ?? party.legalName} non è un fornitore: prima apri la sua scheda e aggiungi il ruolo.`))
    return { id: party.id, currency: party.currency, made: false }
  }
  const name = row.name!.replace(/\s+/g, ' ').trim()
  const same = await tx.party.findMany({ where: { OR: [{ companyId: null }, { companyId }], AND: [{ OR: [{ legalName: { equals: name, mode: 'insensitive' } }, { tradeName: { equals: name, mode: 'insensitive' } }] }] }, orderBy: { id: 'asc' }, select: columns })
  const known = same.find(fits) ?? same[0]
  if (known) {
    if (!can(actor, WRITE[side], { companyId, partyId: known.id })) throw no('NOT_FOUND', said('Not somebody you can see.', 'Questo nome non c’è, o non lo puoi vedere.'))
    if (!fits(known)) throw no('OTHER_ROLE', said(`${known.tradeName ?? known.legalName} is not a ${WORDS[side]}.`, side === 'CUSTOMER' ? `${known.tradeName ?? known.legalName} non è un cliente: prima apri la sua scheda e aggiungi il ruolo.` : `${known.tradeName ?? known.legalName} non è un fornitore: prima apri la sua scheda e aggiungi il ruolo.`))
    return { id: known.id, currency: known.currency, made: false }
  }
  if (!can(actor, PARTIES_MANAGE, { companyId })) throw no('NEW_NOT_YOU', said('Adding somebody new needs the right to keep customers and suppliers.', 'Per aggiungere un nome nuovo ti serve il permesso su clienti e fornitori.'))
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true, locale: true, currency: true } })
  const base = suggestPartyCode(name).slice(0, 18) || 'NEW'
  let code = base
  for (let turn = 2; await tx.party.findFirst({ where: { code }, select: { id: true } }); turn++) code = `${base}-${turn}`
  const party = newParty({ code, legalName: name, roles: [side], country: company.country, language: company.locale, currency: row.currency ?? company.currency })
  if (!party.ok) throw no('NAME', party.issues[0]!.message)
  return { id: await insertParty(tools, { companyId, status: 'PROSPECT', fields: party.party, identity: null, addresses: [], contacts: [] }, PARTIES_MANAGE), currency: party.party.currency, made: true }
}

/** Nobody wrote when it is due: by the terms agreed with this customer, else 30 days after its date, the law's own term between firms. Never late on its first day. */
async function dueByTerms(tx: CommandTools['tx'], companyId: string, partyId: string, day: string, amount: number): Promise<string> {
  const terms = (await termsJsonOf(tx, companyId, await orderTermsSource(tx, { salesOrderId: null, partyId }), amount, day)) as { readonly installments?: readonly { readonly dueDate?: string }[] } | null
  const days = (terms?.installments ?? []).flatMap((item) => (item.dueDate ? [item.dueDate] : [])).sort()
  return days.at(-1) ?? addDays(day, 30)
}

async function writeOne(tools: CommandTools, side: FromBeforeSide, companyId: string, row: Row & { readonly amount: number }): Promise<{ state: 'IN' | 'HERE'; id: string; madeParty: boolean }> {
  const { tx } = tools
  const by = 'actorId' in tools.context ? tools.context.actorId : null
  const number = row.number.trim()
  // Two sheets at the same moment: the second one finds what the first one wrote.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.payments.from-before', ${companyId}::text), 0))`
  const party = await partyOf(tools, side, companyId, row)
  // Nothing was said: the company's money. Never silently the one this customer is kept in.
  const currency = row.currency ?? (await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { currency: true } })).currency
  const here = (id: string) => {
    tools.audit({ action: 'payments.fromBeforeHere', recordType: 'Company', recordId: companyId, companyId, after: { side, number, changed: false } })
    return { state: 'HERE' as const, id, madeParty: party.made }
  }
  const id = newId()
  if (side === 'CUSTOMER') {
    const known = await tx.depositRequest.findFirst({ where: { companyId, partyId: party.id, oldNumber: number, oldDate: at(row.day), status: { in: ['OPEN', 'PAID'] } }, select: { id: true } })
    if (known) return here(known.id)
    const due = row.due ?? (await dueByTerms(tx, companyId, party.id, row.day, row.amount))
    await tx.depositRequest.create({
      data: { id, companyId, partyId: party.id, kind: 'ACCONTO', currency, amount: row.amount, dueDate: at(due), fiscalDocument: 'NONE', fiscalRule: FROM_BEFORE_RULE, oldNumber: number, oldDate: at(row.day), createdAt: tools.now, updatedAt: tools.now, createdById: by },
      select: { id: true },
    })
    tools.audit({ action: 'payments.fromBefore', recordType: 'DepositRequest', recordId: id, companyId, after: { number, day: row.day, due, dueTyped: row.due !== undefined, currency, open: markMoney('price', row.amount) } })
    tools.emit({ type: 'old_invoice.written', subject: id, companyId, payload: { depositRequestId: id, partyId: party.id, state: 'OPEN' } })
    return { state: 'IN', id, madeParty: party.made }
  }
  const known = await tx.supplierInvoice.findFirst({ where: { companyId, partyId: party.id, number, issueDate: at(row.day), status: { not: 'VOIDED' } }, select: { id: true } })
  if (known) return here(known.id)
  await tx.supplierInvoice.create({
    data: {
      id, companyId, partyId: party.id, source: 'MANUAL', fromBefore: true, kind: 'INVOICE', number, issueDate: at(row.day), receivedOn: at(await companyDay(tx, companyId, tools.now)), currency,
      netTotal: row.amount, vatTotal: 0, grossTotal: row.amount, vatSummary: [], dueDate: row.due ? at(row.due) : null, createdById: by,
    },
    select: { id: true },
  })
  await tx.supplierInvoiceLine.create({ data: { id: newId(), partyId: party.id, invoiceId: id, seq: 1, kind: 'SERVICE', description: number, netAmount: row.amount, vatRatePct: '0', createdById: by }, select: { id: true } })
  tools.audit({ action: 'payments.fromBefore', recordType: 'SupplierInvoice', recordId: id, companyId, after: { number, day: row.day, due: row.due ?? null, currency, open: markMoney('cost', row.amount) } })
  const outcome = await rematchInCommand(tools, id)
  tools.emit({ type: 'supplier_invoice.received', subject: id, companyId, payload: { supplierInvoiceId: id, partyId: party.id, source: 'MANUAL', kind: 'INVOICE', status: 'RECEIVED', matchStatus: outcome.matchStatus, lines: 1, mapped: 0 } })
  return { state: 'IN', id, madeParty: party.made }
}

/** POST /payments/from-before, POST /payables/from-before: many rows, each in a command of its own. */
export async function writeFromBefore(caller: CommandCaller, side: FromBeforeSide, input: { readonly companyId: string; readonly rows: readonly Row[] }, idempotencyKey: string) {
  if (!can(actorOf(officeContextOf(caller)), WRITE[side], { companyId: input.companyId })) throw new ForbiddenError()
  const today = await caller.withClient((db) => companyDay(db, input.companyId, serverClock.now()))
  const rows: { state: 'IN' | 'HERE' | 'NO'; id: string | null; why: string | null; madeParty: boolean }[] = []
  for (const [index, row] of input.rows.entries()) {
    const refused = (why: string) => rows.push({ state: 'NO', id: null, why, madeParty: false })
    const wrong = fromBeforeProblems({ who: row.partyId ?? row.name ?? null, number: row.number, day: row.day, due: row.due, amount: row.amount ?? null }, today)[0]
    if (wrong) {
      refused(wrong)
      continue
    }
    try {
      const { result } = await command(caller, { name: 'payments.fromBefore', idempotencyKey: `${idempotencyKey}:${index}`, input: { side, companyId: input.companyId, row } }, (tools) => writeOne(tools, side, input.companyId, { ...row, amount: row.amount! }))
      rows.push({ ...result, why: null })
    } catch (error) {
      if (!isDomainError(error)) throw error
      refused(error.issues?.map((issue) => /^refusal\/(.+)$/.exec(issue.path)?.[1]).find(Boolean) ?? 'OTHER')
    }
  }
  return { rows }
}

interface TakeOut {
  readonly ids: readonly string[]
  readonly reason: string
}
/** POST /payments/from-before/out: taken out again, while nothing was paid on it. */
export async function takeOutOwed(caller: CommandCaller, input: TakeOut, idempotencyKey: string): Promise<{ out: number; stay: string[] }> {
  const context = officeContextOf(caller)
  const stay: string[] = []
  for (const id of input.ids) {
    const seen = await caller.withClient((db) => db.depositRequest.findUnique({ where: { id }, select: { companyId: true, partyId: true, oldNumber: true } }))
    assertMay(context, PAYMENTS_VIEW, PAYMENTS_RECORD, seen?.oldNumber ? seen : null, 'Old invoice')
    const { result } = await command(caller, { name: 'payments.fromBeforeOut', idempotencyKey: `${idempotencyKey}:${id}`, input: { id, reason: input.reason } }, async (tools) => {
      const { tx } = tools
      await lockMoney(tx, tools.context, 'deposit', id)
      const now = await tx.depositRequest.findUniqueOrThrow({ where: { id }, select: { status: true } })
      const paid = (await paidOnDeposits(tx, [id])).get(id) ?? 0
      const may = now.status === 'OPEN' && paid === 0
      if (may) await tx.depositRequest.update({ where: { id }, data: { status: 'CANCELLED', statusNote: input.reason, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'payments.fromBeforeOut', recordType: 'DepositRequest', recordId: id, companyId: seen!.companyId, reason: input.reason, before: { status: now.status }, after: { status: may ? 'CANCELLED' : now.status } })
      if (may) tools.emit({ type: 'old_invoice.written', subject: id, companyId: seen!.companyId, payload: { depositRequestId: id, partyId: seen!.partyId, state: 'TAKEN_OUT' } })
      return { out: may || now.status === 'CANCELLED' }
    })
    if (!result.out) stay.push(seen!.oldNumber!)
  }
  return { out: input.ids.length - stay.length, stay }
}
/** POST /payables/from-before/out: voided, while nobody said yes to it. */
export async function takeOutToPay(caller: CommandCaller, input: TakeOut, idempotencyKey: string): Promise<{ out: number; stay: string[] }> {
  const actor = actorOf(officeContextOf(caller))
  const stay: string[] = []
  for (const id of input.ids) {
    const bill = await caller.withClient((db) => db.supplierInvoice.findUnique({ where: { id }, select: { companyId: true, partyId: true, number: true, version: true, status: true, fromBefore: true } }))
    if (!bill?.fromBefore || !can(actor, PAYABLES_VIEW, { companyId: bill.companyId, partyId: bill.partyId })) throw new NotFoundError('Old invoice not found.', 'Questa vecchia fattura non c’è più.')
    if (!can(actor, PAYABLES_MANAGE, { companyId: bill.companyId, partyId: bill.partyId })) throw new ForbiddenError()
    if (bill.status === 'VOIDED') continue
    try {
      await voidInvoice(caller, id, { version: bill.version, reason: input.reason }, `${idempotencyKey}:${id}`)
    } catch (error) {
      if (!isDomainError(error)) throw error
      stay.push(bill.number)
    }
  }
  return { out: input.ids.length - stay.length, stay }
}
