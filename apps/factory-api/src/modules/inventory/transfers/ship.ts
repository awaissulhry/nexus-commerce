import { said, inWords } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Prisma } from '@nexus/factory-db'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { ShipAnswer, ShipBody, TransferView } from '@nexus/factory-domain/inventory/transfers/contracts'
import { DEFAULT_APPEARANCE } from '@nexus/factory-domain/inventory/transfers/ddt'
import { problem, quantityOut, shipProblems, typedQuantity, type TransferProblem, type TransferStatus } from '@nexus/factory-domain/inventory/transfers/rules'
import { INVENTORY_TRANSFERS_MANAGE } from '@nexus/factory-domain/inventory/transfers/permissions'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { companyLegalOf } from '../../../platform/documents/documents'
import type { FilesRuntime } from '../../../platform/files/service'
import { dayInSeries } from '../../shipping/ddt/store'
import { printTransferDdt, transferDdtFactsOf, transferDdtProblems } from '../../shipping/ddt/transfer'
import { wholeAnywhereContextOf } from '../ledger/access'
import { InsufficientStockError, postMoves, type MoveDraft } from '../ledger/post-moves'
import { leavingBackInCommand } from './back'
import { balancesAt, dayOf, decOf, invalid, keyText, LINE_SELECT, mustManage, refuse, toDay, visibleTransfer, type LineRowData, type Reader, type TransferRowData } from './store'
import { heldAtPlaces, transferChanged, transferNumberOf, transferRecord } from './transfers'
import { siteZone } from '../../../core/zones'

/**
 * Ship a transfer (B-W2b-326; SCM-219, SCM-220; design warehouse.transfers pop-up "Ship transfer": "posts moves to the
 * in-transit location; issues the DDT number (never reused)"). inventory.transfers.manage at the sending site; office only.
 *
 * Before the command: the draft's lines, each with its place and the stock it takes; the DDT's fields (a carrier named for
 * CARRIER, words for OTHER, an expected day not before today); the DDT's layout (composeDocument's check: the companies'
 * legal data and the recipient's address), so a refusal takes no number. ONE command on the transfer's version: a TRANSFER
 * per line from its pick place onto the transit place naming the line (postMoves; never below zero: 409), each line's
 * shippedQuantity, the DDT's number from the sending company's DDT series (allocateNumber: gapless, never reused, a
 * rollback takes none), the header SHIPPED with the whole DDT (shipOn = today), its audit row and
 * inventory.transfer_changed. After the commit: the PDF (shipping/ddt/transfer.ts), whose failure leaves it shipped.
 *
 * THE PAPER FIRST (prepareTransfer): the same checks, the same number, but nothing leaves: the transfer keeps its lines and its paper as they
 * are from then on, the start of the transport stays open on the paper (the driver writes it), and it leaves later by one press without a
 * number: here (leaveTransfer), or on the warehouse's phone (../warehouse-phone/transfers), both through leaveInCommand.
 */

const carrierProblems = (body: ShipBody) => {
  const fields: { path: string; message: string }[] = []
  if (body.transportBy === 'CARRIER' && !body.carrierName?.trim()) fields.push({ path: 'carrierName', ...inWords('Name the carrier that carries the goods.', 'Indica il vettore che porta la merce.') })
  if ((body.reason ?? 'TRANSFER') === 'OTHER' && !body.reasonText?.trim()) fields.push({ path: 'reasonText', ...inWords('Say the reason in words.', 'Scrivi il motivo a parole.') })
  const weight = typedQuantity(body.grossWeightKg)
  if (!weight) fields.push({ path: 'grossWeightKg', ...inWords('The gross weight in kilograms, above 0.', 'Il peso lordo in chilogrammi, maggiore di 0.') })
  return fields
}

/** Goods put on hold since they were written on the transfer stay. */
async function refuseHeld(client: Parameters<typeof heldAtPlaces>[0], row: { readonly fromLocationId: string | null }, lines: readonly { readonly seq: number; readonly fromLocationId: string | null; readonly lotId: string | null; readonly hideId: string | null }[]): Promise<void> {
  const held = await heldAtPlaces(client, lines.map((line) => ({ locationId: (line.fromLocationId ?? row.fromLocationId)!, lotId: line.lotId, hideId: line.hideId })))
  if (held.size > 0) refuse(lines.flatMap((line, index) => (held.has(index) ? [problem('LOT_NOT_SENT', said(`Line ${line.seq} is on hold: Quality releases it before it travels.`, `La riga ${line.seq} è bloccata: prima di partire la Qualità la rilascia.`))] : [])))
}

