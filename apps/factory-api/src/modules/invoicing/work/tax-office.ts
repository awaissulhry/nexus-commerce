import type { Prisma } from '@nexus/factory-db'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { InvoiceDocType } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { transmitBy, type NotAtTaxOffice } from '@nexus/factory-domain/invoicing/sdi/transmit'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { daysBetween } from '@nexus/factory-domain/receivables/ledger'
import { command, type CommandCaller } from '../../../core/command'
import { readDdts } from '../from-shipment/store'
import { outcomeOf } from '../presses/store'
import { officeInvoice, type Reader } from '../store'
import { taxOfficeOf } from '../tax-office'
import { readSettings } from '../test-mode/store'
import { MAX_WORK_ROWS } from './contract'

/**
 * Invoices of an Italian company that have their number and are not at the tax office: a press that was refused before the sending began, one
 * nobody asked it for, or a company without a connection, whose bookkeeper sends the file. Each with the day it must be there. A person says
 * "It went another way" (one row in the history, POST /invoicing/invoices/sent-elsewhere), and the row goes; the same press takes that back.
 */
export const SENT_ELSEWHERE = 'invoices.sentElsewhere'

/** Of these invoices, those a person said went another way (the newest word counts). */
export async function sentElsewhere(db: Reader, invoiceIds: readonly string[]): Promise<Set<string>> {
  const rows = invoiceIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'Invoice', recordId: { in: [...invoiceIds] }, action: SENT_ELSEWHERE }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  const last = new Map(rows.map((row) => [row.recordId, (row.after as { sent?: unknown } | null)?.sent === true]))
  return new Set([...last].flatMap(([id, sent]) => (id && sent ? [id] : [])))
}

export async function notSentOf(db: Reader, where: Prisma.InvoiceWhereInput, today: BusinessDate) {
  const found = await db.invoice.findMany({
    where: { AND: [where, { status: 'ISSUED' }] },
    orderBy: [{ issueDate: 'asc' }, { id: 'asc' }],
    select: { id: true, number: true, companyId: true, docType: true, grossTotal: true, currency: true, issueDate: true, buyer: { select: { id: true, legalName: true, tradeName: true } }, lines: { select: { ddtId: true } } },
  })
  const companies = [...new Set(found.map((row) => row.companyId))]
  const ways = new Map<string, Awaited<ReturnType<typeof taxOfficeOf>>>()
  const days = new Map<string, number>()
  for (const id of companies) {
    ways.set(id, await taxOfficeOf(db, id))
    days.set(id, (await readSettings(db, id)).sendWithinDays)
  }
  const italian = found.filter((row) => ways.get(row.companyId) !== null && row.issueDate !== null)
  const elsewhere = await sentElsewhere(db, italian.map((row) => row.id))
  const waiting = italian.filter((row) => !elsewhere.has(row.id))
  // The press that is still at work sends it itself; the newest finished one says why it did not go.
  const presses = waiting.length === 0 ? [] : await db.moneyPress.findMany({ where: { kind: 'INVOICE_SEND', recordId: { in: waiting.map((row) => row.id) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { recordId: true, status: true, outcome: true } })
  const newest = new Map(presses.map((press) => [press.recordId, press]))
  const rows = waiting.filter((row) => !['WAITING', 'ACTED'].includes(newest.get(row.id)?.status ?? ''))
  const ddtIds = [...new Set(rows.flatMap((row) => row.lines.flatMap((line) => (line.ddtId ? [line.ddtId] : []))))]
  const leftOn = new Map((ddtIds.length === 0 ? [] : await readDdts(db, { id: { in: ddtIds } })).map((ddt) => [ddt.id, ddt.date]))
  const views = rows.map((row) => {
    const issueDate = businessDate(row.issueDate!, 'UTC')
    const until = transmitBy({ docType: row.docType, issueDate, leftOn: [...new Set(row.lines.flatMap((line) => (line.ddtId && leftOn.has(line.ddtId) ? [leftOn.get(line.ddtId)!] : [])))] }, days.get(row.companyId)!)
    const press = newest.get(row.id)
    const refused = press ? (outcomeOf(press).taxOffice?.state === 'NOT_SENT' ? (outcomeOf(press).taxOffice!.problem ?? 'NO_ANSWER') : null) : null
    const why: NotAtTaxOffice = ways.get(row.companyId) === 'none' ? 'NO_LINK' : refused ? 'NOT_SENT' : 'NOT_ASKED'
    return {
      id: row.id,
      number: row.number,
      companyId: row.companyId,
      party: { id: row.buyer.id, name: row.buyer.tradeName?.trim() || row.buyer.legalName },
      docType: row.docType as InvoiceDocType,
      gross: asMoney('price', row.grossTotal),
      currency: row.currency,
      issueDate,
      why,
      problem: refused,
      until,
      daysLeft: daysBetween(today, until),
    }
  })
  return { count: views.length, rows: views.sort((a, b) => a.daysLeft - b.daysLeft || (a.number ?? '').localeCompare(b.number ?? '')).slice(0, MAX_WORK_ROWS) }
}

/** POST /invoicing/invoices/sent-elsewhere (invoices.manage): "It went another way" for one or several, and the way back. */
export async function saySentElsewhere(caller: CommandCaller, body: { readonly invoiceIds: readonly string[]; readonly sent: boolean }, idempotencyKey?: string): Promise<{ changed: string[] }> {
  const ids = [...new Set(body.invoiceIds)].sort()
  for (const id of ids) await officeInvoice(caller, id, INVOICES_MANAGE)
  const { result } = await command(caller, { name: 'invoices.saySentElsewhere', idempotencyKey, input: { ...body, invoiceIds: ids } }, async (tools) => {
    const { tx } = tools
    const said = await sentElsewhere(tx, ids)
    const changed: string[] = []
    for (const id of ids) {
      // Under the invoice's lock: a send to the tax office starts under it too.
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`
      const invoice = await tx.invoice.findUnique({ where: { id }, select: { id: true, number: true, companyId: true, buyerPartyId: true, status: true, docType: true } })
      if (!invoice) throw new NotFoundError('Invoice not found.')
      if (body.sent && (invoice.status !== 'ISSUED' || (await taxOfficeOf(tx, invoice.companyId)) === null)) throw new InvalidStateError(`${invoice.number ?? 'It'} does not wait for the tax office.`)
      if (said.has(id) === body.sent) continue
      tools.audit({ action: SENT_ELSEWHERE, recordType: 'Invoice', recordId: id, companyId: invoice.companyId, before: { sent: !body.sent }, after: { sent: body.sent } })
      tools.emit({ type: 'invoice.sent_elsewhere', subject: id, companyId: invoice.companyId, payload: { invoiceId: id, partyId: invoice.buyerPartyId, sent: body.sent } })
      changed.push(id)
    }
    if (changed.length === 0) tools.audit({ action: SENT_ELSEWHERE, recordType: 'Invoice', recordId: ids[0]!, after: { sent: body.sent, unchanged: true } })
    return { changed }
  })
  return result
}
