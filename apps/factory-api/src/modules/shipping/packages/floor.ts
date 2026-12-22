import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_PACKAGES_PROPOSE } from '@nexus/factory-domain/shipping-packages/permissions'
import { isSameKind, isSamePiece } from '@nexus/factory-domain/shipping-packages/proposals'
import { benchPieces, isPacked, pieceKey, sendsNow, waitsFor } from '@nexus/factory-domain/shipping-packages/rules'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asTenantSystem } from '../../production/bundles/codes'
import { shippingContextOf } from '../access'
import { proposeAnswer, swapSamePiece, undoLast, type BenchProposal } from './acts'
import { packersOf } from './packer'
import { pieceNames } from './pieces'
import { boxesOfPackages, inBoxes, lineFacts, readPackage, readPackages, refused, type Actor, type BoxRow, type PackageRow, type Reader } from './store'
import { factsOf, floorView, lineIdsOf, shownSize } from './views'

/**
 * The packing bench and packages: which to pack at this site, and what goes in when a piece is not there. The floor's database role reads
 * no package, no order and no customer: these routes read as the tenant's system and answer only what a packing person needs — a customer
 * code, pieces, sizes, a courier's name. The same piece of another order of the customer goes in at once; anything else is proposed to the
 * office. A basket of another customer is "not for this box": no name, no number.
 */

function floorOf(caller: CommandCaller): FloorContext {
  const context = shippingContextOf(caller)
  if (context.audience !== 'floor') throw new ForbiddenError()
  return context
}

/**
 * The packages of the bench: those whose answer is final, with a shipment at this device's site that has not left. One the customer is
 * asked about again shows only when its box is begun: it is open on the table, and the page says that it waits.
 */
const onTheBench = (pack: PackageRow, boxes: readonly BoxRow[], siteId: string): boolean =>
  (pack.state === 'CONFIRMED' || (pack.state === 'CHANGED' && isPacked(boxes))) && boxes.some((box) => box.siteId === siteId && box.place === 'FACTORY' && (box.status === 'DRAFT' || box.status === 'PACKED'))

async function atThisSite(db: Reader, context: FloorContext, packageId: string): Promise<{ pack: PackageRow; boxes: readonly BoxRow[] } | null> {
  const pack = await readPackage(db, packageId)
  if (!pack) return null
  const boxes = (await boxesOfPackages(db, [pack])).get(pack.id) ?? []
  return onTheBench(pack, boxes, context.siteId) ? { pack, boxes } : null
}

async function viewOf(caller: CommandCaller, packs: readonly PackageRow[]) {
  const context = floorOf(caller)
  return asTenantSystem(caller, context).withClient(async (client) => {
    const now = serverClock.now()
    const facts = await factsOf(client, packs, now)
    const packers = await packersOf(client, [...facts.values()].flatMap((fact) => fact.boxes), { userId: null, workerId: context.actorId }, now)
    const codes = new Map((await client.party.findMany({ where: { id: { in: [...new Set(packs.map((pack) => pack.partyId))] } }, select: { id: true, code: true } })).map((party) => [party.id, party.code]))
    const out = []
    for (const pack of packs) {
      const fact = facts.get(pack.id)!
      // Also the names of the customer's free pieces: one of them may go instead.
      const names = await pieceNames(client, pack.partyId, [...lineIdsOf([fact]), ...fact.pieces.rows.flatMap((row) => (row.ready > 0 ? [row.salesOrderLineId] : []))])
      out.push(floorView(fact, names, codes.get(pack.partyId) ?? '', context.siteId, packers))
    }
    return out
  })
}

/** GET /floor/packages: the packages to pack at this site, the first to leave first. */
export async function floorPackages(caller: CommandCaller) {
  const context = floorOf(caller)
  const packs = await asTenantSystem(caller, context).withClient(async (client) => {
    const rows = await readPackages(client, { state: { in: ['CONFIRMED', 'CHANGED'] }, shipments: { some: { siteId: context.siteId, status: { in: ['DRAFT', 'PACKED'] } } } }, 100, [{ leavesOn: { sort: 'asc', nulls: 'last' } }, { askedAt: 'asc' }])
    const boxes = await boxesOfPackages(client, rows)
    return rows.filter((pack) => onTheBench(pack, boxes.get(pack.id) ?? [], context.siteId))
  })
  return { packages: await viewOf(caller, packs) }
}

const notHere = (): NotFoundError => new NotFoundError('Package not found.')

