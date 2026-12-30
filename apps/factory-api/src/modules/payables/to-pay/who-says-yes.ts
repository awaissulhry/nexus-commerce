import { inWords } from '@nexus/factory-domain/core/errors'
import { PAYABLES_APPROVE } from '@nexus/factory-domain/payables/permissions'
import { approvalProblems, saysItself, type InvoiceKind, type InvoiceSource, type InvoiceStatus, type Refusal, isOwnWork } from '@nexus/factory-domain/payables/rules'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import { whoMay, type NamedPerson } from '../../../platform/auth/roles/who'
import { firstYesOf } from '../approve'
import { receiverRefusals } from '../matching'
import { sdiRuleRefusals } from '../settings'
import { preparationOf, readLines, readMatches, type InvoiceRow, type Reader } from '../store'
import { isContradicted } from '../from-file/beside'
import { isAloneFor } from '../../../platform/approvals/alone'

/**
 * Whose yes a supplier's invoice waits for. Everything is right with it, and one more person says so: never who typed it in, said which order
 * it is for, took a difference of it, received its goods (with that switch on), or said the first of two yeses. The same walls as the yes
 * itself (approval.ts); here they are asked for a person who is named, or who looks at Today. It gives no right.
 */

/** What the yes itself looks at. */
export async function approvalFactsOf(db: Reader, invoice: InvoiceRow) {
  const lines = await readLines(db, invoice.id)
  const matches = await readMatches(db, invoice.id)
  const { mappedByIds, acceptedByIds } = await preparationOf(db, invoice.id)
  return {
    number: invoice.number,
    status: invoice.status as InvoiceStatus,
    source: invoice.source as InvoiceSource,
    kind: invoice.kind as InvoiceKind,
    matchStatus: invoice.matchStatus as MatchStatus,
    createdById: invoice.createdById,
    mappedByIds,
    acceptedByIds,
    xmlFileId: invoice.xmlFileId,
    fromBefore: invoice.fromBefore,
    unaccepted: matches.filter((row) => !row.withinTolerance && row.acceptedAt === null).length,
    linesNet: !saysItself(invoice) ? lines.reduce((total, line) => total + line.netAmount, 0) : null,
    netTotal: invoice.netTotal,
    lines: lines.length,
    taxOfficeOther: await isContradicted(db, invoice),
  }
}

export interface AwaitedYes {
  /** The first of two yeses stands: by whom. */
  readonly firstById: string | null
  /** Whether this person may say it now. */
  readonly may: (personId: string) => Promise<boolean>
}

/** The yes an invoice waits for, or null: it waits for something else first, or for nothing. */
export async function awaitedYesOf(db: Reader, invoice: InvoiceRow): Promise<AwaitedYes | null> {
  if (invoice.status !== 'RECEIVED') return null
  const facts = await approvalFactsOf(db, invoice)
  if (approvalProblems(facts, '').length > 0) return null
  const { first, standing } = await firstYesOf(db, invoice)
  const firstById = first && standing ? first.byId : null
  return {
    firstById,
    may: async (personId) => {
      const stops = [...approvalProblems(facts, personId), ...(await sdiRuleRefusals(db, invoice, personId)), ...(await receiverRefusals(db, invoice, personId, 'APPROVE'))]
      const own = personId === firstById || stops.some(isOwnWork)
      // Alone in the company (approvals/alone): their own part of it stops them no more.
      return stops.every(isOwnWork) && (!own || (await isAloneFor(db, { companyId: invoice.companyId, personId, permission: PAYABLES_APPROVE })))
    },
  }
}

/** The rights and walls of a yes, by name: everybody who may say it, whoever added the supplier. */
async function mayByName(db: Reader, invoice: InvoiceRow, awaited: AwaitedYes, now: Date): Promise<NamedPerson[]> {
  const holders = (await whoMay(db, [PAYABLES_APPROVE], invoice.companyId, now)).get(PAYABLES_APPROVE) ?? []
  const people: NamedPerson[] = []
  for (const person of holders) if (await awaited.may(person.id)) people.push(person)
  return people
}

const SUPPLYING: readonly string[] = ['SUPPLIER', 'SUBCONTRACTOR']
const rolesOf = (value: unknown): string[] => {
  const roles = (value as { roles?: unknown } | null)?.roles
  return Array.isArray(roles) ? roles.filter((role): role is string => typeof role === 'string') : []
}

interface Numbers {
  readonly vatNumber?: string | null
  readonly fiscalCode?: string | null
}
const numbered = (line: Numbers | null | undefined): boolean => !!line && (!!line.vatNumber || !!line.fiscalCode)
const lineOf = (value: unknown): (Numbers & { readonly id?: string }) | null => (value as { taxIdentity?: Numbers & { id?: string } } | null)?.taxIdentity ?? null

const WHO_ADDED = ['parties.update', 'payables.addNewSupplier', 'payables.takeNumbersBack', 'parties.addTaxIdentity', 'parties.updateTaxIdentity']

