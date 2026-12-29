import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { USED_COMMAND } from '@nexus/factory-domain/inventory/stock-now/acts'
import { basketShare } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { standingKey, standingScans } from '@nexus/factory-domain/production/scans/rules'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../../core/command'
import { lockWorkOrderIssues, readAtWorkOrder, readPickHeader, type PickHeader } from '../../inventory/issue/store'
import { choiceFor, giveForWork, namesOf, type WorkMaterial } from '../../inventory/stock-now/for-work'
import { readBundle } from '../bundles/store'
import { floorOf, scanWorkOrder } from '../scans/access'
import { readBundleScans, readOperations } from '../scans/store'
import { departmentLooks, stepDepartments } from './store'

/**
 * "ALL USED?": the one question where a basket was cut, after its Done. The leather, the lining and what else is cut leave the stock with it,
 * so the stock says what is there without anybody going to an office page. The number stands there from the plan of the work: this basket's
 * share, never what the work was given before ("Give all to this work", a hide scanned at the cutting table). Yes, or another number.
 *
 *   asked once    an answered basket has its moves (their key names it), so it is not asked again on any tablet
 *   never a stop  the basket went on before the question: an answer that is lost, or not given, holds nothing up; the work's page in the office
 *                 still says what it did not get
 *   which lot     a part of a protective garment is traced by its lot: with several lots here nobody guesses, it is left out and given as it
 *                 always was (its hide scanned, or the warehouse). Another material goes the oldest lot first
 *   who           production.scan, as the Done itself, at the device's own site; whoever said it takes it back (inventory stock-now/acts)
 */

/** Cut from the piece at the cutting table; zips, thread, protectors and labels are given with the kit. */
const CUT_KINDS: ReadonlySet<string> = new Set(['LEATHER', 'TEXTILE', 'LINING', 'MEMBRANE', 'PADDING'])
/** The fixed number of the cutting department. */
export const CUTTING_NUMBER = 2
const USED_WORDS = 'Said used where it was cut.'
const USED_MS = 60_000

const prefixOf = (bundleId: string): string => `${USED_COMMAND}:${bundleId}~`
type Reads = Pick<CommandTools, 'tx' | 'context'>

interface UsedFacts {
  readonly work: PickHeader
  readonly answered: boolean
  readonly materials: readonly (WorkMaterial & { /** This basket's share of the plan. */ readonly planned: string })[]
}

/** What this basket would be asked now. Read again inside the command, under the work's issue lock. */
async function usedFacts({ tx }: Reads, bundleId: string, workOrderId: string): Promise<UsedFacts | null> {
  const bundle = await readBundle(tx, bundleId)
  const work = await readPickHeader(tx, workOrderId)
  if (!bundle || !work || bundle.workOrderId !== work.id || !ISSUABLE_STATUSES.includes(work.status)) return null
  const operations = await readOperations(tx, work.id)
  const departments = await stepDepartments(tx, work.id, operations, await departmentLooks(tx))
  const standing = standingScans(await readBundleScans(tx, bundle.id))
  // Asked once it is cut: its cutting step is reported.
  if (!operations.some((operation) => departments.get(operation.id)?.number === CUTTING_NUMBER && standing.has(standingKey(bundle.id, operation.id)))) return null
  const answered = (await tx.stockMove.count({ where: { siteId: work.siteId, workOrderId: work.id, idempotencyKey: { startsWith: prefixOf(bundle.id) }, reversalOfId: null, reversals: { none: {} } } })) > 0
  const cell = await tx.workOrderSize.findUnique({ where: { id: bundle.workOrderSizeId }, select: { quantity: true } })
  const parted = await tx.bundle.aggregate({ where: { parentBundleId: bundle.id, status: { not: 'VOID' } }, _sum: { quantity: true } })
  const pieces = Math.max(0, bundle.quantity - (parted._sum.quantity ?? 0))
  const rows = await tx.workOrderMaterial.groupBy({ by: ['itemId', 'itemColourId'], where: { workOrderId: work.id, workOrderSizeId: bundle.workOrderSizeId }, _sum: { baseQuantity: true } })
  const { kinds } = await namesOf(tx, rows)
  const cut = rows.filter((row) => CUT_KINDS.has(kinds.get(row.itemId) ?? ''))
  const whole = await tx.workOrderMaterial.groupBy({ by: ['itemId', 'itemColourId'], where: { workOrderId: work.id, itemId: { in: cut.map((row) => row.itemId) } }, _sum: { baseQuantity: true } })
  const at = await readAtWorkOrder(tx, work.siteId, work.id)
  const sum = (values: readonly { toString(): string }[]) => values.reduce<InstanceType<typeof Dec>>((all, value) => all.plus(value.toString()), ZERO)
  const materials = cut
    .map((row) => {
      const same = (other: { readonly itemId: string; readonly itemColourId: string | null }) => other.itemId === row.itemId && other.itemColourId === row.itemColourId
      const still = sum(whole.filter(same).map((other) => other._sum.baseQuantity ?? 0)).minus(sum(at.filter(same).map((held) => held.quantity)))
      const planned = basketShare((row._sum.baseQuantity ?? 0).toString(), cell?.quantity ?? 0, pieces, quantityText(still))
      return { itemId: row.itemId, itemColourId: row.itemColourId, needs: planned, planned }
    })
    .sort((a, b) => `${a.itemId}|${a.itemColourId ?? ''}`.localeCompare(`${b.itemId}|${b.itemColourId ?? ''}`))
  return { work, answered, materials }
}

