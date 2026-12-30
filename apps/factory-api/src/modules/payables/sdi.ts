import type { FactoryDatabase } from '@nexus/factory-db'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, ConflictError, ForbiddenError, isDomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { FatturaPaReadError, readFatturaPa, sameTaxId, type ReceivedDocument, type ReceivedFatturaPa } from '@nexus/factory-domain/payables/fatturapa'
import { PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PAYABLES_LIMITS, receivedLineKind, suggestMapping, type OrderLineCandidate, type SubcontractCandidate } from '@nexus/factory-domain/payables/rules'
import { SDI_RECEIVED_OPERATIONS, type SdiReceivedFile, type SdiReceivedItem, type SdiReceivedList, type SdiReceivedListRequest } from '@nexus/factory-domain/payables/sdi-port'
import type { IntegrationMode } from '@nexus/factory-domain/ports/provider'
import { FakeSdi } from '../../adapters/sdi/fake'
import { UNCHOSEN_SDI_PROVIDER, type SdiAdapter } from '../../adapters/sdi/port'
import { callerFor, command, COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { serverClock, type Clock } from '../../core/time'
import { honourPeriodLocks, PeriodLockedError, SoftLockedError } from '../accounting/period-guard'
import { sdiAccountOf } from '../invoicing/sdi/store'
import { processSdi } from '../invoicing/sdi/runtime'
import { putGeneratedFile, recordGeneratedFile, type PreparedGeneratedFile } from '../../platform/files/files'
import { processFiles } from '../../platform/files/service'
import { gatewayAccount, GatewayCallFailed, GatewayRefusal, ProviderError, type Gateway } from '../../platform/gateway/gateway'
import { processGateway } from '../../platform/gateway/service'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import { activeTenants, asSystem as systemClient, systemContext } from '../../platform/outbox/system'
import { invoicesBilling, rematchInCommand } from './matching'
import { RefusedError } from './invoices'
import { actorOf } from '../../core/context'
import { asSystem, dayDate, lockInvoiceRow, officeOf, RECORD, type Reader } from './store'
import { assertEveryPartyInbox } from './inbox' // gh-c WS-PY-1
import { invoicesFindGoods } from './goods-first'
import { keptWords, liveOf, readWords, type Beside } from './from-file/beside'
import { saysOther } from '@nexus/factory-domain/payables/from-file/same'

/**
 * Supplier invoices from SDI (B-W2a-62; FIN-136; design finance.payables: the tile "New from SDI", the band's "Last SDI
 * pickup 10:40", live "finance.sdi.inbound → New rows"). The company's SDI account (the one it sends with; FAKE until
 * Owner question Q21, GATE-SPEND) holds what SDI delivered to it; a pickup asks it, outside any transaction (two read-only
 * gateway calls per invoice: sdi.list_received, sdi.get_received), reads each FatturaPA (factory-domain
 * payables/fatturapa) and records it in ONE command of the tenant's SYSTEM context (SDI's delivery is registered by
 * nobody of the office, so whoever approves it is never its registrant): the SupplierInvoice as SDI said it (source
 * SDI, its IdentificativoSdI, received on the day SDI delivered it), its lines with the order each most likely bills
 * (factory-domain payables/rules suggestMapping: the order or delivery note the supplier named, the article code), the
 * XML (and the supplier's PDF, when attached) as fiscal-archive files of the invoice, then the three-way match.
 *
 * An invoice is recorded once per IdentificativoSdI; a delivery that cannot be recorded waits at the intermediary, in
 * words in the pickup's answer and its audit row (the supplier not among the parties, addressed to another company, a
 * batch of several invoices in one file, the same number already typed in, a closed month): a person fixes the cause
 * and picks up again. Pickups run every 15 minutes in the scheduler (`payables.sdiPickup`, per company whose account's
 * intermediary is chosen: the FAKE locally) through the worker, and on a person's "Pick up now".
 */

const now = (): Date => serverClock.now()

// ---- the runtime -----------------------------------------------------------------------------------------------------

export interface PayablesSdi {
  /** The account's intermediary can be asked (FAKE: the fake is here; LIVE, SANDBOX: a provider is chosen, Q21). */
  picksUp(mode: IntegrationMode): boolean
  list(caller: CommandCaller, accountId: string, request: SdiReceivedListRequest): Promise<SdiReceivedList>
  get(caller: CommandCaller, accountId: string, item: SdiReceivedItem): Promise<SdiReceivedFile>
  readonly fake: FakeSdi | null
}

export function createPayablesSdi(options: { readonly gateway: Gateway; readonly fake: FakeSdi | null; readonly remote?: SdiAdapter }): PayablesSdi {
  const remote = options.remote ?? UNCHOSEN_SDI_PROVIDER
  const adapterFor = (account: { provider: string; mode: string }): SdiAdapter => {
    if (account.provider !== 'SDI') throw new ProviderError('This account is not an SDI account.', { retryable: false })
    if (account.mode !== 'FAKE') return remote
    if (!options.fake) throw new ProviderError('A FAKE SDI account needs the fake SDI, which this environment does not have.', { retryable: false })
    return options.fake
  }
  return Object.freeze({
    fake: options.fake,
    picksUp: (mode: IntegrationMode) => (mode === 'FAKE' ? options.fake !== null : remote !== UNCHOSEN_SDI_PROVIDER),
    list: (caller: CommandCaller, accountId: string, request: SdiReceivedListRequest) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...SDI_RECEIVED_OPERATIONS.list, request: { since: request.since, page: request.cursor !== null } }, (call) => adapterFor(call.account).listReceived(call, request)),
    get: (caller: CommandCaller, accountId: string, item: SdiReceivedItem) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...SDI_RECEIVED_OPERATIONS.get, idempotencyKey: `received.${item.providerRef}`, request: { fileName: item.fileName } }, (call) => adapterFor(call.account).getReceived(call, item.providerRef)),
  } satisfies PayablesSdi)
}

let configured: PayablesSdi | undefined
let fromProcess: PayablesSdi | undefined

/** Sets the runtime (tests); undefined goes back to the process's (its gateway, and the invoicing SDI runtime's fake). */
export function usePayablesSdi(runtime: PayablesSdi | undefined): void {
  configured = runtime
}

export function processPayablesSdi(): PayablesSdi {
  if (configured) return configured
  if (!fromProcess) fromProcess = createPayablesSdi({ gateway: processGateway(), fake: processSdi().fake })
  return fromProcess
}

// ---- recording one delivery ---------------------------------------------------------------------------------------------