type Drafted = Awaited<ReturnType<typeof draftToSend>>

/** What both ways check before anything is written: the lines with their stock, nothing on hold, the DDT's own fields and its layout. */
async function draftToSend(caller: CommandCaller, context: OfficeContext, transferId: string, body: ShipBody, leavesNow: boolean) {
  const language: DocumentLanguage = body.language ?? 'it'
  const now = new Date()
  const checked = await caller.withClient(async (client) => {
    const row = await visibleTransfer(client, context, transferId)
    // Its note is dated on the clock of the site it leaves, as every delivery note.
    const day = businessDate(now, await siteZone(client, row.fromSiteId))
    mustManage(context, row, 'from')
    if (row.status === 'DRAFT' && row.preparedAt) refuse([problem('PAPER_MADE')])
    invalid(carrierProblems(body))
    const expectedOn = body.expectedOn !== undefined ? body.expectedOn : dayOf(row.expectedOn)
    if (expectedOn && expectedOn < day) invalid([{ path: 'expectedOn', ...inWords('The day it is expected is today or later.', 'Il giorno in cui è atteso è oggi o dopo.') }])
    const lines = await linesToLeave(client, row)
    const settings = await client.shippingSettings.findFirst({ where: { siteId: row.fromSiteId }, select: { defaultGoodsAppearance: true } })
    const appearance = body.appearance?.trim() || settings?.defaultGoodsAppearance?.trim() || DEFAULT_APPEARANCE[language]
    const carrier = body.transportBy === 'CARRIER' && body.carrierName ? { name: body.carrierName.trim(), vatNumber: body.carrierVatNumber?.trim() || null } : null
    const draft = { reason: body.reason ?? 'TRANSFER', reasonText: body.reasonText?.trim() || null, transportBy: body.transportBy, carrier, appearance, packages: body.packages, grossWeightKg: quantityOut(typedQuantity(body.grossWeightKg)!), language, date: day, startAt: leavesNow ? now.toISOString() : null } as const
    const facts = await transferDdtFactsOf(client, transferId, language, draft)
    return { row, lines, draft, facts, expectedOn, day }
  })
  // The DDT's layout, before a number is taken.
  const company = await companyLegalOf(caller, checked.row.companyId)
  const layout = transferDdtProblems(checked.facts, company)
  if (layout.length > 0) refuse(layout.map((issue): TransferProblem => problem('DDT_NOT_PRINTABLE', `${issue.message} (${issue.path})`)))
  return { ...checked, language }
}

