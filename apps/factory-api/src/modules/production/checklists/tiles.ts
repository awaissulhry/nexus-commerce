import type { MarkedStep } from '@nexus/factory-domain/production/instructions/rules'
import type { MoveFact } from '@nexus/factory-domain/production/baskets/place'
import type { RouteMarks } from '@nexus/factory-domain/production/baskets/route'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { pointsNotOnIt, tilesOnIt } from '@nexus/factory-domain/quality/final/on-garment'
import type { ChecklistCode } from '@nexus/factory-domain/quality/final/rules'
import { CHECK_TILES, checkedBasketOf, firstLookOpen, firstLookTiles, freshTicks, PACKING_TILES, passStepOf, sentBackAt, withTiles, type LookTile, type PointTile, type TileStep } from '@nexus/factory-domain/quality/final/tiles'
import { checkWayOf, lotLeavesPackaging, standingChecksOf, type CheckWay } from '../../quality/final/basket-check'
import type { OperationRow, Reader } from '../scans/store'
import { stepsOfOperation, type TickRow } from './store'

/**
 * The steps of ONE basket at an operation: the operation's own (./store stepsOfOperation), with the tiles of the final check among them
 * (factory-domain quality/final/tiles).
 *
 *   at the quality step where a basket is passed and released in one act: the tiles of the nine points a garment shows before it is packed
 *       — unless the garments are checked on the inspection's own page (`way`: a sampling plan, a check of the whole lot under way).
 *       Only the points this garment has (`notOnIt`: the others, factory-domain quality/final/on-garment).
 *   at a packing step: the tiles of the hang tag, the paper for the user and the bag, when the check that stands for the basket said
 *       nothing about them (a check signed with all its answers did: nothing is asked twice; no check yet: the full check asks them).
 *
 * The ticks that count are those made since the basket was last sent back (`fresh`): a basket that comes back is looked at again.
 */

export type BasketStep = MarkedStep & TileStep

export interface BasketStepsPlace {
  readonly workOrder: { readonly id: string; readonly styleId: string; readonly companyId: string }
  /** The basket's OWN route (production/baskets/route): the work order's steps with its route edits. */
  readonly route: readonly (OperationRow & RouteMarks)[]
  readonly operationId: string
  readonly bundleId: string
  readonly moves: readonly MoveFact[]
}

export interface BasketSteps {
  readonly steps: BasketStep[]
  readonly tiles: readonly PointTile[]
  /** At the step where a basket is passed and released: how it is checked. Null: another step. */
  readonly way: CheckWay | null
  /** The points of the final check that this garment has not: nobody is asked them, and the record says that they are not on it. */
  readonly notOnIt: readonly ChecklistCode[]
  /** The ticks that count at a step with tiles were made after this (null: every one). */
  readonly since: Date | null
}

/** The points of the check that the garments of a work order have not. */
async function notOnItOf(db: Reader, workOrder: BasketStepsPlace['workOrder']): Promise<ChecklistCode[]> {
  const style = await db.style.findUnique({ where: { id: workOrder.styleId }, select: { ppeCategory: true, protectionSaid: true, productType: true } })
  const made = await db.workOrder.findUnique({ where: { id: workOrder.id }, select: { styleRevisionId: true } })
  const lines = made?.styleRevisionId ? await db.bomLine.findMany({ where: { revisionId: made.styleRevisionId }, select: { item: { select: { kind: true, isPpeComponent: true } } } }) : []
  return pointsNotOnIt({
    protects: style === null || protects(style),
    kinds: lines.length === 0 ? null : new Set(lines.map((line) => line.item.kind)),
    protectivePart: lines.some((line) => line.item.isPpeComponent),
    productType: style?.productType ?? 'JACKET',
  })
}

async function tilesAt(db: Reader, place: BasketStepsPlace): Promise<Pick<BasketSteps, 'tiles' | 'way' | 'notOnIt'>> {
  const operation = place.route.find((entry) => entry.id === place.operationId)
  if (operation && operation.id === passStepOf(place.route)?.id) {
    // A basket of cut parts is no garment yet: its Done stays a Done.
    const part = (await db.bundle.findUnique({ where: { id: place.bundleId }, select: { part: true } }))?.part ?? null
    const way: CheckWay = part ? { way: 'PAGE', why: 'PART', inspectionId: null } : await checkWayOf(db, place.workOrder, place.bundleId)
    if (way.way !== 'TILES') return { tiles: [], way, notOnIt: [] }
    const notOnIt = await notOnItOf(db, place.workOrder)
    return { tiles: tilesOnIt(CHECK_TILES, notOnIt), way, notOnIt }
  }
  if (operation?.workCentreKind === 'PACKING') {
    const check = (await standingChecksOf(db, [checkedBasketOf(place.bundleId, place.route, place.moves)])).get(place.bundleId)
    return { tiles: (check ? !check.answersPackaging : await lotLeavesPackaging(db, place.workOrder.id)) ? PACKING_TILES : [], way: null, notOnIt: [] }
  }
  return { tiles: [], way: null, notOnIt: [] }
}

export async function basketStepsAt(db: Reader, place: BasketStepsPlace, language?: string | null): Promise<BasketSteps> {
  const own = await stepsOfOperation(db, place.operationId, language)
  const { tiles, way, notOnIt } = await tilesAt(db, place)
  return { steps: withTiles(own, tiles, language).map((step) => ({ icon: null, critical: false, ...step })), tiles, way, notOnIt, since: sentBackAt(place.moves, place.route, place.operationId) }
}

/** The ticks that count at a step with tiles: those made since the basket was last sent back. A step with none: every tick, as before. */
export const ticksThatCount = <Tick extends TickRow>(steps: Pick<BasketSteps, 'tiles' | 'since'>, ticks: readonly Tick[]): Tick[] => (steps.tiles.length > 0 ? freshTicks(ticks, steps.since) : [...ticks])

/**
 * What somebody must have looked at before a Done is taken at the step where a basket is passed: the words of the refusal, and the tiles with
 * their points. ONE answer for who refuses (scans/hooks/checklist.ts) and for who shows it (./views.ts), so that whoever is refused can always
 * answer it there, wherever the basket stands. Null: this step asks nothing of it.
 */
export function firstLookAt(at: Pick<BasketSteps, 'steps' | 'way' | 'notOnIt'>, ticks: readonly TickRow[]): { readonly tiles: LookTile[]; readonly open: { readonly message: string; readonly messageIt: string; readonly fix: string } | null } | null {
  return at.way?.way === 'TILES' ? { tiles: firstLookTiles(at.steps, ticks), open: firstLookOpen(at.steps, ticks, at.notOnIt) } : null
}

/** The tile a tick names by its code (one beside a photo step carries `_POINTS`: tiles.ts withTiles); undefined: a step of the routing. */
export const tileOfCode = (code: string): PointTile | undefined => [...CHECK_TILES, ...PACKING_TILES].find((tile) => tile.code === code || `${tile.code}_POINTS` === code)