/** The basket at the device's own site, its work one this floor may report for (else not a basket of this site). */
async function basketHere(caller: CommandCaller, bundleId: string) {
  const context = floorOf(caller)
  const unknown = () => new NotFoundError('Not a basket of this site: scan its ticket.', 'Non è un cesto di questo stabilimento: scansiona il suo cartellino.')
  const bundle = isUuid(bundleId) ? await caller.withClient((db) => readBundle(db, bundleId)) : null
  if (!bundle || bundle.siteId !== context.siteId) throw unknown()
  await scanWorkOrder(caller, bundle.workOrderId, PRODUCTION_SCAN)
  return bundle
}

const rulesOf = (item: { readonly isPpeComponent: boolean }) => ({ oldestFirst: !item.isPpeComponent, partly: true })

/** GET /production/baskets/:bundleId/used */
export async function askUsed(caller: CommandCaller, bundleId: string) {
  const bundle = await basketHere(caller, bundleId)
  return caller.withClient(async (db) => {
    const reads = { tx: db as CommandTools['tx'], context: caller.factoryContext! } as Reads
    const facts = await usedFacts(reads, bundle.id, bundle.workOrderId)
    const asks: { itemId: string; itemColourId: string | null; name: string; colour: string | null; uom: Uom; quantity: string; hides: number }[] = []
    if (facts && !facts.answered) {
      const known = await namesOf(reads.tx, facts.materials)
      for (const material of facts.materials) {
        const item = known.items.get(material.itemId)
        if (!item || !new Dec(material.needs).gt(0)) continue
        const { choice } = await choiceFor(reads, facts.work, material, item, rulesOf(item))
        // Nothing can leave the stock with a yes: it is not asked (a lot to choose, none here).
        if ('leftOut' in choice || choice.take.length === 0) continue
        asks.push({ itemId: item.id, itemColourId: material.itemColourId, name: item.name, colour: material.itemColourId ? (known.colours.get(material.itemColourId) ?? null) : null, uom: item.baseUom as Uom, quantity: material.planned, hides: choice.take.filter((part) => part.hideId !== null).length })
      }
    }
    return { bundleId: bundle.id, code: bundle.code, asks }
  })
}

export interface SayUsedBody {
  readonly materials?: readonly { readonly itemId: string; readonly itemColourId?: string | null | undefined; readonly quantity: string }[] | undefined
}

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
      const said = new Map((body.materials ?? []).map((row) => [`${row.itemId}|${row.itemColourId ?? ''}`, row.quantity]))
      const materials = facts.materials.map((row) => ({ itemId: row.itemId, itemColourId: row.itemColourId, needs: said.get(`${row.itemId}|${row.itemColourId ?? ''}`) ?? row.needs }))
      const done = await giveForWork(tools, { tenantId, work: facts.work, materials, rulesOf, key: `${prefixOf(bundle.id)}${idempotencyKey ?? `g-${newId()}`}`, permission: PRODUCTION_SCAN, used: USED_WORDS })
      tools.audit({
        action: 'production.basketUsed',
        recordType: 'WorkOrder',
        recordId: facts.work.id,
        companyId: facts.work.companyId,
        siteId: facts.work.siteId,
        after: { bundleId: bundle.id, planned: facts.materials.map(({ itemId, itemColourId, planned }) => ({ itemId, itemColourId, planned })), given: done.given.map(({ itemId, itemColourId, quantity, hides }) => ({ itemId, itemColourId, quantity, hides })), leftOut: done.leftOut.map(({ itemId, itemColourId, why }) => ({ itemId, itemColourId, why })) },
      })
      return { ...done, before: false }
    },
    { ...COMMAND_SETTINGS, timeoutMs: USED_MS },
  )
  return result
}
