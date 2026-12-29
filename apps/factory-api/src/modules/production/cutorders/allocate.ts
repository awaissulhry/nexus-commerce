import { cutOrderIs, layIs } from '@nexus/factory-domain/core/italian-states'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-c6 (C61, C62)
import { checkMix, checkRoll, mayOfRolls, passRolls } from './roll-overrides'
import type { Prisma } from '@nexus/factory-db'
import { said, inWords, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { IN_STOCK_STATES, lengthText, type LengthUom, type RollState } from '@nexus/factory-domain/inventory/rolls/rolls'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import {
  acrossLaysWarnings,
  pliesFrom,
  proposalWords,
  proposeAllocation,
  rollCheck,
  shadeKeyOf,
  type AllocMarker,
  type AllocRoll,
  type AllocationWarning,
  type LayNeed,
} from '@nexus/factory-domain/production/cutorders/allocation'
import { PRODUCTION_CUTORDERS_MANAGE } from '@nexus/factory-domain/production/cutorders/permissions'
import { CUT_ORDER_LIMITS, perPlyLength } from '@nexus/factory-domain/production/cutorders/rules'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { lockLotRolls } from '../../inventory/rolls/facts'
import { activeHoldsOf } from '../../quality/holds/checks'
import { invalid, may, notFound, officeOf, partiesOf, refuse } from './access'
import { emitOrder } from './emit'
import { recordOf } from './read'
import { decimalText, plannedOnRolls, readCutOrder, readLayRolls, readLays, readLines, rejectedRolls, type CutOrderRow, type Reader } from './store'
import { usesElsewhere } from '../lays/store' // owr-s5-gh-server-p2 (S5-16)

/** owr-s5-gh-server-p2 (S5-16): no lay to leave out (a uuid no lay has). */
const NO_LAY = '00000000-0000-0000-0000-000000000000'

/**
 * Rolls by shade, width and shrinkage (B-W2b-112; MES-037; design production.cutting › Cut › Lays): what rolls a fabric cut order
 * may take (in stock at its site, of its material and colour) with what each gives (whole plies of the marker) and why not, a
 * proposal that fills each lay still to spread from one shade and shrinkage group, and the office's allocation of rolls to a
 * PLANNED lay of a released cut order (LayRoll rows with the plies planned: spreading at the table confirms or corrects them,
 * B-W2b-116). Rules: factory-domain production/cutorders/allocation.ts. The allocation moves no stock: the roll goes to the table
 * and is issued when it is spread. Lock order (B-W2b-107's): the lay's row (command()'s version bump) → the rolls' lots
 * (`factory.fabric-rolls`, in id order).
 */

const ROLL_COLUMNS = {
  id: true,
  code: true,
  lotId: true,
  state: true,
  uom: true,
  length: true,
  lengthLeft: true,
  widthCm: true,
  shade: true,
  shadeGroupId: true,
  shrinkageGroup: true,
  shrinkageLengthPercent: true,
  shrinkageWidthPercent: true,
  supplierRollRef: true,
  location: { select: { id: true, code: true } },
  shadeGroup: { select: { label: true, outOfShade: true } },
  lot: { select: { code: true, qualityStatus: true, itemColourId: true, dyeBatch: true } },
} as const satisfies Prisma.FabricRollSelect
type RollRow = Prisma.FabricRollGetPayload<{ select: typeof ROLL_COLUMNS }>

const fabricMarker = (order: CutOrderRow): AllocMarker | null =>
  order.kind === 'FABRIC' && order.markerLength !== null && order.markerUom !== null
    ? { length: order.markerLength.toString(), uom: order.markerUom as LengthUom, widthCm: order.markerWidthCm === null ? null : new Dec(order.markerWidthCm.toString()) }
    : null

/** The rolls a fabric cut order may take, as the rules see them (`exceptLayId`: what that lay plans is left out). */
async function allocRolls(db: Reader, order: CutOrderRow, rollIds: readonly string[] | null, allowanceCm: number, exceptLayId: string | null): Promise<{ rows: RollRow[]; rolls: AllocRoll[]; on: Awaited<ReturnType<typeof plannedOnRolls>> }> {
  const rows = await db.fabricRoll.findMany({
    where: {
      siteId: order.siteId,
      itemId: order.itemId,
      ...(rollIds ? { id: { in: [...rollIds] } } : { state: { in: [...IN_STOCK_STATES] } }),
      ...(order.itemColourId ? { lot: { is: { itemColourId: order.itemColourId } } } : {}),
    },
    select: ROLL_COLUMNS,
    orderBy: { code: 'asc' },
    take: 500,
  })
  const [on, spread, rejected, holds] = await Promise.all([
    plannedOnRolls(db, rows.map((row) => ({ id: row.id, uom: row.uom as LengthUom })), allowanceCm, exceptLayId),
    // owr-s5-gh-server-p2 (glitch hunt S5-16): what lays at a table took of the rolls and was not issued yet, as the table counts it.
    usesElsewhere(db, rows.map((row) => ({ id: row.id, uom: row.uom })), exceptLayId ?? NO_LAY),
    rejectedRolls(db, rows.map((row) => row.id)),
    activeHoldsOf(db, 'Lot', [...new Set(rows.map((row) => row.lotId))]),
  ])
  const held = new Set(holds.flatMap((hold) => hold.subjectIds))
  const rolls: AllocRoll[] = rows.map((row) => ({
    id: row.id,
    code: row.code,
    state: row.state as RollState,
    uom: row.uom as LengthUom,
    lengthLeft: new Dec(row.lengthLeft.toString()),
    widthCm: row.widthCm === null ? null : new Dec(row.widthCm.toString()),
    shadeGroupId: row.shadeGroupId,
    shade: row.shade,
    shrinkageGroup: row.shrinkageGroup,
    lotCode: row.lot.code,
    lotQuality: row.lot.qualityStatus,
    lotHeld: held.has(row.lotId),
    rejected: rejected.has(row.id),
    plannedElsewhere: (on.get(row.id)?.length ?? ZERO).plus(spread.get(row.id) ?? ZERO),
  }))
  return { rows, rolls, on }
}

/** A lay's rolls as the proposal sees them. */
function needsOf(lays: Awaited<ReturnType<typeof readLays>>, layRolls: Awaited<ReturnType<typeof readLayRolls>>): LayNeed[] {
  return lays
    .filter((lay) => lay.status !== 'CANCELLED' && lay.status !== 'CUT')
    .map((lay) => ({
      id: lay.id,
      seq: lay.seq,
      plies: lay.plies,
      proposable: lay.status === 'PLANNED',
      rolls: layRolls
        .filter((row) => row.layId === lay.id)
        .map((row) => ({ rollId: row.rollId, code: row.roll.code, plies: row.plies, shadeGroupId: row.roll.shadeGroupId, shade: row.roll.shade, shrinkageGroup: row.roll.shrinkageGroup })),
    }))
}

export interface CandidatesQuery {
  readonly allowanceCm?: number | undefined
}

/** GET /production/cut-orders/:cutOrderId/rolls: the rolls the cut order may take, each with what it gives and why not; the proposal. */
export async function rollCandidates(caller: CommandCaller, cutOrderId: string, query: CandidatesQuery) {
  const context = officeOf(caller)
  const allowanceCm = query.allowanceCm ?? 0
  return caller.withClient(async (db) => {
    const order = await readCutOrder(db, cutOrderId)
    if (!order || !may(context, PRODUCTION_CUTTING_VIEW, order, partiesOf(order))) return notFound('Cut order')
    const marker = fabricMarker(order!)
    if (!marker) refuse({ code: 'NO_MARKER', ...inWords(`Cut order ${order!.number} ${order!.kind === 'LEATHER' ? 'cuts leather hide by hide: it takes no rolls' : 'has no marker yet: a roll gives plies of a marker'}.`, `L’ordine di taglio ${order!.number} ${order!.kind === 'LEATHER' ? 'taglia la pelle pelle per pelle: non prende rotoli' : 'non ha ancora un piazzamento: un rotolo dà gli strati di un piazzamento'}.`) })
    const lays = await readLays(db, [order!.id])
    const layRolls = await readLayRolls(db, lays.map((lay) => lay.id))
    const { rows, rolls, on } = await allocRolls(db, order!, null, allowanceCm, null)
    const needs = needsOf(lays, layRolls)
    // What other cut orders plan of a roll, and what this one's own lays plan of it (they are not "elsewhere" for its lays).
    const proposal = proposeAllocation(rolls, needs, marker!, allowanceCm)
    const groups = new Map<string, { shade: string | null; shadeGroupId: string | null; shrinkageGroup: string | null; rolls: number; plies: number }>()
    const views = rolls.map((roll, index) => {
      const row = rows[index]!
      const check = rollCheck(roll, marker!, allowanceCm, 'en')
      const plies = check.refusal ? 0 : pliesFrom(roll, marker!, allowanceCm)
      if (!check.refusal) {
        const key = JSON.stringify([shadeKeyOf(roll), roll.shrinkageGroup])
        const group = groups.get(key) ?? { shade: roll.shade, shadeGroupId: roll.shadeGroupId, shrinkageGroup: roll.shrinkageGroup, rolls: 0, plies: 0 }
        group.rolls += 1
        group.plies += plies
        groups.set(key, group)
      }
      return {
        id: row.id,
        code: row.code,
        supplierRollRef: row.supplierRollRef,
        state: row.state as RollState,
        uom: row.uom as LengthUom,
        length: decimalText(row.length)!,
        lengthLeft: decimalText(row.lengthLeft)!,
        planned: decimalText(roll.plannedElsewhere)!,
        widthCm: decimalText(row.widthCm, 2),
        shade: row.shade,
        shadeGroup: row.shadeGroupId && row.shadeGroup ? { id: row.shadeGroupId, label: row.shadeGroup.label, outOfShade: row.shadeGroup.outOfShade } : null,
        shrinkageGroup: row.shrinkageGroup,
        shrinkageLengthPercent: decimalText(row.shrinkageLengthPercent, 2),
        shrinkageWidthPercent: decimalText(row.shrinkageWidthPercent, 2),
        lot: { id: row.lotId, code: row.lot.code, dyeBatch: row.lot.dyeBatch, qualityStatus: row.lot.qualityStatus },
        location: row.location,
        plies,
        allocatedTo: on.get(row.id)?.on ?? [],
        refusal: check.refusal,
        warnings: check.warnings,
      }
    })
    const perPly = perPlyLength(marker!, 'M', allowanceCm)
    return {
      marker: { name: order!.markerName!, length: decimalText(order!.markerLength)!, uom: marker!.uom, widthCm: decimalText(order!.markerWidthCm, 2) },
      allowanceCm,
      perPlyMetres: perPly.toFixed(4),
      rolls: views,
      groups: [...groups.values()].sort((left, right) => right.plies - left.plies),
      lays: needs.map((need) => ({ id: need.id, seq: need.seq, plies: need.plies, allocated: need.rolls.reduce((sum, roll) => sum + roll.plies, 0), proposable: need.proposable })),
      proposal,
      words: { it: proposalWords(proposal, 'it'), en: proposalWords(proposal, 'en') },
      warnings: acrossLaysWarnings(needs.filter((need) => need.rolls.length > 0).map((need) => need.rolls)),
    }
  })
}

export interface AllocateBody {
  /** The lay's version (the allocation changes the lay). */
  readonly version: number
  readonly rolls: readonly { readonly rollId: string; readonly plies: number }[]
  readonly allowanceCm?: number | undefined
  /** owr-ov-c6 (BLOCKS C61, C62; the override kit): a quality concession or a lay of two shrinkage groups, with a reason. */
  readonly override?: OverrideInput | undefined
}

/** The lay of a cut order the office manages (404 / 403), with the cut order. */
async function managedLay(caller: CommandCaller, cutOrderId: string, layId: string) {
  const context = officeOf(caller)
  const found = await caller.withClient(async (db) => {
    const order = await readCutOrder(db, cutOrderId)
    const lay = order && isUuid(layId) ? await db.lay.findUnique({ where: { id: layId }, select: { id: true, cutOrderId: true } }) : null
    return { order, lay }
  })
  if (!found.order || !may(context, PRODUCTION_CUTTING_VIEW, found.order, partiesOf(found.order)) || !found.lay || found.lay.cutOrderId !== cutOrderId) return notFound('Lay')
  if (!may(context, PRODUCTION_CUTORDERS_MANAGE, found.order!, partiesOf(found.order!))) throw new ForbiddenError('Allocating rolls needs the right to plan cut orders at the site.', 'Per assegnare i rotoli serve il permesso di pianificare gli ordini di taglio nello stabilimento.')
  return { context, order: found.order! }
}

/** Checks the lay and the cut order inside the command: a PLANNED lay of a released fabric cut order. */
async function layAtPlanning(tx: CommandTx, cutOrderId: string, layId: string) {
  const order = (await readCutOrder(tx, cutOrderId))!
  const lay = (await readLays(tx, [cutOrderId])).find((row) => row.id === layId)!
  const marker = fabricMarker(order)
  if (!marker) refuse({ code: 'NO_MARKER', ...inWords(`Cut order ${order.number} takes no rolls (${order.kind === 'LEATHER' ? 'leather' : 'no marker yet'}).`, `L’ordine di taglio ${order.number} non prende rotoli (${order.kind === 'LEATHER' ? 'è di pelle' : 'non ha ancora un piazzamento'}).`) })
  if (order.status !== 'RELEASED' && order.status !== 'IN_PROGRESS') {
    refuse({ code: 'NOT_AT_TABLE', ...inWords(`Cut order ${order.number} is ${order.status.toLowerCase().replace('_', ' ')}: rolls are allocated to the lays of a released cut order.`, `L’ordine di taglio ${order.number} è ${cutOrderIs(order.status)}: i rotoli si assegnano ai materassi di un ordine di taglio rilasciato.`) })
  }
  if (lay.status !== 'PLANNED') refuse({ code: 'LAY_NOT_PLANNED', ...inWords(`Lay ${lay.seq} is ${lay.status.toLowerCase()}: its rolls are the table's now (the lay report).`, `Il materasso ${lay.seq} è ${layIs(lay.status)}: i suoi rotoli ora li gestisce il tavolo (rapporto del materasso).`) })
  return { order, lay, marker: marker! }
}

/** POST /production/cut-orders/:cutOrderId/lays/:layId/rolls: rolls allocated to a PLANNED lay with the plies each gives it. */
export async function allocateRolls(caller: CommandCaller, cutOrderId: string, layId: string, body: AllocateBody, idempotencyKey?: string) {
  const { context } = await managedLay(caller, cutOrderId, layId)
  const allowanceCm = body.allowanceCm ?? 0
  const problems = body.rolls.flatMap((roll, index) => (Number.isSafeInteger(roll.plies) && roll.plies >= 1 && roll.plies <= CUT_ORDER_LIMITS.pliesPerLay ? [] : [{ path: `rolls/${index}/plies`, ...inWords('The plies from this roll, from 1.', 'Gli strati da questo rotolo, almeno 1.') }]))
  const ids = body.rolls.map((roll) => roll.rollId)
  if (body.rolls.length === 0 || body.rolls.length > 30) problems.push({ path: 'rolls', ...inWords('From 1 to 30 rolls at a time.', 'Da 1 a 30 rotoli alla volta.') })
  if (new Set(ids).size !== ids.length) refuse({ code: 'ROLL_TWICE', ...inWords('A roll is named twice: name it once with all its plies.', 'Un rotolo è indicato due volte: indicalo una volta sola, con tutti i suoi strati.') })
  if (problems.length > 0) invalid(problems, said('The rolls are not valid.', 'I rotoli non sono validi.'))

  const { result } = await command(caller, { name: 'production.allocateRolls', idempotencyKey, input: { cutOrderId, layId, ...body }, record: { type: 'Lay', id: layId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const { order: current, lay, marker } = await layAtPlanning(tx, cutOrderId, layId)
    // owr-s5-gh-server-p2 (glitch hunt S5-15): the rolls' lots locked BEFORE what is planned on them is read, so two office people
    // allocating the same roll at once never both pass on the same stale figure (the lock exists for this read and the insert).
    const named = await tx.fabricRoll.findMany({ where: { id: { in: ids.filter(isUuid) } }, select: { lotId: true } })
    for (const lotId of [...new Set(named.map((row) => row.lotId))].sort()) await lockLotRolls(tx, context.tenantId, lotId)
    const { rolls } = await allocRolls(tx, current, ids, allowanceCm, null)
    const existing = await readLayRolls(tx, [layId])
    const byId = new Map(rolls.map((roll) => [roll.id, roll]))
    const warnings: AllocationWarning[] = []
    const added: { rollId: string; plies: number; roll: AllocRoll }[] = []
    // owr-ov-c6 (BLOCKS C61, C62): what this office person may pass, and what they pass (./roll-overrides).
    const rollMay = mayOfRolls(context, current, null)
    const passing: CheckResult[] = []
    for (const [index, asked] of body.rolls.entries()) {
      const roll = byId.get(asked.rollId)
      if (!roll) {
        const other = isUuid(asked.rollId) ? await tx.fabricRoll.findUnique({ where: { id: asked.rollId }, select: { code: true } }) : null
        if (!other) invalid([{ path: `rolls/${index}/rollId`, ...inWords('The roll is not found.', 'Il rotolo non è stato trovato.') }], said('The roll is not found.', 'Il rotolo non è stato trovato.'))
        refuse({ code: 'ROLL_OTHER_MATERIAL', ...inWords(`Roll ${other!.code} is not of the material (and colour) cut order ${current.number} cuts, at its site.`, `Il rotolo ${other!.code} non è del materiale (e del colore) che l’ordine di taglio ${current.number} taglia, nel suo stabilimento.`) })
      }
      if (existing.some((row) => row.rollId === asked.rollId)) refuse({ code: 'ROLL_TWICE', ...inWords(`Roll ${roll!.code} is already in lay ${lay.seq}: change its plies there.`, `Il rotolo ${roll!.code} è già nel materasso ${lay.seq}: cambia lì i suoi strati.`) })
      // owr-ov-c6 (BLOCKS C61, C62): a quality concession passed with a reason (./roll-overrides).
      const check = checkRoll((skip) => rollCheck(roll!, marker, allowanceCm, 'en', skip), rollMay, passing, refuse)
      warnings.push(...check.warnings)
      const gives = pliesFrom(roll!, marker, allowanceCm)
      if (asked.plies > gives) {
        refuse({ code: 'ROLL_SHORT', ...inWords(`Roll ${roll!.code} gives ${gives} ${gives === 1 ? 'ply' : 'plies'} of ${lengthText(perPlyLength(marker, roll!.uom, allowanceCm), roll!.uom, 'en')} (what other lays plan of it is left out), not ${asked.plies}.`, `Il rotolo ${roll!.code} dà ${gives} ${gives === 1 ? 'strato' : 'strati'} di ${lengthText(perPlyLength(marker, roll!.uom, allowanceCm), roll!.uom, 'it')} (senza quello che ne usano altri materassi), non ${asked.plies}.`) })
      }
      added.push({ rollId: asked.rollId, plies: asked.plies, roll: roll! })
    }
    checkMix([...existing.map((row) => ({ code: row.roll.code, shadeGroupId: row.roll.shadeGroupId, shade: row.roll.shade, shrinkageGroup: row.roll.shrinkageGroup })), ...added.map((entry) => entry.roll)], rollMay, passing, refuse)
    await passRolls(tools, passing, body.override)
    const total = existing.reduce((sum, row) => sum + row.plies, 0) + added.reduce((sum, entry) => sum + entry.plies, 0)
    if (total > lay.plies) refuse({ code: 'LAY_FULL', ...inWords(`Lay ${lay.seq} plans ${lay.plies} plies; these rolls would give it ${total}.`, `Per il materasso ${lay.seq} sono previsti ${lay.plies} strati: con questi rotoli sarebbero ${total}.`) })
    let seq = Math.max(0, ...existing.map((row) => row.seq))
    await tx.layRoll.createMany({
      data: added.map((entry) => ({ id: newId(), siteId: current.siteId, layId, seq: ++seq, rollId: entry.rollId, plies: entry.plies, createdAt: now, updatedAt: now, createdById: context.actorId })),
    })
    tools.audit({
      action: 'production.allocateRolls',
      recordType: 'Lay',
      recordId: layId,
      companyId: current.companyId,
      siteId: current.siteId,
      after: { cutOrder: current.number, lay: lay.seq, rolls: added.map((entry) => ({ rollId: entry.rollId, code: entry.roll.code, plies: entry.plies })), allocated: total },
    })
    await emitOrder(tools, current, 'ROLLS_ALLOCATED', [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))], { layId, rollIds: added.map((entry) => entry.rollId) })
    const record = await recordOf(tx, context, current)
    const unique = new Map(warnings.map((warning) => [`${warning.code}|${warning.message}`, warning]))
    return { ...record, allocation: { layId, allocated: total, warnings: [...unique.values(), ...record.warnings] } }
  })
  return result
}