/**
 * Who added the supplier of an invoice that is its first: nothing of it was ever paid. The one who made somebody we knew already a supplier too,
 * or the one who wrote the first tax number on a supplier that had none, by saying that the sender of an e-invoice is them or by hand on their page
 * (from then on the bills of that sender hang on them); whoever was the last of these, else the one who wrote it down. After a first number only what
 * came in since then counts as paid: older bills were typed by hand, and say nothing of the sender. Null: a supplier we paid before, or nobody of the
 * office added it.
 */
export async function addedFirstSupplier(db: Reader, invoice: Pick<InvoiceRow, 'partyId'>): Promise<string | null> {
  const partyId = invoice.partyId
  const [changes, lines] = [
    await db.auditLog.findMany({ where: { recordType: 'Party', recordId: partyId, action: { in: WHO_ADDED } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, actorId: true, at: true, before: true, after: true } }),
    await db.partyTaxIdentity.findMany({ where: { partyId }, select: { id: true, createdAt: true, vatNumber: true, fiscalCode: true } }),
  ]
  /** A number stood there already when this row was written: on another line, or on this one beside what changed. */
  const stoodBefore = (row: (typeof changes)[number]): boolean => {
    const own = lineOf(row.after)?.id
    const before = lineOf(row.before)
    if (numbered(before)) return true
    if (lines.some((line) => line.id !== own && line.createdAt < row.at && numbered(line))) return true
    const line = lines.find((one) => one.id === own)
    return row.action === 'parties.updateTaxIdentity' && !!line && (['vatNumber', 'fiscalCode'] as const).some((field) => before?.[field] === undefined && !!line[field])
  }
  let added: { readonly actorId: string; readonly since: Date | null } | null = null
  // A yes that was taken back with its number says nothing any more.
  let gone = false
  for (const row of changes) {
    if (row.action === 'payables.takeNumbersBack') gone ||= row.before !== null
    else if (row.action === 'parties.update') {
      if (rolesOf(row.after).some((role) => SUPPLYING.includes(role)) && rolesOf(row.before).length > 0 && !rolesOf(row.before).some((role) => SUPPLYING.includes(role))) added = { actorId: row.actorId, since: null }
    } else if (row.action === 'payables.addNewSupplier') {
      if (!gone && lineOf(row.after)) added = { actorId: row.actorId, since: row.at }
      gone = false
    } else if (numbered(lineOf(row.after)) && !stoodBefore(row)) added = { actorId: row.actorId, since: row.at }
    if (added) break
  }
  if ((await db.supplierInvoice.count({ where: { partyId, kind: 'INVOICE', status: 'PAID', ...(added?.since ? { createdAt: { gt: added.since } } : {}) } })) > 0) return null
  return added?.actorId ?? (await db.party.findUnique({ where: { id: partyId }, select: { createdById: true } }))?.createdById ?? null
}

/** The people who may say the yes it waits for, by name (null: it waits for none). Who added a new supplier is asked only when nobody else may. */
export async function whoSaysYes(db: Reader, invoice: InvoiceRow, now: Date): Promise<NamedPerson[] | null> {
  const awaited = await awaitedYesOf(db, invoice)
  if (!awaited) return null
  const people = await mayByName(db, invoice, awaited, now)
  const added = await addedFirstSupplier(db, invoice)
  const others = people.filter((person) => person.id !== added)
  return others.length > 0 ? others : people
}

/**
 * The first invoice of a supplier this person added: somebody else who may says yes to it (OWN_SUPPLIER, by name). Nobody else may: they say it
 * themself, with the word that they know the supplier (KNOW_SUPPLIER until it is given). After its first paid invoice nothing is asked.
 */
export async function newSupplierRefusals(db: Reader, invoice: InvoiceRow, personId: string, now: Date, knows = false): Promise<Refusal[]> {
  if (invoice.kind !== 'INVOICE' || invoice.status !== 'RECEIVED' || (await addedFirstSupplier(db, invoice)) !== personId) return []
  const awaited = await awaitedYesOf(db, invoice)
  if (!awaited) return []
  const others = (await mayByName(db, invoice, awaited, now)).filter((person) => person.id !== personId)
  if (others.length > 0) return [{ code: 'OWN_SUPPLIER', ...inWords(`You added this supplier, and this is its first invoice: ${others.map((person) => person.name).join(' or ')} says yes to it.`, `Hai aggiunto tu questo fornitore, e questa è la sua prima fattura: dice di sì ${others.map((person) => person.name).join(' o ')}.`) }]
  return knows ? [] : [{ code: 'KNOW_SUPPLIER', ...inWords('You added this supplier, this is its first invoice, and nobody else may say yes: say that you know them.', 'Hai aggiunto tu questo fornitore, questa è la sua prima fattura e nessun altro può dire di sì: scrivi che lo conosci.') }]
}
