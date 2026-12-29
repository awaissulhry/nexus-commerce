import type { RenderedLabel } from '@nexus/factory-domain/compliance/labels/render'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { gateRefusal, LABEL_LOG_KINDS, MAX_BATCH_LABELS } from '@nexus/factory-domain/production/serials/rules'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { renderGarmentLabelsPdf } from '../../compliance/labels/pdf'
import { holdOnLabels } from '../../quality/holds/checks'
import { batchIdentification, forWhomOf, printDay, refuse, renderCell, serialIdentification, workerOf } from './facts'
import { mayPrint } from './owed'
import { readCells, readHeader } from './store'

/**
 * POST /production/serials/labels/pdf: the labels that presses made "as a PDF" (./facts.ts AS_PDF: no printer can be added here), as ONE file: every
 * label of those prints on a page of its own size, a garment with a number of its own with that number. The page asks for it right after the press
 * and prints it itself.
 *
 * The labels are counted already (their log entries), so this gives nothing new: it draws only what was counted, only entries that named no
 * printer, and only for some minutes, so that a lost answer is no lost label. Later a label is printed again with its reason, as everywhere. The
 * certificate and the other rules of the label are asked once more on the day; a voided number, or one that left, is not drawn. Each time the file
 * is made, the history says who made it.
 */
export const PDF_MINUTES = 15

export async function garmentLabelsPdf(caller: CommandCaller, entryIds: readonly string[], idempotencyKey?: string): Promise<{ pdf: Buffer; fileName: string }> {
  const ids = [...new Set(entryIds)]
  const rows = await caller.withClient((db) =>
    db.garmentLabelPrint.findMany({ where: { id: { in: ids }, kind: { in: [...LABEL_LOG_KINDS] } }, select: { id: true, workOrderId: true, workOrderSizeId: true, tracking: true, quantity: true, serialIds: true, printerId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  )
  if (rows.length !== ids.length || rows.some((row) => row.printerId !== null)) throw new NotFoundError('These labels were not made as a PDF.')
  const pages: { label: RenderedLabel; copies: number }[] = []
  const numbers: string[] = []
  const context = workerOf(caller)
  const now = serverClock.now()
  for (const workOrderId of [...new Set(rows.map((row) => row.workOrderId))]) {
    const header = await caller.withClient((db) => readHeader(db, workOrderId))
    if (!header || !mayPrint(context, header)) throw new NotFoundError('Work order not found.')
    const own = rows.filter((row) => row.workOrderId === workOrderId)
    if (own.some((row) => now.getTime() - row.createdAt.getTime() > PDF_MINUTES * 60_000)) throw new InvalidStateError('These labels were printed a while ago. Print them again, with the reason.', 'Queste etichette sono state stampate un po’ di tempo fa. Ristampale e scrivi il motivo.')
    numbers.push(header.number)
    const cells = await caller.withClient((db) => readCells(db, header.id))
    const forWhom = await forWhomOf(caller, header, cells)
    const serials = new Map((await caller.withClient((db) => db.garmentSerial.findMany({ where: { id: { in: own.flatMap((row) => row.serialIds ?? []) }, status: { notIn: ['VOID', 'SHIPPED'] } }, select: { id: true, serial: true } }))).map((serial) => [serial.id, serial]))
    for (const row of own) {
      const cell = cells.find((entry) => entry.id === row.workOrderSizeId)
      if (!cell) throw new NotFoundError('Work order not found.')
      const wanted = row.tracking === 'SERIAL' ? (row.serialIds ?? []).flatMap((id) => serials.get(id) ?? []).map((serial) => ({ who: serialIdentification(header, serial), copies: 1 })) : [{ who: batchIdentification(header), copies: row.quantity }]
      for (const { who, copies } of wanted) {
        const label = await caller.withClient((db) => renderCell(db, header, cell, who, printDay(now), forWhom))
        const refusal = gateRefusal({ cellId: cell.id, colourwayCode: cell.colourwayCode, size: cell.size }, label)
        if (refusal) refuse(refusal)
        pages.push({ label, copies })
      }
    }
  }
  const count = pages.reduce((sum, page) => sum + page.copies, 0)
  if (count === 0) throw new InvalidStateError('None of these garments takes a label any more.', 'Nessuno di questi capi prende più un’etichetta.')
  if (count > MAX_BATCH_LABELS * 10) throw new InvalidStateError(`${count} labels are too many for one file: print size by size.`, `${count} etichette sono troppe per un solo file: stampa una taglia alla volta.`)
  await command(caller, { name: 'production.garmentLabelsPdf', idempotencyKey, input: { entryIds: ids } }, async (tools) => {
    for (const workOrderId of new Set(rows.map((row) => row.workOrderId))) {
      const held = await holdOnLabels(tools.tx, tools.context, { workOrderId })
      if (held) refuse({ code: 'WORK_ORDER_NOT_OPEN', message: held, fix: 'Quality lifts the hold in the office (Quality › Holds); then print the labels.', cellId: null })
      const header = (await readHeader(tools.tx, workOrderId))!
      const own = rows.filter((row) => row.workOrderId === workOrderId)
      tools.audit({ recordType: 'WorkOrder', recordId: workOrderId, companyId: header.companyId, siteId: header.siteId, after: { garmentLabelsPdf: own.map((row) => ({ entryId: row.id, workOrderSizeId: row.workOrderSizeId, count: row.quantity })) } })
    }
    return { count }
  })
  return { pdf: await renderGarmentLabelsPdf(pages), fileName: `labels-${numbers[0]!.replace(/[^A-Za-z0-9-]+/g, '-')}${numbers.length > 1 ? `-and-${numbers.length - 1}` : ''}.pdf` }
}