/** One act of the bench: ONE command as the tenant's system, naming the worker; the device's site is checked again inside. */
async function act(caller: CommandCaller, packageId: string, name: `packages.${string}`, body: Record<string, unknown>, idempotencyKey: string | undefined, work: (tools: CommandTools, by: Actor) => Promise<unknown>) {
  const context = floorOf(caller)
  const actor = actorOf(context)
  const system = asTenantSystem(caller, context)
  const pack = (await system.withClient((client) => atThisSite(client, context, packageId)))?.pack
  if (!pack || !can(actor, SHIPPING_PACK, { companyId: pack.companyId, siteId: context.siteId })) throw notHere()
  if (!can(actor, SHIPPING_PACKAGES_PROPOSE, { companyId: pack.companyId, siteId: context.siteId })) throw new ForbiddenError()
  await command(system, { name, idempotencyKey: idempotencyKey ? `floor:${context.deviceId}:${idempotencyKey}`.slice(0, 128) : undefined, input: { packageId, ...body }, record: { type: 'Package', id: pack.id } }, async (tools) => {
    if (!(await atThisSite(tools.tx, context, packageId))) throw notHere()
    await work(tools, { side: 'FLOOR', userId: null, workerId: context.actorId })
    return { packageId: pack.id }
  })
  const after = await system.withClient((client) => readPackage(client, pack.id))
  return { package: (await viewOf(caller, [after!]))[0]! }
}

/** POST /floor/packages/:packageId/swap: the same piece of another order, at once. */
export const swap = (caller: CommandCaller, packageId: string, body: { readonly lineId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity?: number | undefined }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.swap', body, idempotencyKey, (tools, by) => swapSamePiece(tools, packageId, { lineId: body.lineId, quantity: body.quantity, instead: { salesOrderLineId: body.salesOrderLineId, size: body.size } }, by, 'en'))

/** POST /floor/packages/:packageId/propose: another piece, or without it: the office answers. */
export const propose = (caller: CommandCaller, packageId: string, body: BenchProposal, idempotencyKey?: string) => act(caller, packageId, 'packages.propose', { ...body }, idempotencyKey, (tools, by) => proposeAnswer(tools, packageId, body, by, 'en'))

/** POST /floor/packages/:packageId/undo: the bench's own last act, while nothing happened after it. */
export const undo = (caller: CommandCaller, packageId: string, body: { readonly stepId: string }, idempotencyKey?: string) => act(caller, packageId, 'packages.undoBench', body, idempotencyKey, (tools, by) => undoLast(tools, packageId, body.stepId, by, 'en'))

/**
 * GET /floor/packages/:packageId/piece?code=: the card of a basket in the hand. Of this package, or one that could stand in for a missing
 * piece; every other basket — of another customer, another product, unknown — gets the one answer "This piece is not for this box."
 */
export async function pieceInHand(caller: CommandCaller, packageId: string, code: string) {
  const context = floorOf(caller)
  const system = asTenantSystem(caller, context)
  return system.withClient(async (client) => {
    const here = await atThisSite(client, context, packageId)
    if (!here) throw notHere()
    const { pack } = here
    const boxed = inBoxes(here.boxes)
    const typed = code.trim().toUpperCase()
    const basket = await client.bundle.findFirst({ where: { siteId: context.siteId, status: { not: 'VOID' }, OR: [{ code: typed }, { code: code.trim() }] }, select: { code: true, quantity: true, workOrderSize: { select: { partyId: true, salesOrderLineId: true, size: true } } } })
    const cell = basket?.workOrderSize
    if (!basket || !cell?.salesOrderLineId || cell.partyId !== pack.partyId) refused('NOT_FOR_THIS_BOX')
    const piece = { salesOrderLineId: cell.salesOrderLineId, size: cell.size }
    const names = await pieceNames(client, pack.partyId, [piece.salesOrderLineId, ...pack.lines.map((line) => line.salesOrderLineId)])
    const name = names.get(piece.salesOrderLineId)
    if (!name) refused('NOT_FOR_THIS_BOX')
    const view = { salesOrderLineId: piece.salesOrderLineId, sizeKey: piece.size, styleId: name.styleId, colourwayId: name.colourwayId, name: name.styleName, colour: name.colourName, size: shownSize(name, piece.size) }
    const nature = (line: { salesOrderLineId: string; size: string }) => {
      const of = names.get(line.salesOrderLineId)
      return of ? { styleId: of.styleId, colourwayId: of.colourwayId, size: line.size, kind: of.kind, madeToMeasure: of.madeToMeasure } : null
    }
    const mine = nature(piece)!
    const lines = pack.lines.filter((line) => line.place === 'FACTORY').map(lineFacts)
    const asked = lines.find((line) => sendsNow(line).some((share) => pieceKey(share) === pieceKey(piece)) || (waitsFor(line) > 0 && pieceKey(line) === pieceKey(piece)))
    if (asked) return { basket: basket.code, piece: view, quantity: basket.quantity, lineId: asked.id, fits: 'ASKED' as const }
    // It could stand in for a piece that is not in yet: the same one also for one that is waited for, another one never (that was agreed).
    const open = lines.filter((line) => benchPieces(line, boxed) > 0)
    const same = open.find((line) => ((of) => of !== null && isSamePiece(of, mine))(nature(line)))
    if (same) return { basket: basket.code, piece: view, quantity: basket.quantity, lineId: same.id, fits: 'SAME' as const }
    const other = open.find((line) => line.answer !== 'WAIT_UNTIL' && ((of) => of !== null && !of.madeToMeasure && !mine.madeToMeasure && isSameKind(of, mine))(nature(line)))
    if (other) return { basket: basket.code, piece: view, quantity: basket.quantity, lineId: other.id, fits: 'OTHER' as const }
    refused('NOT_FOR_THIS_BOX')
  })
}
