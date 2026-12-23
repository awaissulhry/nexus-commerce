import { bundleFlow, type Flow, type FlowRework } from '@nexus/factory-domain/production/bundles/split'
import { standingScans, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { readBundleScans, readOperationsOf } from '../scans/store'
import type { Reader } from './store'

/**
 * The flow of a split bundle (B-W2a-13; MES-071, MES-126): what B-W1-42's scan rules read for a bundle that was split,
 * split off another one, or sent back for rework (factory-domain production/bundles/split.ts `bundleFlow`). The ONE hook
 * the scans module calls (modules/production/scans scans.ts report and correction ask, corrections.ts approval (W2b,
 * B-W2b-10: capped at a split parent's live garments), outside.ts, views.ts card; W2b's WIP reads the same flow in
 * factory-domain production/scans/wip): it hands the bundle's live garments
 * and its standing scans as the cap reads them, and why no scan takes it now (every garment in an open rework).
 *
 * Reads as the caller (the floor at its own site; row-level security keeps it there): the bundle's parent and children,
 * the reworks that name it, and for a child the parent's scans (its flow first: a child of a child goes up the chain).
 * Inside the scan's command it reads under the scan's locks (the work order's issue lock taken shared, the bundle's scan
 * lock), so a split, a rework or a scan of one bundle do not cross: a split takes the issue lock exclusively.
 */

interface FlowBundle {
  readonly id: string
  readonly code: string
  readonly quantity: number
}

/**
 * The flows of many bundles (the boards): two reads for all of them, and the full read above only of those that were split, split off or sent to
 * rework. `standing` holds every bundle's own standing scans.
 */
export async function bundleFlowsOf<S extends ScanFact>(db: Reader, bundles: readonly (FlowBundle & { readonly workOrderId: string; readonly parentBundleId: string | null })[], operationsOf: ReadonlyMap<string, readonly ScanOperation[]>, standing: ReadonlyMap<string, S>): Promise<Map<string, Pick<Flow<S>, 'quantity' | 'standing'>>> {
  const ids = bundles.map((bundle) => bundle.id)
  const split = await db.bundle.findMany({ where: { parentBundleId: { in: ids } }, select: { parentBundleId: true } })
  const mended = await db.reworkOrder.findMany({ where: { bundleId: { in: ids }, status: { not: 'CANCELLED' } }, select: { bundleId: true } })
  const own = new Set([...split.map((row) => row.parentBundleId), ...mended.map((row) => row.bundleId), ...bundles.filter((bundle) => bundle.parentBundleId !== null).map((bundle) => bundle.id)])
  const out = new Map<string, Pick<Flow<S>, 'quantity' | 'standing'>>()
  for (const bundle of bundles) out.set(bundle.id, own.has(bundle.id) ? await bundleFlowOf(db, bundle, operationsOf.get(bundle.workOrderId) ?? [], new Map([...standing].filter(([, scan]) => scan.bundleId === bundle.id))) : { quantity: bundle.quantity, standing: standing as Map<string, S> })
  return out
}

/**
 * The standing reports that say WHERE these baskets stand: their own, and of a part that was split off also the ones its basket had before (its flow,
 * as its own page reads it). Every reader of a place asks with this; a part read by its own reports alone stands at the first step.
 */
export async function standingWithBasket<S extends ScanFact>(db: Reader, bundles: readonly { readonly id: string }[], operationsOf: ReadonlyMap<string, readonly ScanOperation[]>, standing: ReadonlyMap<string, S>): Promise<Map<string, S>> {
  const parts = bundles.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: bundles.map((bundle) => bundle.id) }, parentBundleId: { not: null } }, select: { id: true, code: true, quantity: true, workOrderId: true, parentBundleId: true } })
  return withParts(standing, parts, parts.length === 0 ? new Map() : await bundleFlowsOf(db, parts, operationsOf, standing))
}
/** The same, of baskets whose flows were read already. */
export function withParts<S extends ScanFact>(standing: ReadonlyMap<string, S>, bundles: readonly { readonly id: string; readonly parentBundleId: string | null }[], flows: ReadonlyMap<string, Pick<Flow<S>, 'standing'>>): Map<string, S> {
  return new Map([...standing, ...bundles.flatMap((bundle) => (bundle.parentBundleId === null ? [] : [...(flows.get(bundle.id)?.standing ?? [])]))])
}

/** What stands of the parts that were split off, by part: their own reports, and the ones their basket had before the split. A basket that is no part is not here. */
export async function standingOfParts(db: Reader, bundles: readonly (FlowBundle & { readonly workOrderId: string; readonly parentBundleId: string | null })[]) {
  const parts = bundles.filter((bundle) => bundle.parentBundleId !== null)
  const operations = parts.length === 0 ? new Map<string, ScanOperation[]>() : await readOperationsOf(db, [...new Set(parts.map((part) => part.workOrderId))])
  const out = new Map<string, Flow<Awaited<ReturnType<typeof readBundleScans>>[number]>['standing']>()
  for (const part of parts) out.set(part.id, (await bundleFlowOf(db, part, operations.get(part.workOrderId) ?? [], standingScans(await readBundleScans(db, part.id)))).standing)
  return out
}

async function reworksOf(db: Reader, bundleId: string): Promise<FlowRework[]> {
  return db.reworkOrder.findMany({
    where: { bundleId, status: { not: 'CANCELLED' } },
    select: { id: true, status: true, quantity: true, goodQuantity: true, reasonCode: true, foundAtOperationId: true, reworkAtOperationId: true, sourceScanId: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

/** The bundle's flow; `standing` its own standing scans (the caller read them). Depth: a split of a split goes up the chain. */
export async function bundleFlowOf<S extends ScanFact>(db: Reader, bundle: FlowBundle, operations: readonly ScanOperation[], standing: ReadonlyMap<string, S>, depth = 0): Promise<Flow<S>> {
  const row = await db.bundle.findUnique({ where: { id: bundle.id }, select: { parentBundleId: true, createdAt: true } })
  const children = await db.bundle.findMany({ where: { parentBundleId: bundle.id }, select: { quantity: true, status: true } })
  const reworks = await reworksOf(db, bundle.id)
  let parent: { id: string; standing: ReadonlyMap<string, S> } | null = null
  if (row?.parentBundleId && depth < 8) {
    const above = await db.bundle.findUnique({ where: { id: row.parentBundleId }, select: { id: true, code: true, quantity: true } })
    if (above) {
      // The parent's scans with the same columns as the caller's (a synthetic entry is a copy of one of them).
      const scans = (await readBundleScans(db, above.id)) as unknown as S[]
      const flow = await bundleFlowOf(db, above, operations, standingScans(scans), depth + 1)
      parent = { id: above.id, standing: flow.standing }
    }
  }
  if (!row?.parentBundleId && children.length === 0 && reworks.length === 0) return { quantity: bundle.quantity, standing: new Map(standing), refusal: null }
  return bundleFlow({ bundle: { ...bundle, createdAt: row?.createdAt ?? new Date(0) }, operations, standing, children, reworks, parent })
}
