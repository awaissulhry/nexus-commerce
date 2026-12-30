import type { SaysOther } from '@nexus/factory-domain/payables/from-file/same'
import type { Reader } from '../store'

/**
 * A delivery of the tax office whose number and day are here from a file already, and which says something else: it waits for a person, with both sums.
 * They are kept behind the words of the inbox's item, and leave them only as sums (`readWords`): the words go to everybody who may read the inbox, the
 * sums to who may see what things cost.
 */
export interface Beside {
  readonly why: SaysOther
  readonly invoiceId: string
  readonly number: string
  readonly here: number
  readonly hereCurrency: string
  readonly now: number
  readonly nowCurrency: string
}

const MARK = '\n#beside '
export const keptWords = (problem: string, beside: Beside | undefined): string => (beside ? `${problem.slice(0, 1500)}${MARK}${JSON.stringify(beside)}` : problem.slice(0, 2000))
export function readWords(kept: string): { readonly problem: string; readonly beside: Beside | null } {
  const at = kept.indexOf(MARK)
  if (at < 0) return { problem: kept, beside: null }
  try {
    return { problem: kept.slice(0, at), beside: JSON.parse(kept.slice(at + MARK.length)) as Beside }
  } catch {
    return { problem: kept.slice(0, at), beside: null }
  }
}

/** What an invoice that is here says, for the comparison with a file (domain payables/from-file/same). */
export const HERE_SAYS = { id: true, source: true, status: true, number: true, xmlFileId: true, kind: true, currency: true, netTotal: true, vatTotal: true, grossTotal: true, withholdingAmount: true, vatSummary: true, paymentTerms: true } as const
const dayDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`)
/** The live invoice of this supplier with this number and day; one that was cancelled frees them. */
export const liveOf = (db: Reader, companyId: string, partyId: string, document: { readonly number: string; readonly issueDate: string }) =>
  db.supplierInvoice.findFirst({ where: { companyId, partyId, number: document.number, issueDate: dayDate(document.issueDate), status: { not: 'VOIDED' } }, select: HERE_SAYS })

/** The invoices of a file that the tax office contradicts, by their id: what waits in the inbox about them. */
export async function contradicted(db: Reader, companyIds: readonly string[]): Promise<ReadonlyMap<string, Beside>> {
  const waiting = companyIds.length === 0 ? [] : await db.sdiInboxItem.findMany({ where: { companyId: { in: [...companyIds] }, status: 'OPEN', problem: 'DUPLICATE_NUMBER', problemText: { contains: MARK } }, select: { problemText: true }, orderBy: { id: 'asc' } })
  return new Map(waiting.flatMap((row) => {
    const { beside } = readWords(row.problemText)
    return beside ? [[beside.invoiceId, beside] as const] : []
  }))
}

/** Whether the tax office contradicts this one: only an invoice that came from a file can be. */
export const isContradicted = async (db: Reader, invoice: { readonly id: string; readonly companyId: string; readonly source: string; readonly xmlFileId: string | null }): Promise<boolean> =>
  invoice.source !== 'SDI' && invoice.xmlFileId !== null && (await contradicted(db, [invoice.companyId])).has(invoice.id)
