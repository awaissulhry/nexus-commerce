import type { Prisma } from '@nexus/factory-db'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { ownWordKeys } from '@nexus/factory-domain/documents/look/papers'
import { paperDdtsOf, PAPER_DDT_REF } from '@nexus/factory-domain/invoicing/fatturapa/build'
import { draftDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { planDeductions } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import { computeInvoiceTotals } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { treatmentKey } from '@nexus/factory-domain/tax/vat-treatment'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { depositInvoicesFirst } from '../../payments/deposit-invoice'
import { insertDraft, onDraft, refreshDraft, storedPrepared, type PreparedLine } from '../drafts'
import { paperWordsOf } from '../paper-facts'
import { invoiceDetail, officeInvoice, readInvoice, type InvoiceDetail, type InvoiceRow } from '../store'
import { storedSourceOf } from '../terms'
import { COLLECTIVE_CAUSALE } from './draft'
import { lockInvoicing } from './locks'
import { depositInvoicesOf, orderPrices, readDdts, type DdtRow } from './store'
import { companyDay } from '../../../core/zones'

/**
 * POST /invoicing/invoices/:invoiceId/normal-now (invoices.manage): the way out of a collective draft (TD24) whose 15th has passed. The law lets
 * nobody issue it any more, and a draft a customs paper names cannot be deleted either. The same draft becomes an ordinary invoice of
 * today (TD01); it goes late, and the adviser has to know. An ordinary invoice is for one delivery: with several, this draft keeps one (the one
 * its customs paper is about, else the first), and each other delivery gets a draft of its own in the same command.
 *
 * What stands on the draft is moved, never made again: a price, a quantity or words a person typed go along with their line. A line that names no
 * delivery stays on this draft, and the answer names it (`stayed`). The deposits are taken off again, each once. Nothing gets a number
 * here. Goods that left with a delivery note on paper name none of ours: that draft becomes an ordinary one as it is. A collective draft that is
 * still in time stays what it is.
 */
export async function normalInvoiceNow(caller: CommandCaller, invoiceId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail; others: string[]; stayed: string[] }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  return onDraft(caller, invoice, { name: 'invoices.normalNow', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    const { tx } = tools
    if (current.docType !== 'TD24') throw new ConflictError('This draft is no collective invoice.', 'Questa bozza non è una fattura riepilogativa.')
    const lines = await storedPrepared(tx, current.id)
    const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
    await lockInvoicing(tx, tools.context, 'ddt', ddtIds)
    const ddts = [...(await readDdts(tx, { id: { in: ddtIds } }))].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, undefined, { numeric: true }))
    const paper = paperDdtsOf(current.documentRefs)
    if (ddts.length === 0 && paper.length === 0) throw new NotFoundError('This draft names no delivery note.')
    const deadline = draftDeadline('TD24', [...ddts, ...paper], await companyDay(tools.tx, invoice.companyId, tools.now))
    if (deadline?.state !== 'LATE') throw new ConflictError(`This collective invoice is still in time: it goes by ${deadline?.dueBy ?? 'its day'}.`, deadline?.dueBy ? `Questa fattura riepilogativa è ancora in tempo: parte entro il ${deadline?.dueBy ?? 'its day'}.` : 'Questa fattura riepilogativa è ancora in tempo.')

    const kept = await keptOf(tools, current, lines, ddts)
    const others = ddts.filter((ddt) => !kept.includes(ddt))
    const causale = current.causale === COLLECTIVE_CAUSALE ? null : current.causale
    await tx.invoice.update({ where: { id: current.id }, data: { docType: 'TD01', causale }, select: { id: true } })
    // The stamp duty is decided again for each draft.
    const free = lines.filter((line) => !line.depositInvoiceId && line.ddtId === null && line.chargeKind !== 'STAMP_DUTY')
    const made = others.length > 0 ? await divide(tools, { ...current, docType: 'TD01', causale }, lines, kept, others) : []
    tools.audit({
      recordType: 'Invoice',
      recordId: current.id,
      companyId: current.companyId,
      before: { docType: 'TD24', ddts: [...ddts, ...paper].map((ddt) => ddt.number), dueBy: deadline.dueBy },
      after: { docType: 'TD01', ddts: (ddts.length > 0 ? kept : paper).map((ddt) => ddt.number), late: true, others: made },
    })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: 'TD01', created: false, partyId: current.buyerPartyId } })
    return { invoice: await invoiceDetail(tx, (await readInvoice(tx, current.id))!), others: made, stayed: made.length > 0 ? free.map((line) => line.core.description) : [] }
  })
}