/** The lines as they stand, each with its place and the stock it takes, none on hold; else refused in words. */
export async function linesToLeave(client: Reader, row: TransferRowData): Promise<LineRowData[]> {
  const lines = await client.transferLine.findMany({ where: { transferId: row.id }, select: LINE_SELECT, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const balances = lines.length > 0 ? await balancesAt(client, row.fromSiteId, { itemId: { in: [...new Set(lines.map((line) => line.itemId))] } }) : new Map()
  refuse(
    shipProblems(
      row.status as TransferStatus,
      lines.map((line) => {
        const place = line.fromLocationId ?? row.fromLocationId
        return {
          seq: line.seq,
          pickPlaceId: place,
          quantity: decOf(line.baseQuantity),
          available: place ? (balances.get(keyText({ locationId: place, itemId: line.itemId, itemColourId: line.itemColourId, lotId: line.lotId, hideId: line.hideId })) ?? decOf(null)) : decOf(null),
          hide: line.hideId !== null,
        }
      }),
    ),
  )
  // Put on hold since it was written on the transfer: it stays.
  await refuseHeld(client, row, lines)
  return lines
}

/** The transfer's row, taken for this command: one press at a time; still the draft that was checked, line by line. */
async function stillThatDraft(tools: CommandTools, row: TransferRowData, lines: readonly LineRowData[], paper: boolean): Promise<void> {
  await tools.tx.$queryRaw`SELECT 1 FROM "TransferOrder" WHERE "id" = ${row.id}::uuid FOR UPDATE`
  const current = await tools.tx.transferOrder.findUniqueOrThrow({ where: { id: row.id }, select: { status: true, preparedAt: true } })
  if (current.status !== 'DRAFT') refuse([problem('NOT_DRAFT')])
  if ((current.preparedAt !== null) !== paper) refuse([problem(paper ? 'NO_PAPER' : 'PAPER_MADE')])
  const now = await tools.tx.transferLine.findMany({ where: { transferId: row.id }, select: { id: true, version: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  if (now.length !== lines.length || now.some((line, index) => line.id !== lines[index]!.id || line.version !== lines[index]!.version)) refuse([problem('NOT_DRAFT', said('Its lines changed meanwhile: read the transfer again.', 'Intanto le sue righe sono cambiate: rileggi il trasferimento.'))])
}

/** Its goods go onto the transit place, a move for each line, and each line says what left. The key: one leaving; after one taken back, the next. */
async function goodsLeave(tools: CommandTools, row: TransferRowData, lines: readonly LineRowData[], key: string): Promise<void> {
  const drafts: MoveDraft[] = lines.map((line) => ({
    siteId: row.fromSiteId,
    reason: 'TRANSFER',
    itemId: line.itemId,
    itemColourId: line.itemColourId,
    lotId: line.lotId,
    hideId: line.hideId,
    fromLocationId: line.fromLocationId ?? row.fromLocationId,
    toLocationId: row.transitLocationId,
    quantity: line.baseQuantity.toString(),
    uom: line.uom,
    baseQuantity: line.baseQuantity.toString(),
    transferLineId: line.id,
    reference: row.number,
  }))
  try {
    await postMoves(tools, drafts, { key, issuePath: (index) => `lines/${index}` })
  } catch (error) {
    if (error instanceof InsufficientStockError) refuse([problem('NOT_ENOUGH_STOCK', error.message)])
    throw error
  }
  // And once more with the stock locked: Quality may have put it on hold while this was asked.
  await refuseHeld(tools.tx, row, lines)
  for (const line of lines) await tools.tx.transferLine.update({ where: { id: line.id }, data: { shippedQuantity: line.baseQuantity }, select: { id: true } })
}

/** The DDT with its number, as the row keeps it: the same whether it leaves now or later. */
async function paperOf(tools: CommandTools, checked: Drafted, body: ShipBody) {
  const { row, draft } = checked
  const number = await transferNumberOf(tools, row.companyId, 'DDT', { type: 'TransferOrder', id: row.id, date: await dayInSeries(tools.tx, row.companyId, checked.day) })
  const data = {
    expectedOn: checked.expectedOn ? toDay(checked.expectedOn) : null,
    ddtNumberSeriesId: number.seriesId,
    ddtNumber: number.formatted,
    ddtDate: toDay(number.documentDate),
    ddtReason: draft.reason,
    ddtReasonText: draft.reasonText,
    transportBy: draft.transportBy,
    ...(draft.carrier ? { carrier: draft.carrier as Prisma.InputJsonValue } : {}),
    packages: draft.packages,
    grossWeightKg: draft.grossWeightKg,
    appearance: draft.appearance,
    ...(body.trackingRef !== undefined ? { trackingRef: body.trackingRef?.trim() || null } : {}),
    ...(body.trackingUrl !== undefined ? { trackingUrl: body.trackingUrl?.trim() || null } : {}),
  } satisfies Prisma.TransferOrderUncheckedUpdateInput
  const said = { ddtNumber: number.formatted, ddtDate: number.documentDate, ddtReason: draft.reason, transportBy: draft.transportBy, carrier: draft.carrier?.name ?? null, packages: draft.packages, grossWeightKg: draft.grossWeightKg, appearance: draft.appearance }
  return { number: number.formatted, data, said }
}
const linesSaid = (lines: readonly LineRowData[]) => lines.map((line) => ({ lineId: line.id, shipped: quantityOut(decOf(line.baseQuantity)) }))

/** inventory.transfers.manage at the sending site: its paper and its leaving in one press. */
export async function shipTransfer(files: FilesRuntime, caller: CommandCaller, transferId: string, body: ShipBody, idempotencyKey?: string, onPdfError?: (error: unknown) => void): Promise<ShipAnswer> {
  const context = wholeAnywhereContextOf(caller, INVENTORY_TRANSFERS_MANAGE) // FR-1f: visibleTransfer and mustManage ask at its ends
  const checked = await draftToSend(caller, context, transferId, body, true)
  const { row, lines } = checked
  await command(caller, { name: 'inventory.transfers.ship', idempotencyKey, input: { transferId, ...body }, record: { type: 'TransferOrder', id: transferId, expectedVersion: body.version } }, async (tools) => {
    await stillThatDraft(tools, row, lines, false)
    // Without a paper before, a transfer leaves once: its moves' keys are its own.
    await goodsLeave(tools, row, lines, `inventory.transfers.ship:${transferId}`)
    const paper = await paperOf(tools, checked, body)
    await tools.tx.transferOrder.update({ where: { id: transferId }, data: { ...paper.data, status: 'SHIPPED', shipOn: toDay(checked.day), shippedAt: tools.now, shippedById: context.actorId }, select: { id: true } })
    tools.audit({ recordType: 'TransferOrder', recordId: transferId, companyId: row.companyId, siteId: row.fromSiteId, before: { status: 'DRAFT' }, after: { status: 'SHIPPED', ...paper.said, lines: linesSaid(lines) } })
    transferChanged(tools, row, 'SHIPPED', 'SHIPPED', 'DRAFT', { ddtNumber: paper.number })
    return { id: transferId, ddtNumber: paper.number }
  })
  const printed = await printTransferDdt(files, caller, transferId, { language: checked.language, safe: true, onError: onPdfError })
  return { transfer: await transferRecord(caller, transferId), fileId: printed.fileId, pdfProblem: printed.pdfProblem }
}

/** inventory.transfers.manage at the sending site: its paper, before it leaves. */
export async function prepareTransfer(files: FilesRuntime, caller: CommandCaller, transferId: string, body: ShipBody, idempotencyKey?: string, onPdfError?: (error: unknown) => void): Promise<ShipAnswer> {
  const context = wholeAnywhereContextOf(caller, INVENTORY_TRANSFERS_MANAGE)
  const checked = await draftToSend(caller, context, transferId, body, false)
  const { row, lines } = checked
  await command(caller, { name: 'inventory.transfers.prepare', idempotencyKey, input: { transferId, ...body }, record: { type: 'TransferOrder', id: transferId, expectedVersion: body.version } }, async (tools) => {
    await stillThatDraft(tools, row, lines, false)
    const paper = await paperOf(tools, checked, body)
    await tools.tx.transferOrder.update({ where: { id: transferId }, data: { ...paper.data, preparedAt: tools.now, preparedById: context.actorId }, select: { id: true } })
    tools.audit({ recordType: 'TransferOrder', recordId: transferId, companyId: row.companyId, siteId: row.fromSiteId, before: { paper: false }, after: { paper: true, ...paper.said, lines: linesSaid(lines) } })
    transferChanged(tools, row, 'PREPARED', 'DRAFT', 'DRAFT', { ddtNumber: paper.number })
    return { id: transferId, ddtNumber: paper.number }
  })
  const printed = await printTransferDdt(files, caller, transferId, { language: checked.language, safe: true, onError: onPdfError })
  return { transfer: await transferRecord(caller, transferId), fileId: printed.fileId, pdfProblem: printed.pdfProblem }
}

/** It leaves with the paper made before, inside the caller's command: no number, no word of the paper. `by`: an office person or a worker. */
export async function leaveInCommand(tools: CommandTools, row: TransferRowData, by: { readonly id: string; readonly from: 'OFFICE' | 'FLOOR'; readonly deviceId?: string | null }): Promise<void> {
  const lines = await linesToLeave(tools.tx, row)
  await stillThatDraft(tools, row, lines, true)
  // It may leave, be taken back and leave again: each leaving has its own keys.
  await goodsLeave(tools, row, lines, `inventory.transfers.leave:${row.id}:${row.version}`)
  // It was expected before it even left: it comes today at the earliest.
  const day = businessDate(tools.now, await siteZone(tools.tx, row.fromSiteId))
  const late = row.expectedOn !== null && dayOf(row.expectedOn)! < day
  await tools.tx.transferOrder.update({ where: { id: row.id }, data: { status: 'SHIPPED', ...(late ? { expectedOn: toDay(day) } : {}), shipOn: toDay(day), shippedAt: tools.now, shippedById: by.id }, select: { id: true } })
  tools.audit({ action: 'inventory.transfers.leave', recordType: 'TransferOrder', recordId: row.id, companyId: row.companyId, siteId: row.fromSiteId, before: { status: 'DRAFT' }, after: { status: 'SHIPPED', from: by.from, by: by.id, ...(by.deviceId ? { deviceId: by.deviceId } : {}), ddtNumber: row.ddtNumber, lines: linesSaid(lines) } })
  transferChanged(tools, row, 'SHIPPED', 'SHIPPED', 'DRAFT', { ddtNumber: row.ddtNumber })
}

/** inventory.transfers.manage at the sending site: it left, with the paper made before. */
export async function leaveTransfer(caller: CommandCaller, transferId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<TransferView> {
  const context = wholeAnywhereContextOf(caller, INVENTORY_TRANSFERS_MANAGE)
  const before = await caller.withClient(async (client) => {
    const row = await visibleTransfer(client, context, transferId)
    mustManage(context, row, 'from')
    if (row.status === 'DRAFT' && !row.preparedAt) refuse([problem('NO_PAPER')])
    return row
  })
  await command(caller, { name: 'inventory.transfers.leave', idempotencyKey, input: { transferId, ...body }, record: { type: 'TransferOrder', id: transferId, expectedVersion: body.version } }, async (tools) => {
    await leaveInCommand(tools, before, { id: context.actorId, from: 'OFFICE' })
    return { id: transferId }
  })
  return transferRecord(caller, transferId)
}

/** The office's own "It left" taken back, as on the phone: by who said it, for the same few minutes, while the other plant took nothing in. */
export async function leaveTransferBack(caller: CommandCaller, transferId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<TransferView> {
  const context = wholeAnywhereContextOf(caller, INVENTORY_TRANSFERS_MANAGE)
  const before = await caller.withClient(async (client) => {
    const row = await visibleTransfer(client, context, transferId)
    mustManage(context, row, 'from')
    return row
  })
  const key = `inventory.transfers.leaveBack:${idempotencyKey ?? newId()}`
  await command(caller, { name: 'inventory.transfers.leaveBack', idempotencyKey, input: { transferId, ...body }, record: { type: 'TransferOrder', id: transferId, expectedVersion: body.version } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT 1 FROM "TransferOrder" WHERE "id" = ${transferId}::uuid FOR UPDATE`
    const now = await tools.tx.transferOrder.findUniqueOrThrow({ where: { id: transferId }, select: { status: true, preparedAt: true, shippedAt: true, shippedById: true } })
    if (now.status !== 'SHIPPED' || !now.preparedAt || !now.shippedAt) refuse([problem('NOT_IN_TRANSIT', said('It did not leave, or the other plant took it in already.', 'Non è partito, oppure l’altra sede l’ha già ricevuto.'))])
    if (now.shippedById !== context.actorId || tools.now.getTime() - now.shippedAt!.getTime() > OWN_UNDO_MINUTES * 60_000) refuse([problem('UNDO_OVER')])
    await leavingBackInCommand(tools, { ...before, status: now.status }, { id: context.actorId }, key)
    return { id: transferId }
  })
  return transferRecord(caller, transferId)
}

/** The DDT's PDF again (a shipped transfer whose PDF was not stored); the stored one when it is. */
export async function printDdtAgain(files: FilesRuntime, caller: CommandCaller, transferId: string, body: { readonly language?: DocumentLanguage | undefined }): Promise<{ fileId: string; created: boolean }> {
  const context = wholeAnywhereContextOf(caller, INVENTORY_TRANSFERS_MANAGE) // FR-1f: visibleTransfer and mustManage ask at its ends
  const row = await caller.withClient((client) => visibleTransfer(client, context, transferId))
  if (!row.ddtNumber) refuse([problem('NO_DDT')])
  const printed = await printTransferDdt(files, caller, transferId, { language: body.language ?? 'it' })
  return { fileId: printed.fileId!, created: printed.created }
}
