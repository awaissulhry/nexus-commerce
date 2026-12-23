import { PAYABLES_APPROVE } from '@nexus/factory-domain/payables/permissions'
import { approvalProblems, isTyped, type InvoiceKind, type InvoiceSource, type InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import { whoMay, type NamedPerson } from '../../../platform/auth/roles/who'
import { firstYesOf } from '../approve'
import { receiverRefusals } from '../matching'
import { sdiRuleRefusals } from '../settings'
import { preparationOf, readLines, readMatches, type InvoiceRow, type Reader } from '../store'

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
    unaccepted: matches.filter((row) => !row.withinTolerance && row.acceptedAt === null).length,
    linesNet: isTyped(invoice.source as InvoiceSource) ? lines.reduce((total, line) => total + line.netAmount, 0) : null,
    netTotal: invoice.netTotal,
    lines: lines.length,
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
    may: async (personId) =>
      personId !== firstById && approvalProblems(facts, personId).length === 0 && (await sdiRuleRefusals(db, invoice, personId)).length === 0 && (await receiverRefusals(db, invoice, personId, 'APPROVE')).length === 0,
  }
}

/** The people who may say the yes it waits for, by name (null: it waits for none). */
export async function whoSaysYes(db: Reader, invoice: InvoiceRow, now: Date): Promise<NamedPerson[] | null> {
  const awaited = await awaitedYesOf(db, invoice)
  if (!awaited) return null
  const holders = (await whoMay(db, [PAYABLES_APPROVE], invoice.companyId, now)).get(PAYABLES_APPROVE) ?? []
  const people: NamedPerson[] = []
  for (const person of holders) if (await awaited.may(person.id)) people.push(person)
  return people
}