const netOf = (current: InvoiceRow, lines: readonly PreparedLine[]): number => (lines.length === 0 ? 0 : computeInvoiceTotals(lines.map((line) => line.core), current.priceBasis, current.currency).lines.reduce((sum, line) => sum + line.netAmount, 0))

/** The delivery this draft keeps: the one its customs paper names, else the first; when what names no delivery takes money off, the greatest one. */
async function keptOf(tools: CommandTools, current: InvoiceRow, lines: readonly PreparedLine[], ddts: readonly DdtRow[]): Promise<DdtRow[]> {
  const customs = await tools.tx.customsDeclaration.findMany({ where: { invoiceId: current.id }, select: { shipmentId: true } })
  const named = ddts.filter((ddt) => customs.some((paper) => paper.shipmentId === ddt.shipmentId))
  if (named.length > 0 || ddts.length === 0) return named
  if (netOf(current, lines.filter((line) => !line.depositInvoiceId && line.ddtId === null)) >= 0) return [ddts[0]!]
  const worth = new Map(ddts.map((ddt) => [ddt.id, netOf(current, lines.filter((line) => line.ddtId === ddt.id))]))
  return [[...ddts].sort((a, b) => worth.get(b.id)! - worth.get(a.id)!)[0]!]
}

interface Written {
  readonly documentLookId: string | null
  readonly paperWords: unknown
  readonly language: string | null
}

/** Moves the lines of the other deliveries to drafts of their own, with all a person wrote on this one; answers the new drafts. */
async function divide(tools: CommandTools, current: InvoiceRow, lines: readonly PreparedLine[], kept: readonly DdtRow[], others: readonly DdtRow[]): Promise<string[]> {
  const { tx } = tools
  const written = await tx.invoice.findUniqueOrThrow({ where: { id: current.id }, select: { documentLookId: true, paperWords: true, language: true } })
  const own = lines.filter((line) => !line.depositInvoiceId)
  const prices = await orderPrices(tx, own.flatMap((line) => (line.core.kind === 'GOODS' && line.salesOrderLineId ? [line.salesOrderLineId] : [])))
  const scope = { companyId: current.companyId, partyId: current.buyerPartyId }
  await depositInvoicesFirst(tools, scope, [...new Set([...prices.values()].map((price) => price.orderId))])
  const ids = new Set(kept.map((ddt) => ddt.id))
  const keptLines = own.filter((line) => line.ddtId === null || ids.has(line.ddtId))

  // This draft first: the goods of the others are free then.
  const mine = await partOf(tools, current, keptLines, prices, current.id)
  const refs = refsFor(current.documentRefs, prices, mine.orderIds, true)
  await tx.invoice.update({ where: { id: current.id }, data: { salesOrderId: mine.orderIds.length === 1 ? mine.orderIds[0]! : null, ...(refs ? { documentRefs: refs } : {}) }, select: { id: true } })
  await refreshDraft(tools, current, mine.lines, current.priceBasis, storedSourceOf(current.paymentTerms))
  await keepWords(tools, current.id, written, lines, mine.lines)

  const made: string[] = []
  for (const ddt of others) {
    const part = await partOf(tools, current, own.filter((line) => line.ddtId === ddt.id), prices, null)
    const id = newId()
    await insertDraft(
      tools,
      {
        id,
        companyId: current.companyId,
        buyerPartyId: current.buyerPartyId,
        docType: 'TD01',
        priceBasis: current.priceBasis,
        currency: current.currency,
        salesOrderId: part.orderIds.length === 1 ? part.orderIds[0]! : null,
        depositRequestId: null,
        causale: current.causale,
        documentRefs: refsFor(current.documentRefs, prices, part.orderIds, false),
        payment: null,
        termsSource: storedSourceOf(current.paymentTerms),
        internalNote: current.internalNote,
      },
      part.lines,
    )
    await keepWords(tools, id, written, lines, part.lines)
    made.push(id)
  }
  return made
}

