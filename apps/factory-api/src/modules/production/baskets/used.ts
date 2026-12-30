import { ConflictError, inWords, NotFoundError, said, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { USED_COMMAND } from '@nexus/factory-domain/inventory/stock-now/acts'
import { basketShare, muchMore, type LeftOutWhy } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { standingKey, standingScans } from '@nexus/factory-domain/production/scans/rules'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../../core/command'
import { lockWorkOrderIssues, readAtWorkOrder, readPickHeader, type PickHeader } from '../../inventory/issue/store'
import { choiceFor, codesOf, giveForWork, namesOf, placesOf, type WorkMaterial } from '../../inventory/stock-now/for-work'
import { substitutesOf } from '../../inventory/substitutions/store'
import { heldByQualityHolds } from '../../quality/holds/stock'
import { readBundle } from '../bundles/store'
import { floorOf, scanWorkOrder } from '../scans/access'
import { readBundleScans, readOperations } from '../scans/store'
import { assertDesignOpen } from './design'
import { asUnknownBasket, departmentLooks, NOT_A_BASKET_WORDS, stepDepartments } from './store'

/**
 * "ALL USED?": the one question where a basket was cut, after its Done. The leather, the lining and what else is cut leave the stock with it,
 * so the stock says what is there without anybody going to an office page. The number stands there from the plan of the work: this basket's
 * share, never what the work was given before ("Give all to this work", a hide scanned at the cutting table). Yes, or another number.
 *
 *   asked once    an answered basket has its moves (their key names it), so it is not asked again on any tablet
 *   never a stop  the basket went on before the question: an answer that is lost, or not given, holds nothing up; the work's page in the office
 *                 still says what it did not get
 *   which hide    a hide goes whole and is written as cut by its number: the question names it, and who cut another one says which. Of several
 *                 lots nobody guesses: the person says the hide
 *   a slip        far more than the plan is asked once more (stock-now/for-work muchMore), here too: nobody empties the stock with a comma
 *   which lot     a part of a protective garment is traced by its lot: with several lots here nobody guesses, it is left out and given as it
 *                 always was (its hide scanned, or the warehouse). Another material goes the oldest lot first
 *   who           production.scan, as the Done itself, at the device's own site; whoever said it takes it back (inventory stock-now/acts). An order
 *                 for named people says its materials to them and to its leader only, as its design
 */

/** Cut from the piece at the cutting table; zips, thread, protectors and labels are given with the kit. */
const CUT_KINDS: ReadonlySet<string> = new Set(['LEATHER', 'TEXTILE', 'LINING', 'MEMBRANE', 'PADDING'])
/** The fixed number of the cutting department. */
export const CUTTING_NUMBER = 2
const USED_WORDS = 'Said used where it was cut.'
const USED_MS = 60_000

const prefixOf = (bundleId: string): string => `${USED_COMMAND}:${bundleId}~`
type Reads = Pick<CommandTools, 'tx' | 'context'>

const sum = (values: readonly { toString(): string }[]) => values.reduce<InstanceType<typeof Dec>>((all, value) => all.plus(value.toString()), ZERO)

interface CutFacts {
  readonly work: PickHeader
  /** A cutting step of it is reported; and all of them are (one work cuts the leather, another the lining). */
  readonly isCut: boolean
  readonly allCut: boolean
  readonly answered: boolean
  readonly materials: readonly (WorkMaterial & { /** This basket's share of the plan, less what the work was given before. */ readonly planned: string; /** The whole share. */ readonly share: string })[]
  /** What the work holds now, per lot and hide. */
  readonly at: Awaited<ReturnType<typeof readAtWorkOrder>>
  /** What is cut in the place of a material, by name. */
  readonly insteadOf: (material: Pick<WorkMaterial, 'itemId' | 'itemColourId'>) => readonly string[]
}

/** The steps of the work that the cutting department does. */
async function cuttingSteps(db: CommandTools['tx'], workOrderId: string): Promise<string[]> {
  const operations = await readOperations(db, workOrderId)
  const departments = await stepDepartments(db, workOrderId, operations, await departmentLooks(db))
  return operations.filter((operation) => departments.get(operation.id)?.number === CUTTING_NUMBER).map((operation) => operation.id)
}

/** What is cut for this basket, by the plan. Read again inside the command, under the work's issue lock. */
async function cutFacts({ tx }: Reads, bundleId: string, workOrderId: string): Promise<CutFacts | null> {
  const bundle = await readBundle(tx, bundleId)
  const work = await readPickHeader(tx, workOrderId)
  if (!bundle || !work || bundle.workOrderId !== work.id || !ISSUABLE_STATUSES.includes(work.status)) return null
  const cutting = await cuttingSteps(tx, work.id)
  const standing = standingScans(await readBundleScans(tx, bundle.id))
  const isDone = (operationId: string) => standing.has(standingKey(bundle.id, operationId))
  const answered = (await tx.stockMove.count({ where: { siteId: work.siteId, workOrderId: work.id, idempotencyKey: { startsWith: prefixOf(bundle.id) }, reversalOfId: null, reversals: { none: {} } } })) > 0
  const cell = await tx.workOrderSize.findUnique({ where: { id: bundle.workOrderSizeId }, select: { quantity: true } })
  const parted = await tx.bundle.aggregate({ where: { parentBundleId: bundle.id, status: { not: 'VOID' } }, _sum: { quantity: true } })
  const pieces = Math.max(0, bundle.quantity - (parted._sum.quantity ?? 0))
  const rows = await tx.workOrderMaterial.groupBy({ by: ['itemId', 'itemColourId'], where: { workOrderId: work.id, workOrderSizeId: bundle.workOrderSizeId }, _sum: { baseQuantity: true } })
  const { kinds } = await namesOf(tx, rows)
  const cut = rows.filter((row) => CUT_KINDS.has(kinds.get(row.itemId) ?? ''))
  const whole = await tx.workOrderMaterial.groupBy({ by: ['itemId', 'itemColourId'], where: { workOrderId: work.id, itemId: { in: cut.map((row) => row.itemId) } }, _sum: { baseQuantity: true } })
  const at = await readAtWorkOrder(tx, work.siteId, work.id)
  const substitutes = await substitutesOf(tx, work.id)
  const materials = cut
    .map((row) => {
      const same = (other: { readonly itemId: string; readonly itemColourId: string | null }) => other.itemId === row.itemId && other.itemColourId === row.itemColourId
      const still = sum(whole.filter(same).map((other) => other._sum.baseQuantity ?? 0)).minus(sum(at.filter(same).map((held) => held.quantity))).minus(substitutes(row)?.amount ?? ZERO)
      const shareOf = (most: string) => basketShare((row._sum.baseQuantity ?? 0).toString(), cell?.quantity ?? 0, pieces, most)
      const planned = shareOf(quantityText(still))
      return { itemId: row.itemId, itemColourId: row.itemColourId, needs: planned, planned, share: shareOf((row._sum.baseQuantity ?? 0).toString()) }
    })
    .sort((a, b) => `${a.itemId}|${a.itemColourId ?? ''}`.localeCompare(`${b.itemId}|${b.itemColourId ?? ''}`))
  return { work, isCut: cutting.some(isDone), allCut: cutting.length > 0 && cutting.every(isDone), answered, materials, at, insteadOf: (material) => substitutes(material)?.names ?? [] }
}

/** What this basket would be asked now: once it is cut. */
async function usedFacts(reads: Reads, bundleId: string, workOrderId: string): Promise<CutFacts | null> {
  const facts = await cutFacts(reads, bundleId, workOrderId)
  return facts?.isCut ? facts : null
}

/** Does quality hold one of these lots or hides, or was one of the lots stopped since it was given? */
async function onHoldNow(tx: Reads['tx'], held: readonly { readonly lotId: string | null; readonly hideId: string | null }[]): Promise<boolean> {
  const lotIds = held.flatMap((row) => row.lotId ?? [])
  const holds = await heldByQualityHolds(tx, { lotIds, hideIds: held.map((row) => row.hideId) })
  if (holds.lots.size + holds.hides.size > 0) return true
  return lotIds.length > 0 && (await tx.lot.count({ where: { id: { in: lotIds }, qualityStatus: { not: 'RELEASED' } } })) > 0
}

/** The basket at the device's own site, its work one this floor may report for (else not a basket of this site), and one this person may know. */
async function basketHere(caller: CommandCaller, bundleId: string) {
  const context = floorOf(caller)
  const bundle = isUuid(bundleId) ? await caller.withClient((db) => readBundle(db, bundleId)) : null
  if (!bundle || bundle.siteId !== context.siteId) throw new NotFoundError(NOT_A_BASKET_WORDS)
  await asUnknownBasket(NOT_A_BASKET_WORDS, () => scanWorkOrder(caller, bundle.workOrderId, PRODUCTION_SCAN))
  await assertDesignOpen(caller, context, { bundleId: bundle.id, workOrderId: bundle.workOrderId }, said('This order is need to know: ask your team leader for its materials.', 'Quest’ordine è solo per le persone indicate: chiedi i materiali al tuo capo squadra.'), (db) => cuttingSteps(db, bundle.workOrderId))
  return bundle
}

/** Leather kept hide by hide is written as cut by its own number: with several lots here a person says which one. */
const rulesOf = (item: { readonly isPpeComponent: boolean; readonly tracking: string }) => ({ oldestFirst: !item.isPpeComponent && item.tracking !== 'HIDE', partly: true })

/** So many hides are offered to choose from; another one is said by its number in the warehouse. */
const MOST_HIDES = 200

/** GET /production/baskets/:bundleId/used */
export async function askUsed(caller: CommandCaller, bundleId: string) {
  const bundle = await basketHere(caller, bundleId)
  return caller.withClient(async (db) => {
    const reads = { tx: db as CommandTools['tx'], context: caller.factoryContext! } as Reads
    const facts = await usedFacts(reads, bundle.id, bundle.workOrderId)
    const asks: UsedAsk[] = []
    if (facts && !facts.answered) {
      const known = await namesOf(reads.tx, facts.materials)
      for (const material of facts.materials) {
        const item = known.items.get(material.itemId)
        if (!item || !new Dec(material.needs).gt(0)) continue
        const { choice, free, lying } = await choiceFor(reads, facts.work, material, item, rulesOf(item))
        const byHide = item.tracking === 'HIDE'
        const take = 'leftOut' in choice ? [] : choice.take
        // Nothing can leave the stock with an answer: it is not asked (a lot to choose, none here). A hide is chosen by its number.
        if (take.length === 0 && !(byHide && free.length > 0)) continue
        const offered = byHide ? [...free].sort((a, b) => Number(take.some((part) => part.hideId === b.hideId)) - Number(take.some((part) => part.hideId === a.hideId))).slice(0, MOST_HIDES) : []
        const at = new Map(offered.map((part) => [part.hideId, placesOf(part, lying)]))
        const codes = await codesOf(reads.tx, { lotIds: offered.map((part) => part.lotId), hideIds: offered.map((part) => part.hideId), placeIds: [...at.values()].flat() })
        asks.push({
          itemId: item.id,
          itemColourId: material.itemColourId,
          name: item.name,
          colour: material.itemColourId ? (known.colours.get(material.itemColourId) ?? null) : null,
          uom: item.baseUom as Uom,
          planned: material.planned,
          quantity: quantityText(sum(take.map((part) => part.quantity))),
          byHide,
          hideIds: take.flatMap((part) => part.hideId ?? []),
          hides: offered.map((part) => ({ hideId: part.hideId!, code: codes.hides([part.hideId])[0] ?? '?', quantity: part.quantity, lot: codes.lots([part.lotId])[0] ?? null, place: codes.places(at.get(part.hideId) ?? [])[0] ?? null })),
        })
      }
    }
    return { bundleId: bundle.id, code: bundle.code, asks, answered: facts?.answered ?? false }
  })
}

/**
 * GET /production/baskets/:bundleId/cut-from — before the first cut: which material, how much for this basket, from which lot, and where it
 * lies. What the work was given already names its own lots; else what would go to it now. With several lots of a protective part, or none
 * here, it says so: who cuts asks the warehouse, and never guesses. No price, nobody's name.
 */
export async function askCutFrom(caller: CommandCaller, bundleId: string) {
  const bundle = await basketHere(caller, bundleId)
  return caller.withClient(async (db) => {
    const reads = { tx: db as CommandTools['tx'], context: caller.factoryContext! } as Reads
    const facts = await cutFacts(reads, bundle.id, bundle.workOrderId)
    const materials: CutFromLine[] = []
    if (facts && !facts.allCut) {
      const known = await namesOf(reads.tx, facts.materials)
      for (const material of facts.materials) {
        const item = known.items.get(material.itemId)
        if (!item || !new Dec(material.share).gt(0)) continue
        const instead = [...facts.insteadOf(material)]
        const line = { instead, itemId: item.id, itemColourId: material.itemColourId, name: item.name, colour: material.itemColourId ? (known.colours.get(material.itemColourId) ?? null) : null, uom: item.baseUom as Uom, quantity: material.share }
        // Given already: it is with this work, cut from its own lots. Needed no more and nothing of it here: another material stands for it.
        if (!new Dec(material.needs).gt(0)) {
          const held = facts.at.filter((row) => row.itemId === item.id && row.itemColourId === material.itemColourId && new Dec(row.quantity).gt(0))
          if (held.length === 0) {
            if (instead.length > 0) materials.push({ ...line, given: false, hides: 0, why: null, lots: [], hideCodes: [], places: [] })
            continue
          }
          const codes = await codesOf(reads.tx, { lotIds: held.map((row) => row.lotId), hideIds: held.map((row) => row.hideId), placeIds: [] })
          // Given yesterday, and on hold since: it is not cut, wherever it lies.
          materials.push({ ...line, given: true, hides: 0, why: (await onHoldNow(reads.tx, held)) ? 'ON_HOLD' : null, lots: codes.lots(held.map((row) => row.lotId)), hideCodes: codes.hides(held.map((row) => row.hideId)), places: [] })
          continue
        }
        const { choice, lying } = await choiceFor(reads, facts.work, material, item, rulesOf(item))
        const take = 'leftOut' in choice ? [] : choice.take
        const placeIds = take.flatMap((part) => placesOf(part, lying))
        const codes = await codesOf(reads.tx, { lotIds: take.map((part) => part.lotId), hideIds: take.map((part) => part.hideId), placeIds })
        materials.push({
          ...line,
          given: false,
          hides: take.filter((part) => part.hideId !== null).length,
          why: 'leftOut' in choice ? choice.leftOut : new Dec(choice.short).gt(0) ? 'SHORT' : null,
          lots: codes.lots(take.map((part) => part.lotId)),
          hideCodes: codes.hides(take.map((part) => part.hideId)),
          places: codes.places(placeIds),
        })
      }
    }
    return { bundleId: bundle.id, code: bundle.code, materials }
  })
}

interface CutFromLine {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly name: string
  readonly colour: string | null
  readonly uom: Uom
  readonly quantity: string
  readonly instead: string[]
  readonly given: boolean
  readonly hides: number
  readonly lots: string[]
  readonly hideCodes: string[]
  readonly places: string[]
  readonly why: LeftOutWhy | null
}

interface UsedAsk {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly name: string
  readonly colour: string | null
  readonly uom: Uom
  readonly planned: string
  readonly quantity: string
  readonly byHide: boolean
  readonly hideIds: string[]
  readonly hides: { readonly hideId: string; readonly code: string; readonly quantity: string; readonly lot: string | null; readonly place: string | null }[]
}

export interface SayUsedBody {
  readonly materials?: readonly { readonly itemId: string; readonly itemColourId?: string | null | undefined; readonly quantity?: string | undefined; readonly hideIds?: readonly string[] | undefined }[] | undefined
  /** Far more than the plan, and the person said it is right. */
  readonly sure?: boolean | undefined
}

const pathed = (path: string, said: ReturnType<typeof inWords>): [string, [{ path: string } & ReturnType<typeof inWords>]] => [said.message, [{ path, ...said }]]

/** POST /production/baskets/:bundleId/used */
export async function sayUsed(caller: CommandCaller, bundleId: string, body: SayUsedBody, idempotencyKey?: string) {
  const bundle = await basketHere(caller, bundleId)
  const { tenantId } = floorOf(caller)
  const { result } = await runCommand(
    caller,
    { name: USED_COMMAND, idempotencyKey, input: { bundleId, ...body } },
    async (tools) => {
      await lockWorkOrderIssues(tools.tx, tenantId, bundle.workOrderId)
      const facts = await usedFacts(tools, bundle.id, bundle.workOrderId)
      if (!facts) throw new ConflictError('This basket is not cut any more, or its work is closed: nothing was taken from the stock.', 'Questo cesto non risulta più tagliato, o il suo lavoro è chiuso: dal magazzino non è uscito nulla.')
      // Two tablets, or the answer sent twice: the first one stands.
      if (facts.answered) {
        tools.audit({ action: 'production.basketUsed', recordType: 'WorkOrder', recordId: facts.work.id, companyId: facts.work.companyId, siteId: facts.work.siteId, after: { bundleId: bundle.id, answeredBefore: true } })
        return { actId: null, given: [], leftOut: [], before: true }
      }
      const keyed = (row: { readonly itemId: string; readonly itemColourId?: string | null | undefined }) => `${row.itemId}|${row.itemColourId ?? ''}`
      const said = new Map((body.materials ?? []).map((row, index) => [keyed(row), { ...row, path: `body/materials/${index}` }]))
      const { items } = await namesOf(tools.tx, facts.materials)
      const materials = facts.materials.map(({ itemId, itemColourId, needs, planned }): WorkMaterial => {
        const answer = said.get(keyed({ itemId, itemColourId }))
        if (!answer) return { itemId, itemColourId, needs }
        const byHide = items.get(itemId)?.tracking === 'HIDE'
        if (byHide && !answer.hideIds && new Dec(answer.quantity ?? '0').gt(0)) throw new ValidationError(...pathed(`${answer.path}/hideIds`, inWords('Say which hide was cut.', 'Di’ quale pelle hai tagliato.')))
        if (answer.hideIds) return { itemId, itemColourId, needs, hideIds: answer.hideIds }
        const quantity = answer.quantity ?? needs
        if (!body.sure && muchMore(quantity, planned)) throw new ValidationError(...pathed(`${answer.path}/quantity`, inWords('This is more than twice the plan. Is it right?', 'È più del doppio del piano. È giusto?')))
        return { itemId, itemColourId, needs: quantity }
      })
      const done = await giveForWork(tools, { tenantId, work: facts.work, materials, rulesOf, key: `${prefixOf(bundle.id)}${idempotencyKey ?? `g-${newId()}`}`, permission: PRODUCTION_SCAN, used: USED_WORDS })
      tools.audit({
        action: 'production.basketUsed',
        recordType: 'WorkOrder',
        recordId: facts.work.id,
        companyId: facts.work.companyId,
        siteId: facts.work.siteId,
        after: { bundleId: bundle.id, planned: facts.materials.map(({ itemId, itemColourId, planned }) => ({ itemId, itemColourId, planned })), given: done.given.map(({ itemId, itemColourId, quantity, hides, hideCodes }) => ({ itemId, itemColourId, quantity, hides, hideCodes })), leftOut: done.leftOut.map(({ itemId, itemColourId, why }) => ({ itemId, itemColourId, why })) },
      })
      return { ...done, before: false }
    },
    { ...COMMAND_SETTINGS, timeoutMs: USED_MS },
  )
  return result
}
