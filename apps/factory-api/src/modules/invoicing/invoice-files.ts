import { customerOrderRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { fromMinorUnits } from '@nexus/factory-domain/core/money'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { paperLanguageOf, type DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { fatturaPaInputOf, invoiceCopyOf, isAbroadSeller, type BillTo, type InvoiceSeller, type IssuedInvoice, type StoredLine } from '@nexus/factory-domain/invoicing/document'
// B-W2b-374: the options of the order lines billed, on the copy.
import { orderLinesPrinted } from '../sales/configurator/printed'
import { citedDdts, buildFatturaPa } from '@nexus/factory-domain/invoicing/fatturapa/build'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import { command, type CommandCaller } from '../../core/command'
import { ApiError } from '../../core/errors'
import { companyLegalOf, documentFileName } from '../../platform/documents/documents'
import { renderDocumentPdf } from '../../platform/documents/pdf'
import type { EventHandler } from '../../platform/outbox/dispatch'
import { defineHandler } from '../../platform/outbox/dispatch'
import { putGeneratedFile, recordGeneratedFile, type PreparedGeneratedFile } from '../../platform/files/files'
import { processFiles, type FilesRuntime } from '../../platform/files/service'
import { sellerAbroadOf } from './abroad'
import { paymentTermsOf, purchaseOrdersOf, storedLineOf } from './facts'
import { invoiceDetail, officeInvoice, readInvoice, readLines, type InvoiceDetail, type Reader } from './store'
// B-W2b-392: the declaration of intent on the XML.
import { printedDeclarationOf } from './intent/declarations'
// B-W2b-396 (FIN-063): the invoice's own language and, in another currency, its euro equivalent in the Causale.
import { languageAndRateOf, printedCausale } from './language-currency/store'
// B-W2b-401: the invoice a debit note adds to, the supplier's invoice a self-invoice integrates (DatiFattureCollegate).
import { depthRelatedOf } from './self-invoices/hooks'
import { lineKeysOf, paperFactsOf } from './paper-facts'
import { paidBeforeOf } from './deposit-paid'
import { dressAsIssued, keptPaperOf, paidBeforeKept, paperSaid, seatOf, type KeptPaper } from './paper-kept'

/**
 * The files of an issued invoice (B-W1-28 steps b and c; FIN-057: the XML is the invoice, the PDF a courtesy copy; DM
 * 17.6.2014 and c.c. art. 2220: kept ten years, FISCAL_ARCHIVE): built from the frozen invoice alone (its seller and
 * billTo snapshots, lines, number and date), so a retry makes the same XML, and (paper-kept.ts) the same paper. The bytes go to the store first
 * (platform/files putGeneratedFile, outside any transaction), then ONE attach command records the StoredFile rows and
 * names them on the invoice (xmlFileId, pdfFileId: each named once, the …_money_guards trigger). Idempotent: an invoice
 * that names both does nothing; two runs at once queue on the invoice's row (B-W2b-GB02: its lock, not its version, so a
 * racing send is waited for, never refused) and the second names nothing new (its objects stay unnamed in the store, as
 * for any failed generated file).
 */

/** The number and the day a draft would be issued with: its paper before the issue (look.ts), never its XML. */
export interface AsIssued {
  readonly number: string
  readonly issueDate: BusinessDate
}

/** The issued invoice as both documents print it, read from its rows. `shown`: for the designer, a draft as it would be issued, and its paper in another language. */
export async function issuedInvoiceOf(db: Reader, invoiceId: string, shown: { readonly draftAs?: AsIssued | undefined; readonly language?: DocumentLanguage | undefined } = {}): Promise<{ issued: IssuedInvoice; companyId: string; language: string; lookId: string | null; kept: KeptPaper | null; xmlFileId: string | null; pdfFileId: string | null } | null> {
  const invoice = await readInvoice(db, invoiceId)
  if (!invoice) return null
  const standIn = invoice.status === 'DRAFT' ? shown.draftAs : undefined
  if (!standIn && (invoice.status === 'DRAFT' || invoice.number === null || invoice.issueDate === null || invoice.seller === null)) throw new InvalidStateError('The invoice is a draft: its files are made when it is issued.', 'La fattura è una bozza: i suoi file nascono quando parte.')
  const lines = await readLines(db, invoice.id)
  const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
  const ddts = ddtIds.length > 0 ? await db.ddt.findMany({ where: { id: { in: ddtIds } }, select: { id: true, number: true, documentDate: true }, orderBy: [{ documentDate: 'asc' }, { number: 'asc' }] }) : []
  const depositIds = [...new Set(lines.flatMap((line) => (line.depositInvoiceId ? [line.depositInvoiceId] : [])))]
  const deposits = depositIds.length > 0 ? await db.invoice.findMany({ where: { id: { in: depositIds } }, select: { id: true, number: true, issueDate: true } }) : []
  const order = invoice.salesOrderId ? await db.salesOrder.findUnique({ where: { id: invoice.salesOrderId }, select: { customerRef: true, customerSeq: true, orderDate: true } }) : null
  const orderRef = order ? customerOrderRefOf(order) : null
  const credits = invoice.creditOfId ? await db.invoice.findUnique({ where: { id: invoice.creditOfId }, select: { number: true, issueDate: true } }) : null
  // B-W2b-396 (FIN-063): the invoice's language (its own; an older invoice's is its customer's), its rate kept at the issue.
  const printed = (await languageAndRateOf(db, invoice.id))!
  const day = (value: Date): string => value.toISOString().slice(0, 10)
  const paperLanguage = shown.language ?? paperLanguageOf(printed.language)
  // B-W2b-374 (XF3:03): the options of the order lines billed, printed on the copy in its language (never in the XML).
  const options = await orderLinesPrinted(db, lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])), paperLanguage)
  const billTo = invoice.billTo as unknown as BillTo
  // A draft of a customer without tax details names no buyer yet.
  if (!billTo.address) throw new InvalidStateError('The invoice names no buyer yet: its paper waits for the customer\'s tax details.', 'Sulla fattura non c’è ancora il cliente: la carta aspetta i suoi numeri fiscali.')
  // A company outside Italy: as the invoice was issued; a draft, as the company is now.
  const abroad = invoice.seller ? isAbroadSeller(invoice.seller) : (await sellerAbroadOf(db, invoice.companyId)) !== null
  const paper = await paperFactsOf(db, invoice.id, lines, seatOf(billTo), abroad)
  const { documentLookId, paperKept } = (await db.invoice.findUnique({ where: { id: invoice.id }, select: { documentLookId: true, paperKept: true } }))!
  const kept = keptPaperOf(paperKept)
  const said = await paperSaid(db, invoice, kept, paperLanguage, { deliverTo: paper.deliverTo, sent: paper.sent })
  const keys = lineKeysOf(lines)
  const storedLines: StoredLine[] = lines.map((line, index) => {
    // As the paper said it on its day (paper-kept.ts); a line written since, or an invoice from before that was kept, as it is now.
    const was = kept?.lines.find((entry) => entry.key === keys[index])
    const ddt = ddts.find((entry) => entry.id === line.ddtId)
    const deposit = deposits.find((entry) => entry.id === line.depositInvoiceId)
    return {
      ...storedLineOf(line),
      ddtNumber: ddt?.number ?? null,
      deposit: deposit && deposit.number && deposit.issueDate ? { number: deposit.number, issueDate: day(deposit.issueDate) } : null,
      options: was ? was.options[paperLanguage] : line.salesOrderLineId ? (options.get(line.salesOrderLineId) ?? null) : null,
      paper: { ...paper.lines[index]!, ...(was ? { colour: was.colour, hsCode: was.hsCode, ddtNumber: was.ddtNumber, orderNumber: was.orderNumber, counts: was.counts } : {}) },
    }
  })
  // The total in euro beside another currency is an Italian invoice's.
  const rate = !abroad && printed.exchangeRate && printed.rateDate ? { exchangeRate: printed.exchangeRate, rateDate: printed.rateDate } : null
  const issued: IssuedInvoice = {
    id: invoice.id,
    docType: invoice.docType,
    number: standIn?.number ?? invoice.number!,
    issueDate: standIn?.issueDate ?? day(invoice.issueDate!),
    currency: invoice.currency,
    priceBasis: invoice.priceBasis,
    seller: invoice.seller as unknown as InvoiceSeller,
    billTo,
    lines: storedLines,
    netTotal: invoice.netTotal,
    vatTotal: invoice.vatTotal,
    grossTotal: invoice.grossTotal,
    vatSummary: invoice.vatSummary as unknown as IssuedInvoice['vatSummary'],
    stampDutyAmount: invoice.stampDutyAmount,
    causale: printedCausale(invoice.causale, invoice, rate, printed.language),
    // The paper alone: its own language, the terms in words and the account they ask to pay to (the XML takes none of it).
    paperCausale: printedCausale(invoice.causale, invoice, rate, paperLanguage),
    ...said,
    // Kept at the issue; a draft shows what is paid now.
    paidBefore: kept ? paidBeforeKept(kept) : standIn ? await paidBeforeOf(db, invoice, lines) : undefined,
    purchaseOrders: purchaseOrdersOf(invoice.documentRefs),
    // B-OP-033 (order page N5): beside its lines' Nexus DDTs, the paper DDTs it cites (goods recorded as made elsewhere).
    ddts: citedDdts(ddts.map((ddt) => ({ number: ddt.number, date: day(ddt.documentDate) })), invoice.documentRefs),
    credits: credits && credits.number && credits.issueDate ? { number: credits.number, issueDate: day(credits.issueDate) } : await depthRelatedOf(db, invoice),
    salesOrder: order && orderRef ? { number: orderRef, date: day(order.orderDate) } : null,
    paymentTerms: paymentTermsOf(invoice.paymentTerms),
    // B-W2b-392: the declaration of intent printed on its N3.5 lines.
    declarationOfIntent: await printedDeclarationOf(db, invoice.id),
  }
  return { issued, companyId: invoice.companyId, language: printed.language, lookId: documentLookId, kept, xmlFileId: invoice.xmlFileId, pdfFileId: invoice.pdfFileId }
}

