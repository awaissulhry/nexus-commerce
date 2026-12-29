import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import type { CommandTools } from '../../core/command'
import type { Reader } from './store'

/**
 * The company's way to the tax office: null outside Italy (no file is made), else its accountant, none, linked for practice, or linked. `paused` and
 * `several` are a link that is there and does not work now (an admin paused it; there are two, and nobody can say which): never the same as `none`.
 */
export type TaxOfficeWay = 'accountant' | 'none' | 'paused' | 'several' | 'practice' | 'linked' | null
export async function taxOfficeOf(db: Reader, companyId: string): Promise<TaxOfficeWay> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { country: true, address: true } })
  if (!company || !inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })) return null
  if ((await db.companyEInvoiceSettings.findUnique({ where: { id: companyId }, select: { accountantSends: true } }))?.accountantSends) return 'accountant'
  const accounts = await db.integrationAccount.findMany({ where: { provider: 'SDI', companyId, status: { not: 'DISABLED' } }, select: { mode: true, status: true } })
  if (accounts.length === 0) return 'none'
  if (accounts.length > 1) return 'several'
  return accounts[0]!.status !== 'ACTIVE' ? 'paused' : accounts[0]!.mode === 'LIVE' ? 'linked' : 'practice'
}
/** Files go there now. */
export const goesThere = (way: TaxOfficeWay): boolean => way === 'linked' || way === 'practice'
/** Why an invoice may not go out in silence: its company has a link that does not work now. Null: it works, or there is none. */
export const linkStops = (way: TaxOfficeWay): 'LINK_PAUSED' | 'LINK_SEVERAL' | null => (way === 'paused' ? 'LINK_PAUSED' : way === 'several' ? 'LINK_SEVERAL' : null)

/** One row in the history of the invoice: a person sent it to the customer only, though its company has a link (one that works, or not now). */
export const writeCustomerOnly = (tools: Pick<CommandTools, 'audit'>, invoice: { readonly id: string; readonly companyId: string }, link: TaxOfficeWay): void =>
  tools.audit({ action: 'invoices.customerOnly', recordType: 'Invoice', recordId: invoice.id, companyId: invoice.companyId, after: { taxOffice: false, link } })

/** The history row of "It went another way" (work/tax-office.ts). */
export const SENT_ELSEWHERE = 'invoices.sentElsewhere'

/**
 * Of these invoices, those that went another way: a person said so (the newest word counts), or the company's accountant had it when they were
 * issued. Both count only while it waits (ISSUED): once we sent it ourselves, a send that failed or that the tax office refused is ours to repair.
 */
export async function sentElsewhere(db: Reader, invoiceIds: readonly string[]): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set()
  const last = await saidOf(db, invoiceIds)
  const invoices = await db.invoice.findMany({ where: { id: { in: [...invoiceIds] }, status: 'ISSUED' }, select: { id: true, companyId: true, issuedAt: true } })
  const settings = new Map((await db.companyEInvoiceSettings.findMany({ where: { id: { in: [...new Set(invoices.map((row) => row.companyId))] } }, select: { id: true, accountantSends: true, accountantSince: true, accountantUntil: true } })).map((row) => [row.id, row]))
  return new Set(invoices.flatMap((row) => (last.get(row.id) ?? inAccountantTime(settings.get(row.companyId), row.issuedAt) ? [row.id] : [])))
}

/** What persons said of these invoices, the newest word: it went another way (true), or it did not after all (false). */
async function saidOf(db: Reader, invoiceIds: readonly string[]): Promise<Map<string, boolean>> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Invoice', recordId: { in: [...invoiceIds] }, action: SENT_ELSEWHERE }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  return new Map(rows.map((row) => [row.recordId, (row.after as { sent?: unknown } | null)?.sent === true]))
}

export interface AccountantTime {
  readonly accountantSends: boolean
  readonly accountantSince: Date | null
  readonly accountantUntil: Date | null
}
const inAccountantTime = (own: AccountantTime | undefined, issuedAt: Date | null): boolean =>
  own !== undefined && issuedAt !== null && own.accountantSince !== null && issuedAt >= own.accountantSince && (own.accountantSends || (own.accountantUntil !== null && issuedAt <= own.accountantUntil))

export interface Unsent {
  readonly id: string
  readonly number: string | null
  readonly buyerPartyId: string
}

/**
 * The company's invoices that have their number and are not at the tax office: `waiting`, nobody sent them and nobody said that they went another
 * way; `onTheWay`, a send of ours has them at this moment, and the app finishes it whoever gives in the next ones.
 */
export async function unsentOf(db: Reader, companyId: string): Promise<{ readonly waiting: Unsent[]; readonly onTheWay: Unsent[] }> {
  const rows = await db.invoice.findMany({ where: { companyId, status: 'ISSUED' }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }], select: { id: true, number: true, buyerPartyId: true } })
  const ids = rows.map((row) => row.id)
  const elsewhere = await sentElsewhere(db, ids)
  const sending = new Set((ids.length === 0 ? [] : await db.sdiSubmission.findMany({ where: { invoiceId: { in: ids }, status: 'SENDING' }, select: { invoiceId: true } })).map((send) => send.invoiceId))
  return { waiting: rows.filter((row) => !elsewhere.has(row.id) && !sending.has(row.id)), onTheWay: rows.filter((row) => sending.has(row.id)) }
}

/** What went with the accountant in the time that is over, with no word of a person: written down one by one before a new time begins. */
export async function wentWithAccountant(db: Reader, companyId: string): Promise<Unsent[]> {
  const own = await db.companyEInvoiceSettings.findUnique({ where: { id: companyId }, select: { accountantSends: true, accountantSince: true, accountantUntil: true } })
  if (!own || own.accountantSends || !own.accountantSince || !own.accountantUntil) return []
  const rows = await db.invoice.findMany({ where: { companyId, status: 'ISSUED', issuedAt: { gte: own.accountantSince, lte: own.accountantUntil } }, orderBy: { id: 'asc' }, select: { id: true, number: true, buyerPartyId: true } })
  const said = rows.length === 0 ? new Map<string, boolean>() : await saidOf(db, rows.map((row) => row.id))
  return rows.filter((row) => !said.has(row.id))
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
