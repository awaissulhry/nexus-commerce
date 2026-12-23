import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import type { Reader } from './store'

/** The company's way to the tax office: null outside Italy (no file is made), else none, linked for practice, or linked. */
export async function taxOfficeOf(db: Reader, companyId: string): Promise<'none' | 'practice' | 'linked' | null> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { country: true, address: true } })
  if (!company || !inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })) return null
  const accounts = await db.integrationAccount.findMany({ where: { provider: 'SDI', companyId, status: { not: 'DISABLED' } }, select: { mode: true, status: true } })
  const only = accounts.length === 1 && accounts[0]!.status === 'ACTIVE' ? accounts[0]! : null
  return only === null ? 'none' : only.mode === 'LIVE' ? 'linked' : 'practice'
}

/** The history row of "It went another way" (work/tax-office.ts). */
export const SENT_ELSEWHERE = 'invoices.sentElsewhere'

/** Of these invoices, those a person said went another way (the newest word counts). */
export async function sentElsewhere(db: Reader, invoiceIds: readonly string[]): Promise<Set<string>> {
  const rows = invoiceIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'Invoice', recordId: { in: [...invoiceIds] }, action: SENT_ELSEWHERE }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  const last = new Map(rows.map((row) => [row.recordId, (row.after as { sent?: unknown } | null)?.sent === true]))
  return new Set([...last].flatMap(([id, sent]) => (id && sent ? [id] : [])))
}

/**
 * The deposit invoices an invoice takes off that the tax office does not have, by their number: never sent, a send that failed, or refused
 * there (`refused`: a person repairs it first). They go before the invoice, for it takes off what the tax office must know. One a person said
 * went another way is there.
 */
export async function depositsUnsentOf(db: Reader, invoiceId: string): Promise<{ readonly id: string; readonly number: string; readonly refused: boolean }[]> {
  const lines = await db.invoiceLine.findMany({ where: { invoiceId, depositInvoiceId: { not: null } }, select: { depositInvoiceId: true } })
  const ids = [...new Set(lines.map((line) => line.depositInvoiceId!))]
  const rows = ids.length === 0 ? [] : await db.invoice.findMany({ where: { id: { in: ids }, docType: 'TD02', status: { in: ['ISSUED', 'ERROR', 'REJECTED'] } }, select: { id: true, number: true, status: true }, orderBy: { number: 'asc' } })
  const elsewhere = await sentElsewhere(db, rows.map((row) => row.id))
  return rows.flatMap((row) => (row.number && !elsewhere.has(row.id) ? [{ id: row.id, number: row.number, refused: row.status === 'REJECTED' }] : []))
}