/**
 * Makes and names the issued invoice's XML and PDF when they are missing (b + c). The caller is an office session that
 * may issue it, or the worker's system context. Returns the two file ids.
 */
export async function makeInvoiceFiles(runtime: FilesRuntime, caller: CommandCaller, invoiceId: string, causationId?: string): Promise<{ xmlFileId: string | null; pdfFileId: string }> {
  const found = await caller.withClient((client) => issuedInvoiceOf(client, invoiceId))
  if (!found) throw new NotFoundError('Invoice not found.')
  // A company outside Italy has no e-invoice: its PDF is the invoice.
  const abroad = isAbroadSeller(found.issued.seller)
  if ((found.xmlFileId || abroad) && found.pdfFileId) return { xmlFileId: found.xmlFileId, pdfFileId: found.pdfFileId }
  const { issued, companyId } = found
  const doc = abroad ? null : buildFatturaPa(fatturaPaInputOf(issued))
  if (doc && doc.totals.total.toFixed(2) !== fromMinorUnits(issued.grossTotal, issued.currency).toFixed(2)) {
    throw new ApiError('internal_error', `The XML of invoice ${issued.number} does not total what the invoice says; its files are not made.`)
  }
  const language = paperLanguageOf(found.language)
  // The look it was issued with and the company of that day, also when its files are made later (paper-kept.ts).
  const company = await companyLegalOf(caller, companyId, dressAsIssued({ ...found, seller: issued.seller }))
  const composed = composeDocument({ ...invoiceCopyOf(issued, language), company, sample: false })
  const pdf = await renderDocumentPdf(composed)
  const base = { companyId, recordType: 'Invoice', recordId: issued.id, kind: 'FISCAL_ARCHIVE' as const, priced: true /* B-CP-015: the FatturaPA XML and the invoice copy show prices */ }
  const xmlFile: PreparedGeneratedFile | null = found.xmlFileId || !doc ? null : await putGeneratedFile(runtime, caller, { ...base, originalName: doc.fileName, contentType: 'application/xml', body: Buffer.from(doc.xml, 'utf8') })
  const pdfFile: PreparedGeneratedFile | null = found.pdfFileId ? null : await putGeneratedFile(runtime, caller, { ...base, originalName: documentFileName(composed), contentType: 'application/pdf', body: pdf })
  // ---- B-W2b-GB02 (G153; B-W1-06's race: the worker's first try failed with StaleVersionError beside "Issue and send"):
  // naming the files edits none of the invoice's own fields, so this command does not compare-and-set the invoice's version
  // (a record guard would bump it and refuse when a send bumped it first). It takes the invoice row's lock instead: a
  // racing write is waited for, then the files are named once on the row as it is then (two runs at once: the second
  // finds them named).
  const { result } = await command(
    caller,
    { name: 'invoices.attachFiles', input: { invoiceId, xml: xmlFile?.sha256 ?? null, pdf: pdfFile?.sha256 ?? null }, ...(causationId ? { causationId } : {}) },
    async (tools) => {
      await tools.tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`
      // ---- end B-W2b-GB02
      const current = (await readInvoice(tools.tx, invoiceId))!
      const details = { documentType: issued.docType, number: issued.number }
      const xmlFileId = current.xmlFileId ?? (xmlFile ? (await recordGeneratedFile(tools, xmlFile, { details: { ...details, file: 'FatturaPA XML' } })).id : null)
      const pdfFileId = current.pdfFileId ?? (pdfFile ? (await recordGeneratedFile(tools, pdfFile, { details: { ...details, file: abroad ? 'invoice' : 'courtesy copy', layout: composed.layout } })).id : null)
      if ((!xmlFileId && !abroad) || !pdfFileId) throw new ApiError('internal_error', 'An invoice file was not made.')
      if (xmlFileId !== current.xmlFileId || pdfFileId !== current.pdfFileId) {
        await tools.tx.invoice.update({ where: { id: invoiceId }, data: { xmlFileId, pdfFileId }, select: { id: true } })
        tools.emit({ type: 'invoice.files_attached', subject: invoiceId, companyId, payload: { invoiceId, xmlFileId, pdfFileId, partyId: current.buyerPartyId /* B-SA-004 */ } })
      }
      tools.audit({ recordType: 'Invoice', recordId: invoiceId, companyId, before: { xmlFileId: current.xmlFileId, pdfFileId: current.pdfFileId }, after: { xmlFileId, pdfFileId, fileName: doc?.fileName ?? documentFileName(composed) } })
      return { xmlFileId, pdfFileId }
    },
  )
  return result
}

/** invoices.issue: makes the files of an issued invoice whose XML or PDF is missing ("Make the files"). Idempotent. */
export async function makeFilesRoute(files: FilesRuntime, caller: CommandCaller, invoiceId: string): Promise<{ invoice: InvoiceDetail }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_ISSUE)
  if (invoice.status === 'DRAFT') throw new InvalidStateError('The invoice is a draft: its files are made when it is issued.', 'La fattura è una bozza: i suoi file nascono quando parte.')
  await makeInvoiceFiles(files, caller, invoice.id)
  return { invoice: await caller.withClient(async (client) => invoiceDetail(client, (await readInvoice(client, invoice.id))!)) }
}

/**
 * The worker's invoicing.files handler: on invoice.issued, makes the files the issuing request could not (a store that
 * did not answer, a crash between the steps), as the event's tenant's system caller. Does nothing when they exist; a
 * failure throws, so the queue tries again with backoff. Listed in background.ts HANDLERS.
 */
export function invoiceFilesHandler(options: { readonly files?: () => FilesRuntime } = {}): EventHandler {
  return defineHandler({
    name: 'invoicing.files',
    events: ['invoice.issued'],
    attempts: 10,
    async handle(event, { caller }) {
      const { invoiceId } = event.payload as { invoiceId: string }
      await makeInvoiceFiles((options.files ?? processFiles)(), caller, invoiceId, event.eventId)
    },
  })
}