/** B-W2b-21 (Z8:06): why a delivery waits, as the SDI inbox's code (factory-db SdiInboxProblem). */
export type InboxProblem = 'UNREADABLE' | 'SUPPLIER_UNKNOWN' | 'OTHER_ADDRESSEE' | 'DUPLICATE_NUMBER' | 'PERIOD_LOCKED' | 'FILE_UNAVAILABLE' | 'OTHER'

export interface Waiting {
  readonly sdiIdentifier: string
  readonly fileName: string
  readonly receivedAt: string
  readonly problem: string
  /** B-W2b-21: the inbox's code and the intermediary's id of the delivery (kept on the inbox item, not answered). */
  readonly code: InboxProblem
  readonly providerRef: string
  /** The one that is here from a file and says something else. */
  readonly beside?: Beside | undefined
}

export interface Recorded {
  readonly invoiceId: string
  readonly number: string
  readonly sdiIdentifier: string
  readonly matchStatus: string
  /** B-W2b-21 (Z8:05): an invoice of a file of several (a lotto): the file and its body. */
  readonly fileId: string | null
  readonly bodyIndex: number | null
}

const SUPPLYING_ROLES = ['SUPPLIER', 'SUBCONTRACTOR'] as const
const ORDER_OPEN_TO_BILL = ['SENT', 'CONFIRMED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'] as const
const SUBCONTRACT_OPEN_TO_BILL = ['ISSUED', 'AT_WORKSHOP', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'] as const

/** The supplier the XML names: the party whose tax identity has its VAT number (or fiscal code), supplying this company; or why none is. */
export async function supplierOfXml(db: Reader, companyId: string, read: ReceivedFatturaPa): Promise<{ readonly id: string; readonly currency: string } | { readonly code: InboxProblem; readonly problem: string }> {
  const { vatNumber, vatCode, fiscalCode, name } = read.supplier
  const ids = [vatNumber, vatCode, fiscalCode].filter((value): value is string => value !== null)
  if (ids.length === 0) return { code: 'SUPPLIER_UNKNOWN', problem: 'The XML names no VAT number or fiscal code of the supplier.' }
  const identities = await db.partyTaxIdentity.findMany({
    where: { OR: [{ vatNumber: { in: ids } }, { fiscalCode: { in: ids } }, ...(vatCode ? [{ vatNumber: { endsWith: vatCode } }] : [])] },
    select: { partyId: true, vatNumber: true, fiscalCode: true, party: { select: { id: true, companyId: true, roles: true, status: true, currency: true } } },
  })
  const parties = new Map<string, { id: string; currency: string }>()
  for (const identity of identities) {
    const same = sameTaxId(identity.vatNumber, vatNumber) || sameTaxId(identity.vatNumber, vatCode) || sameTaxId(identity.fiscalCode, fiscalCode) || sameTaxId(identity.fiscalCode, vatCode)
    if (!same) continue
    const party = identity.party
    if (party.companyId !== null && party.companyId !== companyId) continue
    if (!party.roles.some((role) => (SUPPLYING_ROLES as readonly string[]).includes(role))) continue
    parties.set(party.id, { id: party.id, currency: party.currency })
  }
  const who = `${name ?? 'the supplier'} (${vatNumber ?? fiscalCode})`
  if (parties.size === 0) return { code: 'SUPPLIER_UNKNOWN', problem: `${who} is not a supplier among the parties: add it (with its VAT number and the SUPPLIER role), then pick up again.` }
  if (parties.size > 1) return { code: 'OTHER', problem: `${who} is the tax identity of ${parties.size} suppliers: keep one, then pick up again.` }
  return [...parties.values()][0]!
}

/** The supplier's open order lines and subcontract orders of the company, for the mapping suggestion. */
export async function candidatesOf(db: Reader, companyId: string, partyId: string, currency: string): Promise<{ lines: OrderLineCandidate[]; subcontracts: SubcontractCandidate[] }> {
  const rows = await db.purchaseOrderLine.findMany({
    where: { partyId, cancelledAt: null, purchaseOrder: { companyId, currency, status: { in: [...ORDER_OPEN_TO_BILL] } } },
    select: { id: true, siteId: true, seq: true, supplierArticleCode: true, item: { select: { code: true } }, purchaseOrder: { select: { number: true } }, receiptLines: { where: { receipt: { status: 'POSTED' } }, select: { receipt: { select: { supplierDdtNumber: true } } } } },
    take: 500,
  })
  const subcontracts = await db.subcontractOrder.findMany({ where: { partyId, companyId, currency, status: { in: [...SUBCONTRACT_OPEN_TO_BILL] } }, select: { id: true, siteId: true, number: true }, take: 200 })
  return {
    lines: rows.map((row) => ({
      id: row.id,
      siteId: row.siteId,
      orderNumber: row.purchaseOrder.number,
      seq: row.seq,
      supplierArticleCode: row.supplierArticleCode,
      itemCode: row.item.code,
      ddtNumbers: row.receiptLines.map((line) => line.receipt.supplierDdtNumber).filter((value): value is string => value !== null),
      open: true,
    })),
    subcontracts,
  }
}

/** The invoice a credit note names in DatiFattureCollegate, when it is one of ours of the same supplier and company. */
async function creditedOf(db: Reader, companyId: string, partyId: string, document: ReceivedDocument): Promise<string | null> {
  if (document.kind !== 'CREDIT_NOTE') return null
  for (const related of document.related) {
    if (!related.document) continue
    const found = await db.supplierInvoice.findFirst({ where: { companyId, partyId, kind: 'INVOICE', currency: document.currency, number: related.document, ...(related.date ? { issueDate: dayDate(related.date) } : {}) }, select: { id: true }, orderBy: { issueDate: 'desc' } })
    if (found) return found.id
  }
  return null
}

/** Why the delivery is not recorded now (a person's work, with the inbox's code), or the facts to record it. */
type DeliveryCheck = { readonly code: InboxProblem; readonly problem: string; readonly beside?: Beside } | /** A person brought these before, and they say the same. */ { readonly here: readonly string[] } | { readonly read: ReceivedFatturaPa; readonly documents: readonly ReceivedDocument[]; readonly party: { id: string; currency: string } }

async function checkDelivery(db: Reader, companyId: string, item: SdiReceivedFile): Promise<DeliveryCheck> {
  let read: ReceivedFatturaPa
  try {
    read = readFatturaPa(item.xml)
  } catch (error) {
    if (error instanceof FatturaPaReadError) return { code: 'UNREADABLE', problem: `The file is not a readable FatturaPA: ${error.message}` }
    throw error
  }
  const company = await db.company.findUnique({ where: { id: companyId }, select: { vatNumber: true, fiscalCode: true, legalName: true } })
  if (!company) return { code: 'OTHER', problem: 'The company of the SDI account is not readable.' }
  const buyer = read.buyer
  const ours = sameTaxId(company.vatNumber, buyer.vatNumber) || sameTaxId(company.vatNumber, buyer.vatCode) || sameTaxId(company.fiscalCode, buyer.fiscalCode) || sameTaxId(company.fiscalCode, buyer.vatCode)
  if (!ours) return { code: 'OTHER_ADDRESSEE', problem: `The invoice is addressed to ${buyer.name ?? 'another buyer'} (${buyer.vatNumber ?? buyer.fiscalCode ?? 'no tax id'}), not to ${company.legalName}.` }
  const party = await supplierOfXml(db, companyId, read)
  if ('code' in party) return party
  const here: string[] = []
  const several = read.documents.length > 1
  for (const [index, document] of read.documents.entries()) {
    const which = several ? ` (body ${index + 1} of the file's ${read.documents.length})` : ''
    if (document.netTotal < 0 || document.vatTotal < 0 || document.grossTotal < 0) return { code: 'OTHER', problem: `Invoice ${document.number}${which} adds up to less than zero: it is not recorded as an invoice (ask the supplier for a credit note, TD04).` }
    if (document.lines.length > PAYABLES_LIMITS.lines) return { code: 'OTHER', problem: `Invoice ${document.number}${which} has ${document.lines.length} lines; a supplier invoice is recorded with at most ${PAYABLES_LIMITS.lines}.` }
    // B-W2b-21 (Z8:04): a VOIDED typed invoice frees its number and date; only a live one blocks the SDI one.
    const same = await liveOf(db, companyId, party.id, document)
    // Its file was here first (./from-file). The tax office's own copy is the proof of it: when it says the same nobody has to look, else a person does.
    if (same && same.source !== 'SDI' && same.xmlFileId) {
      const other = saysOther({ ...same, fromXml: true }, document)
      if (other) {
        const problem = `Invoice ${document.number} of ${dayWords(document.issueDate)}${which} of this supplier is here already, from a file that a person brought, and that one says ${other === 'OTHER_SUM' ? 'another sum' : 'another bank account'}. The one of the tax office is the real one: look at both, cancel the one from the file, and get the new ones again.`
        return { code: 'DUPLICATE_NUMBER', problem, beside: { why: other, invoiceId: same.id, number: document.number, here: same.grossTotal, hereCurrency: same.currency, now: document.grossTotal, nowCurrency: document.currency } }
      }
      here.push(same.id)
    }
    else if (same) return { code: 'DUPLICATE_NUMBER', problem: `Invoice ${document.number} of ${dayWords(document.issueDate)}${which} of this supplier is registered already (${same.source === 'SDI' ? 'from SDI' : 'typed in'}, ${same.status.toLowerCase()}): the SDI one cannot be recorded beside it.` }
  }
  if (here.length > 0 && here.length === read.documents.length) return { here }
  if (here.length > 0) return { code: 'DUPLICATE_NUMBER', problem: 'Some of the invoices of this file were taken from a file already, others not: take the others from the file too.' }
  const numbers = read.documents.map((document) => `${document.number}|${document.issueDate}`)
  if (new Set(numbers).size !== numbers.length) return { code: 'OTHER', problem: 'The file names the same invoice number and date twice: ask the supplier to send it again.' }
  return { read, documents: read.documents, party }
}

/** The supplier's own PDF attached to one body, put in the file store outside any transaction (null: none attached). */
export async function preparePdf(system: CommandCaller, companyId: string, invoiceId: string, document: ReceivedDocument): Promise<PreparedGeneratedFile | null> {
  const attached = document.attachments.find((entry) => entry.format === 'PDF' || entry.name.toLowerCase().endsWith('.pdf'))
  if (!attached) return null
  const body = Buffer.from(attached.base64, 'base64')
  if (body.length === 0 || body.subarray(0, 4).toString('latin1') !== '%PDF') return null
  return putGeneratedFile(processFiles(), system, { companyId, recordType: RECORD, recordId: invoiceId, kind: 'FISCAL_ARCHIVE', originalName: attached.name.toLowerCase().endsWith('.pdf') ? attached.name : `${attached.name}.pdf`, contentType: 'application/pdf', body })
}

/** The XML as SDI delivered it (its text) or as a person's file holds it (its bytes, as they came), put in the file store outside any transaction: on the invoice, or on the file of several (B-W2b-21). */
export async function prepareXml(system: CommandCaller, companyId: string, record: { readonly type: string; readonly id: string }, item: { readonly fileName: string; readonly xml: string | Buffer }): Promise<PreparedGeneratedFile> {
  const xmlName = item.fileName.toLowerCase().endsWith('.xml') ? item.fileName : `${item.fileName.replace(/\.p7m$/i, '')}`
  return putGeneratedFile(processFiles(), system, { companyId, recordType: record.type, recordId: record.id, kind: 'FISCAL_ARCHIVE', originalName: xmlName.endsWith('.xml') ? xmlName : `${xmlName}.xml`, contentType: 'application/xml', body: typeof item.xml !== 'string' ? item.xml : Buffer.from(item.xml, 'utf8') })
}

/** The signed file (.p7m) a person brought: kept beside its XML, as it came. */
export const prepareSigned = (system: CommandCaller, companyId: string, record: { readonly type: string; readonly id: string }, file: { readonly fileName: string; readonly bytes: Buffer }): Promise<PreparedGeneratedFile> =>
  putGeneratedFile(processFiles(), system, { companyId, recordType: record.type, recordId: record.id, kind: 'FISCAL_ARCHIVE', originalName: /\.p7m$/i.test(file.fileName) ? file.fileName : `${file.fileName}.p7m`, contentType: 'application/pkcs7-mime', body: file.bytes })

/** How an invoice came: SDI delivered it, or a person brought its file (they are who registered it, so another person says yes). */
export type CameBy = { readonly sdiIdentifier: string; readonly fileName: string } | { readonly fileName: string; readonly by: string | null }

export interface BodyToWrite {
  readonly invoiceId: string
  readonly document: ReceivedDocument
  readonly pdf: PreparedGeneratedFile | null
  /** A body of a file of several: the file and its body (1 …). */
  readonly file: { readonly id: string; readonly bodyIndex: number } | null
}

/** One invoice of a supplier's XML, written inside its command: the row as SDI said it, its lines with the suggested mapping, its files, the match. */
export async function writeBody(tools: CommandTools, input: { readonly companyId: string; readonly party: { readonly id: string; readonly currency: string }; readonly came: CameBy; readonly receivedOn: string; readonly xmlFileId: string | null; readonly candidates: Awaited<ReturnType<typeof candidatesOf>> }, body: BodyToWrite): Promise<Omit<Recorded, 'sdiIdentifier'>> {
  const { tx } = tools
  const { companyId, party, came, receivedOn } = input
  const sdiIdentifier = 'sdiIdentifier' in came ? came.sdiIdentifier : null
  const by = 'by' in came ? came.by : null
  const source = sdiIdentifier === null ? ('MANUAL' as const) : ('SDI' as const)
  const { invoiceId, document } = body
  const creditOfId = await creditedOf(tx, companyId, party.id, document)
  await tx.supplierInvoice.create({
    data: {
      id: invoiceId,
      companyId,
      partyId: party.id,
      source,
      kind: document.kind,
      docType: document.docType,
      number: document.number,
      issueDate: dayDate(document.issueDate),
      receivedOn: dayDate(receivedOn),
      sdiIdentifier,
      sdiFileName: came.fileName,
      ...(body.file ? { sdiFileId: body.file.id, sdiBodyIndex: body.file.bodyIndex } : {}),
      currency: document.currency,
      netTotal: document.netTotal,
      vatTotal: document.vatTotal,
      grossTotal: document.grossTotal,
      withholdingAmount: document.withholdingAmount,
      stampDutyAmount: document.stampDutyAmount,
      vatSummary: document.vatSummary.map((row) => ({ ...row })),
      paymentTerms: document.paymentTerms ? { condition: document.paymentTerms.condition, installments: document.paymentTerms.installments.map((entry) => ({ ...entry })) } : undefined,
      dueDate: document.dueDate ? dayDate(document.dueDate) : null,
      creditOfId,
      createdById: by,
    },
    select: { id: true },
  })
  let mapped = 0
  for (const line of document.lines) {
    const suggestion = document.kind === 'CREDIT_NOTE' ? null : suggestMapping({ seq: line.seq, itemCode: line.itemCode, codes: line.codes.map((code) => code.value) }, document, input.candidates.lines, input.candidates.subcontracts)
    const kind = receivedLineKind(line.lineType, suggestion)
    const onOrder = kind === 'CHARGE' ? null : suggestion
    if (onOrder) mapped++
    await tx.supplierInvoiceLine.create({
      data: {
        id: newId(),
        partyId: party.id,
        invoiceId,
        seq: line.seq,
        kind,
        description: line.description,
        itemCode: line.itemCode,
        quantity: line.quantity,
        uom: line.uom,
        unitPrice: line.unitPrice,
        discountPct: line.discountPct,
        netAmount: line.netAmount,
        vatRatePct: line.vatRatePct,
        vatNature: line.vatNature,
        siteId: onOrder?.siteId ?? null,
        purchaseOrderLineId: onOrder?.kind === 'GOODS' ? onOrder.purchaseOrderLineId : null,
        subcontractOrderId: onOrder?.kind === 'SUBCONTRACT' ? onOrder.subcontractOrderId : null,
      },
      select: { id: true },
    })
  }
  const pdf = body.pdf ? await recordGeneratedFile(tools, body.pdf, { details: { file: "the supplier's PDF attached to the XML", sdiIdentifier, number: document.number } }) : null
  if (input.xmlFileId || pdf) await tx.supplierInvoice.update({ where: { id: invoiceId }, data: { ...(input.xmlFileId ? { xmlFileId: input.xmlFileId } : {}), ...(pdf ? { pdfFileId: pdf.id } : {}) }, select: { id: true } })
  tools.audit({
    action: source === 'SDI' ? 'payables.sdiReceive' : 'payables.takeFile',
    recordType: RECORD,
    recordId: invoiceId,
    companyId,
    after: { source, sdiIdentifier, fileName: came.fileName, ...(body.file ? { sdiFileId: body.file.id, sdiBodyIndex: body.file.bodyIndex } : {}), docType: document.docType, number: document.number, issueDate: document.issueDate, receivedOn, currency: document.currency, totals: markMoney('cost', { netTotal: document.netTotal, vatTotal: document.vatTotal, grossTotal: document.grossTotal }), lines: document.lines.length, mapped, creditOfId },
  })
  const outcome = await rematchInCommand(tools, invoiceId, { bySystem: true })
  tools.emit({ type: 'supplier_invoice.received', subject: invoiceId, companyId, payload: { supplierInvoiceId: invoiceId, partyId: party.id, source, kind: document.kind, status: 'RECEIVED', matchStatus: outcome.matchStatus, lines: document.lines.length, mapped } })
  return { invoiceId, number: document.number, matchStatus: outcome.matchStatus, fileId: body.file?.id ?? null, bodyIndex: body.file?.bodyIndex ?? null }
}

/** B-W2b-21 (Z8:06): the delivery's inbox item, when it waited, is RECORDED with what it became (in the recording command). */
async function inboxRecorded(tools: CommandTools, sdiIdentifier: string, became: { readonly supplierInvoiceId: string } | { readonly supplierInvoiceFileId: string }): Promise<void> {
  const item = await tools.tx.sdiInboxItem.findFirst({ where: { sdiIdentifier, status: 'OPEN' }, select: { id: true, companyId: true } })
  if (!item) return
  await tools.tx.sdiInboxItem.update({ where: { id: item.id }, data: { status: 'RECORDED', recordedAt: tools.now, ...became, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ action: 'payables.sdiInboxRecorded', recordType: 'SdiInboxItem', recordId: item.id, companyId: item.companyId, before: { status: 'OPEN' }, after: { status: 'RECORDED', ...became } })
}

const waitingCodeOf = (error: unknown): InboxProblem => (error instanceof PeriodLockedError || error instanceof SoftLockedError ? 'PERIOD_LOCKED' : 'OTHER')

/** The act in the history of an invoice that came from a file: the tax office handed over the same one. */
export const SAME_ACTION = 'payables.sdiSame'

/**
 * The tax office handed over what a person's file brought before, and it says the same: one line in the invoice's history, once, whatever the number of
 * pickups. A delivery that waited in the inbox (its sender was not known that day) waits for nobody any more.
 */
async function noteSame(system: CommandCaller, companyId: string, item: SdiReceivedFile, here: readonly string[]): Promise<void> {
  const { left, waits } = await system.withClient(async (client) => {
    const noted = new Set((await client.auditLog.findMany({ where: { recordType: RECORD, recordId: { in: [...here] }, action: SAME_ACTION }, select: { recordId: true } })).map((row) => row.recordId))
    return { left: here.filter((id) => !noted.has(id)), waits: (await client.sdiInboxItem.findFirst({ where: { sdiIdentifier: item.sdiIdentifier, status: 'OPEN' }, select: { id: true } }))?.id ?? null }
  })
  if (left.length === 0 && waits === null) return
  await command(system, { name: SAME_ACTION, idempotencyKey: `sdi-same:${item.sdiIdentifier}:${waits ? 'waits' : 'first'}`, input: { companyId, sdiIdentifier: item.sdiIdentifier, here: left, waits } }, async (tools) => {
    for (const id of left) tools.audit({ action: SAME_ACTION, recordType: RECORD, recordId: id, companyId, after: { sdiIdentifier: item.sdiIdentifier, fileName: item.fileName } })
    if (waits !== null) {
      await tools.tx.$queryRaw`SELECT id FROM "SdiInboxItem" WHERE id = ${waits}::uuid FOR UPDATE`
      const row = await tools.tx.sdiInboxItem.findUniqueOrThrow({ where: { id: waits }, select: { status: true, accountId: true } })
      const dismissReason = 'The same invoice is here already, from its file: the tax office handed over the same.'
      if (row.status === 'OPEN') await tools.tx.sdiInboxItem.update({ where: { id: waits }, data: { status: 'DISMISSED', dismissedAt: tools.now, dismissReason, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'payables.sdiInboxDismiss', recordType: 'SdiInboxItem', recordId: waits, companyId, reason: dismissReason, before: { status: row.status }, after: { status: row.status === 'OPEN' ? 'DISMISSED' : row.status } })
      if (row.status === 'OPEN') tools.emit({ type: 'sdi_inbox_item.dismissed', subject: waits, companyId, payload: { itemId: waits, companyId, accountId: row.accountId } })
    }
    return { ok: true }
  })
}

/**
 * One delivery recorded in ONE system command, matched; or why it waits. Key `sdi-in:<IdentificativoSdI>`. B-W2b-21
 * (Z8:05): a file of several invoices (a lotto) is recorded whole in the same command: the SupplierInvoiceFile with the
 * XML (a file of the file's record), then each body as its own SupplierInvoice naming the file and its body, carrying
 * the file's IdentificativoSdI and day and its XML; a body that cannot be recorded keeps the whole file waiting.
 */
export async function recordDelivery(system: CommandCaller, companyId: string, item: SdiReceivedFile): Promise<Recorded[] | Waiting> {
  const waiting = (code: InboxProblem, problem: string, beside?: Beside): Waiting => ({ sdiIdentifier: item.sdiIdentifier, fileName: item.fileName, receivedAt: item.receivedAt, problem, code, providerRef: item.providerRef, ...(beside ? { beside } : {}) })
  const checked = await system.withClient((client) => checkDelivery(client, companyId, item))
  if ('here' in checked) {
    await noteSame(system, companyId, item, checked.here)
    return []
  }
  if ('code' in checked) return waiting(checked.code, checked.problem, checked.beside)
  const { documents, party } = checked
  const several = documents.length > 1
  const fileId = several ? newId() : null
  const bodies: BodyToWrite[] = []
  for (const [index, document] of documents.entries()) {
    const invoiceId = newId()
    bodies.push({ invoiceId, document, pdf: await preparePdf(system, companyId, invoiceId, document), file: fileId ? { id: fileId, bodyIndex: index + 1 } : null })
  }
  const xml = await prepareXml(system, companyId, fileId ? { type: 'SupplierInvoiceFile', id: fileId } : { type: RECORD, id: bodies[0]!.invoiceId }, item)
  const currencies = [...new Set(documents.map((document) => document.currency))]
  const candidates = await system.withClient(async (client) => {
    const byCurrency = new Map<string, Awaited<ReturnType<typeof candidatesOf>>>()
    for (const currency of currencies) byCurrency.set(currency, await candidatesOf(client, companyId, party.id, currency))
    return byCurrency
  })
  const receivedOn = businessDate(new Date(item.receivedAt))
  try {
    const { result } = await command(system, { name: 'payables.sdiReceive', idempotencyKey: `sdi-in:${item.sdiIdentifier}`, input: { companyId, sdiIdentifier: item.sdiIdentifier, fileName: item.fileName, sha256: xml.sha256, bodies: documents.length } }, async (tools) => {
      const { tx } = tools
      if (await tx.supplierInvoice.findFirst({ where: { sdiIdentifier: item.sdiIdentifier }, select: { id: true } })) throw new ConflictError('This SDI delivery is recorded already.', 'Questa fattura è già entrata.')
      if (await tx.supplierInvoiceFile.findFirst({ where: { sdiIdentifier: item.sdiIdentifier }, select: { id: true } })) throw new ConflictError('This SDI delivery is recorded already (a file of several invoices).', 'Questa fattura è già entrata (il file ne contiene più di una).')
      const numbers = documents.map((document) => document.number).join(', ')
      await honourPeriodLocks(tools, [{ companyId, day: receivedOn, refused: `supplier invoice${several ? 's' : ''} ${numbers} delivered by SDI on ${dayWords(receivedOn)} ${several ? 'are' : 'is'} not registered`, path: 'receivedOn', record: { type: fileId ? 'SupplierInvoiceFile' : RECORD, id: fileId ?? bodies[0]!.invoiceId } }])
      let xmlFileId: string
      if (fileId) {
        await tx.supplierInvoiceFile.create({ data: { id: fileId, companyId, partyId: party.id, sdiIdentifier: item.sdiIdentifier, sdiFileName: item.fileName, receivedOn: dayDate(receivedOn), invoiceCount: documents.length, createdById: null }, select: { id: true } })
        const stored = await recordGeneratedFile(tools, xml, { details: { file: 'FatturaPA XML as received (a file of several invoices)', sdiIdentifier: item.sdiIdentifier, invoices: documents.length } })
        await tx.supplierInvoiceFile.update({ where: { id: fileId }, data: { xmlFileId: stored.id }, select: { id: true } })
        tools.audit({ action: 'payables.sdiReceiveFile', recordType: 'SupplierInvoiceFile', recordId: fileId, companyId, after: { sdiIdentifier: item.sdiIdentifier, fileName: item.fileName, receivedOn, invoiceCount: documents.length, numbers: documents.map((document) => document.number), partyId: party.id } })
        xmlFileId = stored.id
      } else {
        xmlFileId = (await recordGeneratedFile(tools, xml, { details: { file: 'FatturaPA XML as received', sdiIdentifier: item.sdiIdentifier, number: documents[0]!.number } })).id
      }
      const recorded: Recorded[] = []
      for (const body of bodies) recorded.push({ ...(await writeBody(tools, { companyId, party, came: { sdiIdentifier: item.sdiIdentifier, fileName: item.fileName }, receivedOn, xmlFileId, candidates: candidates.get(body.document.currency)! }, body)), sdiIdentifier: item.sdiIdentifier })
      await inboxRecorded(tools, item.sdiIdentifier, fileId ? { supplierInvoiceFileId: fileId } : { supplierInvoiceId: bodies[0]!.invoiceId })
      return recorded
    })
    return result
  } catch (error) {
    if (isDomainError(error)) return waiting(waitingCodeOf(error), error.message)
    throw error
  }
}

// ---- the SDI inbox (B-W2b-21, Z8:06) -----------------------------------------------------------------------------------------

/**
 * A delivery that waits, in the inbox (factory-db SdiInboxItem): made OPEN the first time, then each pickup adds an attempt
 * and writes the latest words; a lock per delivery keeps two pickups (the cron and a person) from making it twice.
 */
async function upsertInboxItem(tools: CommandTools, where: { readonly companyId: string; readonly accountId: string; readonly at: Date }, entry: Waiting, kept?: KeptXml): Promise<void> {
  const { tx } = tools
  const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : null
  if (!tenantId) return
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.payables.sdi-inbox', ${tenantId}::text, ${entry.sdiIdentifier}::text), 0))`
  const existing = await tx.sdiInboxItem.findFirst({ where: { sdiIdentifier: entry.sdiIdentifier }, select: { id: true, status: true, attempts: true, lastTriedAt: true, xmlFileId: true } })
  if (!existing) {
    // B-W2b-GB02 (G088): the id the file kept for it was prepared under.
    const id = kept?.itemId ?? newId()
    await tx.sdiInboxItem.create({
      data: { id, companyId: where.companyId, accountId: where.accountId, providerRef: entry.providerRef, sdiIdentifier: entry.sdiIdentifier, fileName: entry.fileName, receivedAt: new Date(entry.receivedAt), problem: entry.code, problemText: keptWords(entry.problem, entry.beside), attempts: 1, firstSeenAt: where.at, lastTriedAt: where.at, createdAt: where.at, updatedAt: where.at, createdById: null },
      select: { id: true },
    })
    tools.audit({ action: 'payables.sdiInboxWaiting', recordType: 'SdiInboxItem', recordId: id, companyId: where.companyId, after: { sdiIdentifier: entry.sdiIdentifier, fileName: entry.fileName, problem: entry.code, attempts: 1 } })
    await keepXml(tools, id, null, entry, kept)
    return
  }
  if (existing.status !== 'OPEN') return
  await tx.sdiInboxItem.update({
    where: { id: existing.id },
    data: { attempts: existing.attempts + 1, lastTriedAt: where.at > existing.lastTriedAt ? where.at : existing.lastTriedAt, problem: entry.code, problemText: keptWords(entry.problem, entry.beside), version: { increment: 1 }, updatedAt: where.at },
    select: { id: true },
  })
  await keepXml(tools, existing.id, existing.xmlFileId, entry, kept)
}

// ---- B-W2b-GB02 (G088; B-W2b-21's gap "the inbox does not keep the waiting file's XML"): the file SDI handed over, kept with
// the inbox item that waits (a StoredFile of the item, FISCAL_ARCHIVE, named once on SdiInboxItem.xmlFileId), so a person
// opens what SDI sent. The bytes go to the store before the pickup's command (putGeneratedFile, outside any transaction),
// under the item's id (an item that does not exist yet gets its id then); the command records it once.
interface KeptXml {
  readonly itemId: string
  readonly prepared: PreparedGeneratedFile
}

async function keepXml(tools: CommandTools, itemId: string, current: string | null, entry: Waiting, kept: KeptXml | undefined): Promise<void> {
  // Kept already, nothing fetched, or prepared under another id (another pickup made the item meanwhile: the next keeps it).
  if (current !== null || !kept || kept.itemId !== itemId) return
  const stored = await recordGeneratedFile(tools, kept.prepared, { details: { file: 'FatturaPA XML as received (waiting in the SDI inbox)', sdiIdentifier: entry.sdiIdentifier } })
  await tools.tx.sdiInboxItem.update({ where: { id: itemId }, data: { xmlFileId: stored.id }, select: { id: true } })
}

/** Before the pickup's command: the fetched files of the deliveries that wait, put in the store under their item's id. */
async function prepareKeptXml(system: CommandCaller, companyId: string, fetched: ReadonlyMap<string, SdiReceivedFile>): Promise<Map<string, KeptXml>> {
  const kept = new Map<string, KeptXml>()
  if (fetched.size === 0) return kept
  const items = await system.withClient((client) => client.sdiInboxItem.findMany({ where: { sdiIdentifier: { in: [...fetched.keys()] } }, select: { id: true, sdiIdentifier: true, status: true, xmlFileId: true } }))
  for (const [sdiIdentifier, file] of fetched) {
    const item = items.find((row) => row.sdiIdentifier === sdiIdentifier)
    if (item && (item.status !== 'OPEN' || item.xmlFileId !== null)) continue
    const itemId = item?.id ?? newId()
    kept.set(sdiIdentifier, { itemId, prepared: await prepareXml(system, companyId, { type: 'SdiInboxItem', id: itemId }, file) })
  }
  return kept
}
// ---- end B-W2b-GB02

// ---- a pickup -----------------------------------------------------------------------------------------------------------

export interface PickupResult {
  readonly companyId: string
  readonly accountId: string
  readonly listed: number
  readonly known: number
  readonly recorded: Recorded[]
  readonly waiting: Waiting[]
  readonly at: string
}

export const PICKUP_ACTION = 'payables.sdiPickup'
const MAX_PAGES = 20

/** A pickup for one company, as `caller` (a person: "Pick up now"; the worker: its system context). */
export async function pickUp(caller: CommandCaller, companyId: string, options: { readonly runtime?: PayablesSdi; readonly causationId?: string } = {}): Promise<PickupResult> {
  const runtime = options.runtime ?? processPayablesSdi()
  const system = asSystem(caller)
  const byPerson = caller.factoryContext?.audience === 'office'
  const account = await system.withClient((client) => sdiAccountOf(client, companyId))
  if (!runtime.picksUp(account.mode as IntegrationMode)) throw new RefusedError([{ code: 'NO_INTERMEDIARY', ...inWords('No SDI intermediary is chosen yet (Owner question Q21): invoices SDI delivers cannot be picked up until it is.', 'Non c’è ancora un collegamento con l’Agenzia delle Entrate: per ora porta le fatture dal loro file.') }])
  const at = now()
  const since = new Date(at.getTime() - PAYABLES_LIMITS.pickupDays * 86_400_000).toISOString()
  const items: SdiReceivedItem[] = []
  let cursor: string | null = null
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer: SdiReceivedList = await runtime.list(system, account.id, { since, cursor })
      items.push(...answer.items)
      cursor = answer.next
      if (cursor === null) break
    }
  } catch (error) {
    if (error instanceof GatewayRefusal || error instanceof GatewayCallFailed) throw new RefusedError([{ code: 'INTERMEDIARY_UNAVAILABLE', ...inWords(`The SDI intermediary could not be asked now (${error.message}); the next pickup tries again.`, `Il collegamento con l’Agenzia delle Entrate ora non risponde (${error.message}): si riprova da solo più tardi.`) }])
    throw error
  }
  // Known: recorded as an invoice, as a file of several (B-W2b-21), or dismissed by a person from the SDI inbox (tried again once reopened).
  const known = await system.withClient(async (client) => {
    const ids = items.map((item) => item.sdiIdentifier)
    const invoices = await client.supplierInvoice.findMany({ where: { sdiIdentifier: { in: ids } }, select: { sdiIdentifier: true } })
    const files = await client.supplierInvoiceFile.findMany({ where: { sdiIdentifier: { in: ids } }, select: { sdiIdentifier: true } })
    const dismissed = await client.sdiInboxItem.findMany({ where: { sdiIdentifier: { in: ids }, status: 'DISMISSED' }, select: { sdiIdentifier: true } })
    return new Set([...invoices.map((row) => row.sdiIdentifier!), ...files.map((row) => row.sdiIdentifier), ...dismissed.map((row) => row.sdiIdentifier)])
  })
  const recorded: Recorded[] = []
  const waiting: Waiting[] = []
  // B-W2b-GB02 (G088): the files fetched of the deliveries that wait.
  const fetched = new Map<string, SdiReceivedFile>()
  for (const item of items.filter((entry) => !known.has(entry.sdiIdentifier))) {
    let file: SdiReceivedFile
    try {
      file = await runtime.get(system, account.id, item)
    } catch (error) {
      if (error instanceof GatewayRefusal || error instanceof GatewayCallFailed) {
        waiting.push({ sdiIdentifier: item.sdiIdentifier, fileName: item.fileName, receivedAt: item.receivedAt, problem: `The intermediary did not hand the file over (${error.message}); the next pickup tries again.`, code: 'FILE_UNAVAILABLE', providerRef: item.providerRef })
        continue
      }
      throw error
    }
    const outcome = await recordDelivery(system, companyId, file)
    if (Array.isArray(outcome)) recorded.push(...outcome)
    else {
      waiting.push(outcome)
      fetched.set(file.sdiIdentifier, file)
    }
  }
  const kept = await prepareKeptXml(system, companyId, fetched)
  const result: PickupResult = { companyId, accountId: account.id, listed: items.length, known: known.size, recorded, waiting, at: at.toISOString() }
  await command(caller, { name: PICKUP_ACTION, input: { companyId, accountId: account.id, listed: items.length, recorded: recorded.map((row) => row.sdiIdentifier), waiting: waiting.map((row) => row.sdiIdentifier), at: result.at }, ...(options.causationId ? { causationId: options.causationId } : {}) }, async (tools) => {
    // B-W2b-21 (Z8:06): what waits lands in the SDI inbox, one item per delivery (tried again: attempts + 1, the latest words).
    for (const entry of waiting) await upsertInboxItem(tools, { companyId, accountId: account.id, at }, entry, kept.get(entry.sdiIdentifier))
    tools.audit({
      action: PICKUP_ACTION,
      recordType: 'IntegrationAccount',
      recordId: account.id,
      companyId,
      after: { listed: items.length, known: known.size, recorded: recorded.map((row) => ({ invoiceId: row.invoiceId, number: row.number, sdiIdentifier: row.sdiIdentifier, ...(row.fileId ? { fileId: row.fileId, bodyIndex: row.bodyIndex } : {}) })), waiting: waiting.map(({ providerRef: _providerRef, beside: _sums, ...entry }) => entry), byPerson },
    })
    tools.emit({ type: 'supplier_invoice.sdi_picked_up', subject: account.id, companyId, payload: { companyId, accountId: account.id, listed: items.length, recorded: recorded.length, waiting: waiting.length, byPerson } })
    return { ok: true }
  })
  return result
}

/** payables.manage: "Pick up now" for a company (the manage permission over that company). */
export async function pickUpNow(caller: CommandCaller, input: { readonly companyId: string }): Promise<PickupResult> {
  const context = officeOf(caller)
  if (!can(actorOf(context), PAYABLES_VIEW, { companyId: input.companyId })) throw new NotFoundError('Company not found.')
  if (!can(actorOf(context), PAYABLES_MANAGE, { companyId: input.companyId })) throw new ForbiddenError()
  assertEveryPartyInbox(actorOf(context), input.companyId) // gh-c WS-PY-1: the answer names every supplier's deliveries
  try {
    return await pickUp(caller, input.companyId)
  } catch (error) {
    if (error instanceof ConflictError && !(error instanceof RefusedError)) throw new RefusedError([{ code: 'NO_SDI_ACCOUNT', message: error.message }])
    throw error
  }
}

/** payables.view: per company the caller reaches, its SDI account and the last pickup (when, what it recorded, what waits). */
export async function sdiStatus(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const companies = await client.company.findMany({ where: query.companyId ? { id: query.companyId } : {}, select: { id: true, code: true, legalName: true }, orderBy: { code: 'asc' } })
    const reached = companies.filter((company) => can(actorOf(context), PAYABLES_VIEW, { companyId: company.id }))
    // gh-c WS-PY-1: what waits names every supplier's deliveries (file names, the kept XML): every party only, before anything is read.
    for (const company of reached) assertEveryPartyInbox(actorOf(context), company.id)
    const runtime = processPayablesSdi()
    const out = []
    for (const company of reached) {
      const accounts = await client.integrationAccount.findMany({ where: { provider: 'SDI', companyId: company.id, status: { not: 'DISABLED' } }, select: { id: true, mode: true, status: true }, orderBy: { id: 'asc' } })
      const account = accounts[0] ?? null
      const last = account
        ? await client.auditLog.findFirst({ where: { recordType: 'IntegrationAccount', recordId: account.id, action: PICKUP_ACTION }, select: { at: true, audience: true, after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
        : null
      const after = (last?.after ?? null) as { listed?: number; recorded?: unknown[] } | null
      // B-W2b-21 (Z8:06): what waits is the inbox's OPEN items (no longer the pickup's audit row), oldest first.
      // B-W2b-GB02 (G088): + the file kept of each (null: SDI did not hand it over).
      const open = await client.sdiInboxItem.findMany({ where: { companyId: company.id, status: 'OPEN' }, select: { sdiIdentifier: true, fileName: true, receivedAt: true, problemText: true, xmlFileId: true }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], take: 50 })
      const inboxOpen = await client.sdiInboxItem.count({ where: { companyId: company.id, status: 'OPEN' } })
      out.push({
        company: { id: company.id, code: company.code, name: company.legalName },
        account: account ? { id: account.id, mode: account.mode, status: account.status } : null,
        picksUp: account ? account.status === 'ACTIVE' && runtime.picksUp(account.mode as IntegrationMode) : false,
        lastPickup: last ? { at: last.at.toISOString(), byPerson: last.audience === 'OFFICE', listed: after?.listed ?? 0, recorded: Array.isArray(after?.recorded) ? after!.recorded!.length : 0, waiting: open.map((row) => ({ sdiIdentifier: row.sdiIdentifier, fileName: row.fileName, receivedAt: row.receivedAt.toISOString(), problem: readWords(row.problemText).problem, xmlFileId: row.xmlFileId })) } : null,
        inboxOpen,
      })
    }
    return { companies: out }
  })
}

// ---- the scheduler and the worker -----------------------------------------------------------------------------------------

export const PICKUP_DUE_COMMAND = 'payables.sdiPickupDue'
const PICKUP_STEP_MS = 15 * 60_000

/** One tick: per active tenant, one event per company whose SDI intermediary can be asked. */
export async function runPickupTick(options: { readonly database: FactoryDatabase; readonly log: Log; readonly clock?: Clock; readonly runtime?: PayablesSdi }): Promise<{ tenants: number; due: number; failed: number }> {
  const clock = options.clock ?? serverClock
  const runtime = options.runtime ?? processPayablesSdi()
  const step = Math.floor(clock.now().getTime() / PICKUP_STEP_MS)
  const requestId = `sdi-pickup-${newId()}`
  let due = 0
  let failed = 0
  const tenants = await activeTenants(options.database)
  for (const tenantId of tenants) {
    try {
      const accounts = (
        await systemClient(options.database, tenantId, requestId, (client) =>
          client.integrationAccount.findMany({ where: { provider: 'SDI', status: 'ACTIVE', companyId: { not: null } }, select: { id: true, companyId: true, mode: true }, orderBy: { id: 'asc' } }),
        )
      ).filter((account) => runtime.picksUp(account.mode as IntegrationMode))
      if (accounts.length === 0) continue
      await runCommand(
        callerFor(options.database, systemContext(tenantId, requestId)),
        { name: PICKUP_DUE_COMMAND, idempotencyKey: `sdi-pickup-due:${step}`, input: { step, accounts: accounts.map((account) => account.id) } },
        async ({ audit, emit }) => {
          for (const account of accounts) {
            audit({ recordType: 'IntegrationAccount', recordId: account.id, companyId: account.companyId, after: { step, due: true } })
            emit({ type: 'supplier_invoice.sdi_pickup_due', subject: account.id, companyId: account.companyId, payload: { companyId: account.companyId!, accountId: account.id, step } })
          }
          return { due: accounts.length }
        },
        { ...COMMAND_SETTINGS, clock },
      )
      due += accounts.length
    } catch (error) {
      failed++
      options.log.error({ err: error, tenantId }, 'the SDI pickups of a tenant could not be planned')
    }
  }
  if (due > 0 || failed > 0) options.log.info({ tenants: tenants.length, due, failed }, 'SDI pickups planned')
  return { tenants: tenants.length, due, failed }
}

/** The scheduler's cron, every 15 minutes. */
export function sdiPickupCron(options: { readonly database: FactoryDatabase; readonly log: Log }): CronJob {
  return defineCron({ name: 'payables.sdiPickup', schedule: '*/15 * * * *', run: async () => void (await runPickupTick(options)) })
}

/** The worker: a pickup due (the scheduler's event), and the match again once goods arrived or went back. */
export function payablesHandlers(runtime: () => PayablesSdi = processPayablesSdi): EventHandler[] {
  return [
    defineHandler({
      name: 'payables.sdiPickup',
      events: ['supplier_invoice.sdi_pickup_due'],
      attempts: 3,
      async handle(event, { caller }) {
        const { companyId } = event.payload as { companyId: string }
        try {
          await pickUp(caller, companyId, { runtime: runtime(), causationId: event.eventId })
        } catch (error) {
          // The intermediary down or not set up: the next tick tries again; nothing to retry now.
          if (error instanceof RefusedError) return
          throw error
        }
      },
    }),
    defineHandler({
      name: 'payables.rematch',
      events: ['inventory.receipt_posted', 'inventory.receipt_reversed', 'inventory.receipt_priced', 'subcontract_order.received'],
      attempts: 5,
      async handle(event, { caller }) {
        const payload = event.payload as { receiptId?: string; subcontractOrderId?: string }
        // The goods have an order now: an invoice that was here first finds them.
        if (event.type === 'inventory.receipt_priced') await invoicesFindGoods(caller, payload.receiptId!, event.eventId)
        const invoiceIds = await caller.withClient(async (client) => {
          if (event.type === 'subcontract_order.received') return payload.subcontractOrderId ? invoicesBilling(client, { subcontractOrderIds: [payload.subcontractOrderId] }) : []
          const lines = payload.receiptId ? await client.goodsReceiptLine.findMany({ where: { receiptId: payload.receiptId, purchaseOrderLineId: { not: null } }, select: { purchaseOrderLineId: true } }) : []
          return invoicesBilling(client, { purchaseOrderLineIds: lines.map((line) => line.purchaseOrderLineId!) })
        })
        for (const invoiceId of invoiceIds) {
          await command(caller, { name: 'payables.rematchAfterGoods', idempotencyKey: `rematch:${event.eventId}:${invoiceId}`, input: { invoiceId, event: event.type }, causationId: event.eventId }, async (tools: CommandTools) => {
            await lockInvoiceRow(tools.tx, invoiceId)
            const outcome = await rematchInCommand(tools, invoiceId, { bySystem: true })
            if (!outcome.changed) tools.audit({ action: 'payables.rematchAfterGoods', recordType: RECORD, recordId: invoiceId, after: { matchStatus: outcome.matchStatus, unchanged: true } })
            return { matchStatus: outcome.matchStatus }
          })
        }
      },
    }),
  ]
}