type Prices = Awaited<ReturnType<typeof orderPrices>>

/** These lines, and the deposits of their orders taken off what is left of them. */
async function partOf(tools: CommandTools, current: InvoiceRow, lines: readonly PreparedLine[], prices: Prices, except: string | null): Promise<{ readonly lines: PreparedLine[]; readonly orderIds: string[] }> {
  const goods = lines.filter((line) => line.core.kind === 'GOODS')
  const orderIds = [...new Set(goods.flatMap((line) => (line.salesOrderLineId && prices.has(line.salesOrderLineId) ? [prices.get(line.salesOrderLineId)!.orderId] : [])))]
  const net = new Map<string, number>()
  if (goods.length > 0) {
    const totals = computeInvoiceTotals(goods.map((line) => line.core), current.priceBasis, current.currency)
    goods.forEach((line, index) => net.set(treatmentKey(line.core.vat), (net.get(treatmentKey(line.core.vat)) ?? 0) + totals.lines[index]!.netAmount))
  }
  const deposits = await depositInvoicesOf(tools.tx, { orderIds }, { deductions: 'all', except })
  const deductions = planDeductions(deposits.filter((deposit) => deposit.companyId === current.companyId), net, current.currency)
  return { lines: [...lines, ...deductions.lines.map((line) => ({ core: line.core, salesOrderLineId: null, size: null, ddtId: null, depositInvoiceId: line.depositInvoiceId }))], orderIds }
}

/** The references of the draft for a part of it: what a person wrote stays on every part; a customer's number of an order goes with its goods. */
function refsFor(stored: unknown, prices: Prices, orderIds: readonly string[], keepsPaper: boolean): Prisma.InputJsonValue | null {
  if (!Array.isArray(stored)) return null
  const refOf = (price: { readonly customerRef: string | null }): string[] => (price.customerRef ? [price.customerRef.trim().slice(0, 20)] : [])
  const all = new Set([...prices.values()].flatMap(refOf))
  const here = new Set([...prices.values()].filter((price) => orderIds.includes(price.orderId)).flatMap(refOf))
  const left = stored.filter((ref: { kind?: unknown; number?: unknown } | null) => (ref?.kind === PAPER_DDT_REF ? keepsPaper : typeof ref?.number !== 'string' || !all.has(ref.number) || here.has(ref.number)))
  return left.length > 0 ? (left as Prisma.InputJsonValue) : null
}

const keysOf = (lines: readonly PreparedLine[]): string[] => ownWordKeys(lines.map((line) => ({ code: line.core.itemCode ?? null, description: line.core.description, size: line.size })))

/** The language, the look of the paper and the words a person wrote on it, each word at its own line. */
async function keepWords(tools: CommandTools, invoiceId: string, written: Written, before: readonly PreparedLine[], after: readonly PreparedLine[]): Promise<void> {
  const [old, now] = [keysOf(before), keysOf(after)]
  const place = new Map(after.flatMap((line, index) => (before.includes(line) ? [[old[before.indexOf(line)]!, now[index]!] as const] : [])))
  const words = Object.fromEntries(
    Object.entries(paperWordsOf(written.paperWords)).flatMap(([column, perLine]) => {
      const here = Object.fromEntries(Object.entries(perLine).flatMap(([key, text]) => (place.has(key) ? [[place.get(key)!, text]] : old.includes(key) ? [] : [[key, text]])))
      return Object.keys(here).length > 0 ? [[column, here]] : []
    }),
  )
  await tools.tx.invoice.update({ where: { id: invoiceId }, data: { language: written.language as never, documentLookId: written.documentLookId, ...(written.paperWords === null ? {} : { paperWords: words as Prisma.InputJsonValue }) }, select: { id: true } })
}
