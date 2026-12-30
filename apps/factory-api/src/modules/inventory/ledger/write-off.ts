import type { Uom } from '@nexus/factory-db'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import {
  WRITE_OFF_COMMAND,
  WRITE_OFF_REASON_LIST,
  WRITE_OFF_RECORD,
  writeOffGroupOf,
  writeOffLineProblems,
  writeOffNote,
  writeOffOf,
  writeOffReasonProblem,
} from '@nexus/factory-domain/inventory/ledger/write-off'
import { INVENTORY_SCRAP, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { availabilityOf } from '@nexus/factory-domain/inventory/reservations/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { completeUpload, listFiles, requestUpload } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { holdOnWriteOff } from '../../quality/holds/checks'
import { readHides, readItems, readLots, readSiteStock } from '../issue/store'
import { ReservationRefusedError } from '../reservations/reserve'
import { lotWalled } from '../trace/wall'
import { demandWords, lockReservations, readDemands, readKeyFacts, reserveKeyOf, type ReserveKey } from '../reservations/store'
import { mayAt, officeContextOf, seesCost, siteFor, assertWholeWarehouse, assertWholeAnywhere, placeOf } from './access'
import { completeKeys, LEDGER_SELECT, postMoves, type MoveDraft } from './post-moves'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { remnantsOnScrap } from '../remnants/lifecycle'
import { areasOf } from '../locations-depth/areas'
import { lockWhich, whichParts, type Which } from '../stock-now/which'

/**
 * Write-off (B-W2a-11; SCM-193; design warehouse.moves › Write off, warehouse.hides › Scrap N hides): stock that is
 * damaged, expired, obsolete or lost leaves the site, with a WRITE_OFF reason code of the tenant (ReasonCode) and the
 * person's note, and afterwards its photos. Office, inventory.scrap at the site. ONE command():
 *
 *   the reason code (active; one that needs detail needs the note) → the lines (a hide whole from every location holding
 *   it; a lot or untracked material by quantity from one location) → a lot or hide under an ACTIVE quality hold is refused
 *   in words (409 `body/lines/<i>/refusal/QUALITY_HOLD`, B-W2a-64) → the reserve lock of each item and colour (a hide an
 *   ACTIVE reservation holds is refused in words: release it first) → postMoves: SCRAP moves, reasonCode `<CODE>` and note `<CODE>: <note>` (B-W2b-15),
 *   keys `inventory.writeOff:<Idempotency-Key>:<n>`, valued in the command (the lot's cost, else the standard cost) →
 *   each hide SCRAPPED (the database keeps the state it had: reversing its scrap opens it again, B-W2b-15) → the write-off's audit row (record
 *   `StockWriteOff`, id = its first move's) and `inventory.written_off`.
 *
 * The answer says which keys it leaves over-reserved (a quantity a reservation held: the reservation stays, the stock
 * screens show it). Photos: POST /inventory/write-offs/:writeOffId/photos (the upload, PHOTO files of the record
 * `StockWriteOff`, office only), then …/photos/:fileId/complete; inventory.scrap and files.upload over the company.
 * "To the scrap location" in the design has no place kind: a SCRAP move leaves the site's stock (to nobody).
 */

export interface WriteOffLineInput {
  readonly hideId?: string | undefined
  readonly itemId?: string | undefined
  readonly itemColourId?: string | null | undefined
  readonly lotId?: string | null | undefined
  readonly fromLocationId?: string | undefined
  readonly quantity?: string | undefined
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  /** Finished garments that wait for Quality: which of them (../stock-now/which). */
  readonly which?: readonly Which[] | null | undefined
}

export interface WriteOffInput {
  readonly siteId: string
  readonly reasonCode: string
  readonly note?: string | null | undefined
  readonly reference?: string | null | undefined
  readonly lines: readonly WriteOffLineInput[]
  /** B-W2a-F8: the reason a write-off inside a SOFT-locked month is posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** B-W2b-314 (SCM-196): the day it counts on in the books, apart from when it happened. */
  readonly postingDate?: string | undefined
}

const prefixed = (path: string) => `body/${path}`

/** The reason code of the tenant's WRITE_OFF list, checked. */
async function reasonOf(tools: CommandTools, code: string, note: string | null | undefined) {
  const row = await tools.tx.reasonCode.findFirst({ where: { list: WRITE_OFF_REASON_LIST, code }, select: { code: true, active: true, needsDetail: true, labelEn: true } })
  const problem = writeOffReasonProblem(row, note)
  if (problem) throw new ValidationError(problem.message, [{ path: prefixed(problem.path), message: problem.message }])
  return row!
}

export async function writeOff(caller: CommandCaller, body: WriteOffInput, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_SCRAP) // B-PR-10: the warehouse needs every customer
  const site = await siteFor(caller, body.siteId, INVENTORY_SCRAP, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_SCRAP, placeOf(site)) // FR-1f: at the site
  const shape = writeOffLineProblems(body.lines)
  if (shape.length > 0) throw new ValidationError(shape[0]!.message, shape.map((issue) => ({ path: prefixed(issue.path), message: issue.message })))
  const withCost = seesCost(context)
  const { result } = await command(caller, { name: 'inventory.writeOff', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const reason = await reasonOf(tools, body.reasonCode, body.note)
    const note = writeOffNote(reason.code, body.note)

    // A hide goes whole, from every location of the site that holds it.
    const hides = await readHides(tx, body.lines.flatMap((line) => (line.hideId && isUuid(line.hideId) ? [line.hideId] : [])))
    // A lot alone names its material.
    const lots = await readLots(tx, body.lines.flatMap((line) => (!line.hideId && !line.itemId && line.lotId && isUuid(line.lotId) ? [line.lotId] : [])))
    // Finished garments: the lines may name them one by one.
    const loose = body.lines.flatMap((line) => (!line.hideId && !line.lotId && line.itemId && isUuid(line.itemId) ? [line.itemId] : []))
    const finished = new Set(loose.length > 0 ? (await tx.item.findMany({ where: { id: { in: loose }, kind: 'FINISHED' }, select: { id: true } })).map((item) => item.id) : [])
    await lockWhich(tx, site.id, [...finished])
    const named = new Set<string>()
    const drafts: MoveDraft[] = []
    const lineOf: number[] = []
    for (const [index, line] of body.lines.entries()) {
      if (line.hideId) {
        const hide = hides.get(line.hideId)
        if (!hide || hide.siteId !== site.id) throw new ValidationError('Not a hide of this site.', [{ path: prefixed(`lines/${index}/hideId`), ...inWords('Not a hide of this site.', 'Non è una pelle di questo stabilimento.') }])
        const held = await readSiteStock(tx, site.id, { itemIds: [hide.itemId], hideId: hide.id })
        if (held.length === 0) throw new ConflictError(`Hide ${hide.code} is not in stock at this site (${hide.state}): only stock in a location is written off.`, `La pelle ${hide.code} non è a magazzino in questo stabilimento: si scarta solo ciò che è in un’ubicazione.`)
        for (const balance of held) {
          drafts.push({ siteId: site.id, reason: 'SCRAP', itemId: hide.itemId, lotId: hide.lotId, hideId: hide.id, fromLocationId: balance.locationId, quantity: quantityText(balance.onHand), note, reasonCode: reason.code, reference: body.reference ?? null })
          lineOf.push(index)
        }
      } else {
        const itemId = line.itemId ?? (line.lotId ? lots.get(line.lotId)?.itemId : undefined)
        if (!itemId) throw new ValidationError('Name the material.', [{ path: prefixed(`lines/${index}/itemId`), ...inWords('Name the material, its lot, or a hide.', 'Indica il materiale, il suo lotto o una pelle.') }], 'Indica il materiale.')
        const draft: MoveDraft = {
          siteId: site.id,
          reason: 'SCRAP',
          itemId,
          ...(line.itemColourId !== undefined ? { itemColourId: line.itemColourId } : {}),
          ...(line.lotId !== undefined ? { lotId: line.lotId } : {}),
          hideId: null,
          fromLocationId: line.fromLocationId!,
          quantity: line.quantity!,
          ...(line.uom ? { uom: line.uom } : {}),
          ...(line.baseQuantity ? { baseQuantity: line.baseQuantity } : {}),
          note,
          // B-W2b-15: the code is the move's own column (usage counts read it); the note keeps it in front for the screens.
          reasonCode: reason.code,
          reference: body.reference ?? null,
        }
        // A finished garment that waits for Quality: which one it is, when several of its size lie there.
        const waits = !line.lotId && finished.has(itemId) && (await areasOf(tx, [line.fromLocationId!])).get(line.fromLocationId!)?.finished !== true
        const garments = waits ? await whichParts(tx, { siteId: site.id, itemId, locationId: line.fromLocationId! }, Number(line.baseQuantity ?? line.quantity), line.which, { asks: true, path: prefixed(`lines/${index}/which`) }) : null
        for (const garment of garments ?? [null]) {
          // Each line reads the stock as it was before the write-off: one garment stands in one line only.
          if (garment?.ofMoveId && named.has(garment.ofMoveId)) throw new ValidationError('The same garment stands in two lines.', [{ path: prefixed(`lines/${index}/which`), ...inWords('Name each garment in one line only.', 'Metti ogni capo in una riga sola.') }], 'Lo stesso capo è in due righe.')
          if (garment?.ofMoveId) named.add(garment.ofMoveId)
          drafts.push(garment ? { ...draft, quantity: String(garment.quantity), baseQuantity: undefined, ofMoveId: garment.ofMoveId, garmentSerial: garment.garmentSerial } : draft)
          lineOf.push(index)
        }
      }
    }

    // B-W2a-64: stock under an ACTIVE quality hold (its lot or the hide) is quality's to decide: refused in words, before
    // the reserve and stock locks (the hold locks come first everywhere).
    for (const [index, draft] of drafts.entries()) {
      const held = await holdOnWriteOff(tx, tools.context, { lotId: draft.lotId ?? null, hideId: draft.hideId ?? null })
      if (held) throw new ReservationRefusedError(held, [{ path: prefixed(`lines/${lineOf[index]}/refusal/QUALITY_HOLD`), message: held }])
    }

    // The reserve lock of each item and colour, then: a hide an ACTIVE reservation holds is not written off.
    const keyed = await completeKeys(tx, drafts)
    const keys = new Map<string, ReserveKey>(keyed.map((draft) => {
      const key = { siteId: site.id, itemId: draft.itemId, itemColourId: draft.itemColourId }
      return [reserveKeyOf(key), key]
    }))
    await lockReservations(tx, context.tenantId, [...keys.values()])
    const hideIds = [...hides.keys()]
    if (hideIds.length > 0) {
      const holding = await tx.reservation.findMany({ where: { hideId: { in: hideIds }, status: 'ACTIVE' }, select: { id: true, hideId: true, workOrderId: true, salesOrderLineId: true } })
      if (holding.length > 0) {
        const demands = await readDemands(tx, holding, { withOrders: true })
        const issues = holding.map((row) => {
          const index = body.lines.findIndex((line) => line.hideId === row.hideId)
          return { path: prefixed(`lines/${index}/hideId`), ...inWords(`Hide ${hides.get(row.hideId!)?.code} is reserved for ${demandWords(row, demands)}: release that reservation first.`, `La pelle ${hides.get(row.hideId!)?.code} è riservata per ${demandWords(row, demands)}: prima libera quella riserva.`) }
        })
        throw new ReservationRefusedError(
          issues.length === 1 ? issues[0]!.message : `${issues.length} hides are reserved: release their reservations first.`,
          issues,
          issues.length === 1 ? issues[0]!.words.it : `${issues.length} pelli sono riservate: prima libera le loro riserve.`,
        )
      }
    }

    const key = `${WRITE_OFF_COMMAND}:${idempotencyKey ?? `g-${newId()}`}`
    const moves = await postMoves(tools, keyed, {
      key,
      issuePath: (index) => prefixed(`lines/${lineOf[index]}`),
      periodLockOverride: body.periodLockOverride,
      postingDate: body.postingDate,
    })
    for (const hide of hides.values()) {
      await tx.hide.update({ where: { id: hide.id }, data: { state: 'SCRAPPED', version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'inventory.hideState', recordType: 'Hide', recordId: hide.id, companyId: site.companyId, siteId: site.id, before: { state: hide.state }, after: { state: 'SCRAPPED' }, reason: note })
      // B-W2b-100: its tagged remnant in stock is scrapped with it.
      await remnantsOnScrap(tools, hide.id, note)
    }

    // What the write-off leaves over-reserved (the stock screens show it; the reservations stay).
    const overReserved = []
    for (const entry of keys.values()) {
      const facts = await readKeyFacts(tx, entry, { withOrders: true })
      const figures = availabilityOf(facts.stock, facts.reservations)
      if (figures.overReserved) overReserved.push({ itemId: entry.itemId, itemColourId: entry.itemColourId, available: quantityText(figures.available), reserved: quantityText(figures.reserved) })
    }

    const writeOffId = moves[0]!.id
    tools.audit({
      action: 'inventory.writeOff',
      recordType: WRITE_OFF_RECORD,
      recordId: writeOffId,
      companyId: site.companyId,
      siteId: site.id,
      after: { reasonCode: reason.code, moveIds: moves.map((move) => move.id), hideIds, lines: body.lines.length },
      reason: note,
    })
    tools.emit({
      type: 'inventory.written_off',
      subject: writeOffId,
      companyId: site.companyId,
      siteId: site.id,
      payload: {
        writeOffId,
        reasonCode: reason.code,
        moveIds: moves.map((move) => move.id),
        itemIds: [...new Set(moves.map((move) => move.itemId))],
        hideIds,
        lotIds: [...new Set(moves.flatMap((move) => (move.lotId ? [move.lotId] : [])))],
      },
    })
    const values = withCost ? await valuesOf(tools.tx, moves.map((move) => move.id)) : null
    return {
      writeOff: {
        id: writeOffId,
        siteId: site.id,
        reasonCode: reason.code,
        reasonLabel: reason.labelEn,
        note: body.note?.trim() || null,
        reference: body.reference?.trim() || null,
        moves,
        hideIds,
        ...(withCost ? { values: asMoney('cost', values!) } : {}),
      },
      overReserved,
    }
  })
  return result
}

/**
 * The value leaving stock per currency (minor units, positive), from the moves' valuations (a move out of stock is
 * valued negative); `valued` of `moves` have a value.
 */
async function valuesOf(db: Pick<CommandTools['tx'], 'stockValuation'>, moveIds: readonly string[]) {
  const rows = await db.stockValuation.findMany({ where: { moveId: { in: [...moveIds] } }, select: { moveId: true, valueAmount: true, currency: true } })
  const per = new Map<string, number>()
  for (const row of rows) per.set(row.currency, (per.get(row.currency) ?? 0) - row.valueAmount)
  return { valued: rows.length, moves: moveIds.length, byCurrency: [...per.entries()].map(([currency, amount]) => ({ currency, amount: asMoney('cost', amount) })) }
}

// ---- the write-off record and its photos -----------------------------------------------------------------------------------

/** The brand wall: one of these moves is of a customer's own goods (a lot it owns, or its own product) and this person does not reach that customer. */
async function namesOtherCustomer(
  caller: CommandCaller,
  actor: Actor,
  permission: typeof INVENTORY_STOCK_VIEW | typeof INVENTORY_SCRAP,
  moves: readonly { readonly companyId: string; readonly siteId: string; readonly itemId: string; readonly lotId: string | null }[],
): Promise<boolean> {
  const lotIds = [...new Set(moves.flatMap((move) => (move.lotId ? [move.lotId] : [])))]
  const lots = lotIds.length === 0 ? [] : await caller.withClient((client) => client.lot.findMany({ where: { id: { in: lotIds }, ownerPartyId: { not: null } }, select: { companyId: true, siteId: true, ownerPartyId: true } }))
  if (lots.some((lot) => lotWalled(actor, permission, lot))) return true
  const products = await caller.withClient((client) =>
    client.item.findMany({
      where: { id: { in: [...new Set(moves.map((move) => move.itemId))] }, variant: { is: { colourway: { is: { style: { is: { brandPartyId: { not: null } } } } } } } },
      select: { id: true, variant: { select: { colourway: { select: { style: { select: { brandPartyId: true } } } } } } },
    }),
  )
  const brandOf = new Map(products.map((item) => [item.id, item.variant?.colourway.style.brandPartyId ?? null]))
  return moves.some((move) => lotWalled(actor, permission, { companyId: move.companyId, siteId: move.siteId, ownerPartyId: brandOf.get(move.itemId) ?? null }))
}

/** The write-off a caller may see by its id (its first move's), with every move of it. */
async function writeOffMoves(caller: CommandCaller, writeOffId: string, permission: typeof INVENTORY_STOCK_VIEW | typeof INVENTORY_SCRAP) {
  const context = officeContextOf(caller)
  const first = isUuid(writeOffId) ? await caller.withClient((client) => client.stockMove.findUnique({ where: { id: writeOffId }, select: LEDGER_SELECT })) : null
  const group = first ? writeOffGroupOf(first.idempotencyKey) : null
  if (!first || !group || !writeOffOf(first) || !first.idempotencyKey.endsWith(':1') || !mayAt(context, permission, first)) throw new NotFoundError('Write-off not found.')
  const moves = await caller.withClient((client) => client.stockMove.findMany({ where: { siteId: first.siteId, reason: 'SCRAP', idempotencyKey: { startsWith: `${group}:` } }, select: LEDGER_SELECT, orderBy: { id: 'asc' } }))
  const own = moves.filter((move) => writeOffGroupOf(move.idempotencyKey) === group)
  if (await namesOtherCustomer(caller, actorOf(context), permission, own)) throw new NotFoundError('Write-off not found.')
  return { context, first, moves: own }
}

/** GET /inventory/write-offs/:writeOffId: its reason, its moves (names, reversals), its photos and (cost grain) its value. */
export async function writeOffRecord(caller: CommandCaller, writeOffId: string) {
  const { context, first, moves } = await writeOffMoves(caller, writeOffId, INVENTORY_STOCK_VIEW)
  const parsed = writeOffOf(first)!
  return caller.withClient(async (client) => {
    const reason = await client.reasonCode.findFirst({ where: { list: WRITE_OFF_REASON_LIST, code: parsed.reasonCode }, select: { labelEn: true, labelIt: true } })
    const items = await readItems(client, [...new Set(moves.map((move) => move.itemId))])
    const hides = await readHides(client, moves.flatMap((move) => (move.hideId ? [move.hideId] : [])))
    const lots = new Map((await client.lot.findMany({ where: { id: { in: moves.flatMap((move) => (move.lotId ? [move.lotId] : [])) } }, select: { id: true, code: true } })).map((lot) => [lot.id, lot]))
    const locations = new Map((await client.location.findMany({ where: { id: { in: moves.flatMap((move) => (move.fromLocationId ? [move.fromLocationId] : [])) } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
    const reversals = new Map((await client.stockMove.findMany({ where: { reversalOfId: { in: moves.map((move) => move.id) } }, select: { id: true, reversalOfId: true } })).map((row) => [row.reversalOfId!, row.id]))
    const user = first.createdById ? await client.user.findUnique({ where: { id: first.createdById }, select: { id: true, displayName: true } }) : null
    const photos = (await listFiles(caller, { recordType: WRITE_OFF_RECORD, recordId: first.id })).filter((file) => file.kind === 'PHOTO')
    const withCost = seesCost(context)
    return {
      writeOff: {
        id: first.id,
        companyId: first.companyId,
        siteId: first.siteId,
        reasonCode: parsed.reasonCode,
        reasonLabel: reason ? { en: reason.labelEn, it: reason.labelIt } : null,
        note: parsed.note,
        reference: first.reference,
        occurredAt: toUtcIso(first.occurredAt),
        createdBy: user ? { id: user.id, name: user.displayName } : null,
        moves: moves.map((move) => ({
          id: move.id,
          item: { id: move.itemId, code: items.get(move.itemId)?.code ?? '', name: items.get(move.itemId)?.name ?? '', baseUom: items.get(move.itemId)?.baseUom ?? move.uom },
          itemColourId: move.itemColourId,
          lot: move.lotId ? (lots.get(move.lotId) ?? null) : null,
          hide: move.hideId ? { id: move.hideId, code: hides.get(move.hideId)?.code ?? '', state: hides.get(move.hideId)?.state ?? 'SCRAPPED' } : null,
          from: move.fromLocationId ? (locations.get(move.fromLocationId) ?? null) : null,
          quantity: move.quantity.toFixed(4),
          uom: move.uom,
          baseQuantity: move.baseQuantity.toFixed(4),
          reversedById: reversals.get(move.id) ?? null,
        })),
        photos: photos.map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, createdAt: file.createdAt })),
        ...(withCost ? { values: asMoney('cost', await valuesOf(client, moves.map((move) => move.id))) } : {}),
      },
    }
  })
}

export interface PhotoUpload {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

/** May the caller add photos to this write-off: inventory.scrap at its site and files.upload over its company. */
async function mayAddPhotos(caller: CommandCaller, writeOffId: string) {
  const { context, first } = await writeOffMoves(caller, writeOffId, INVENTORY_SCRAP)
  if (!can(actorOf(context), FILES_UPLOAD, { companyId: first.companyId, siteId: first.siteId })) throw new ForbiddenError('Adding a photo needs the right to upload files over the company.', 'Per aggiungere una foto serve il permesso di caricare file per questa azienda.')
  return first
}

/** POST /inventory/write-offs/:writeOffId/photos: a PHOTO of the write-off (record StockWriteOff), then the presigned PUT. */
export async function announcePhoto(caller: CommandCaller, writeOffId: string, body: PhotoUpload, idempotencyKey?: string) {
  const first = await mayAddPhotos(caller, writeOffId)
  return requestUpload(
    processFiles(),
    caller,
    { companyId: first.companyId, recordType: WRITE_OFF_RECORD, recordId: first.id, kind: 'PHOTO', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256 },
    idempotencyKey,
    { viaModule: true },
  )
}

/** POST /inventory/write-offs/:writeOffId/photos/:fileId/complete: the store's check → AVAILABLE (or QUARANTINED). */
export async function completePhoto(caller: CommandCaller, writeOffId: string, fileId: string, idempotencyKey?: string) {
  const first = await mayAddPhotos(caller, writeOffId)
  const file = isUuid(fileId) ? await caller.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: WRITE_OFF_RECORD, recordId: first.id, kind: 'PHOTO' }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('Photo not found.')
  return { file: await completeUpload(processFiles(), caller, fileId, idempotencyKey, { viaModule: true }) }
}