/** POST /production/cut-orders/:cutOrderId/lays/:layId/rolls/:layRollId/remove: a roll taken off a PLANNED lay. */
export async function removeRoll(caller: CommandCaller, cutOrderId: string, layId: string, layRollId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { context } = await managedLay(caller, cutOrderId, layId)
  const { result } = await command(caller, { name: 'production.removeLayRoll', idempotencyKey, input: { cutOrderId, layId, layRollId, ...body }, record: { type: 'Lay', id: layId, expectedVersion: body.version } }, async (tools) => {
    const { tx } = tools
    const { order: current, lay } = await layAtPlanning(tx, cutOrderId, layId)
    const row = (await readLayRolls(tx, [layId])).find((entry) => entry.id === layRollId)
    if (!row) return notFound('Roll of the lay')
    await tx.layRoll.delete({ where: { id: layRollId }, select: { id: true } })
    tools.audit({ action: 'production.removeLayRoll', recordType: 'Lay', recordId: layId, companyId: current.companyId, siteId: current.siteId, before: { cutOrder: current.number, lay: lay.seq, rollId: row!.rollId, code: row!.roll.code, plies: row!.plies } })
    await emitOrder(tools, current, 'ROLLS_REMOVED', [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))], { layId, rollIds: [row!.rollId] })
    return recordOf(tx, context, current)
  })
  return result
}
