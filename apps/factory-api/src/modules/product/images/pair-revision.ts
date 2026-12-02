import type { FactoryClient } from '@nexus/factory-db'

/**
 * owr-s2-pairs (the lead 2026-12-02, after S4's owr-s4-32 — the Owner's 21A: product pictures marked Front / Back): the ONE revision
 * whose marked pictures a line's front + back pair may show, by the portal sheet's rule (product/sheet portalSheetOf + pictureFilesOf,
 * owr-s4-20c): the line's OWN revision (SalesOrderLine.styleRevisionId — released, or obsolete since: what the order is made to), else
 * the style's newest RELEASED one; null: none, and then only the style's pictures of no revision. NEVER a DRAFT revision: a picture of a
 * draft revision reaches no pair — the portal's (sales/portal-orders/line-pictures.ts linePairsFor) nor the office sheet's
 * (sales/orders/sheet-pairs.ts). A line that is no order line (a request's) has no own revision.
 */
export async function pairRevisionsOf(client: Pick<FactoryClient, 'salesOrderLine' | 'styleRevision'>, lines: readonly { readonly id: string; readonly styleId: string }[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (lines.length === 0) return out
  const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
  const pinned = await client.salesOrderLine.findMany({ where: { id: { in: unique(lines.map((line) => line.id)) } }, select: { id: true, styleRevisionId: true } })
  const ownOf = new Map(pinned.flatMap((row) => (row.styleRevisionId ? [[row.id, row.styleRevisionId] as const] : [])))
  // The line's own revision counts once released (RELEASED, or OBSOLETE since); never a DRAFT.
  const shown = ownOf.size > 0 ? await client.styleRevision.findMany({ where: { id: { in: unique([...ownOf.values()]) }, status: { in: ['RELEASED', 'OBSOLETE'] } }, select: { id: true, styleId: true } }) : []
  const styleOfShown = new Map(shown.map((row) => [row.id, row.styleId]))
  const newest = new Map<string, string>()
  const released = await client.styleRevision.findMany({ where: { styleId: { in: unique(lines.map((line) => line.styleId)) }, status: 'RELEASED' }, select: { id: true, styleId: true }, orderBy: { revision: 'desc' } })
  for (const row of released) if (!newest.has(row.styleId)) newest.set(row.styleId, row.id)
  for (const line of lines) {
    const own = ownOf.get(line.id)
    out.set(line.id, own !== undefined && styleOfShown.get(own) === line.styleId ? own : (newest.get(line.styleId) ?? null))
  }
  return out
}

/** The revisions a batch of lines reads (for the picture read's filter): every non-null one. */
export const pairRevisionSet = (revisions: ReadonlyMap<string, string | null>): ReadonlySet<string> => new Set([...revisions.values()].filter((id): id is string => id !== null))

/**
 * The marked pictures a line read at `revision` may show: the style's own (no revision) and that revision's — the revision's own first
 * (as pictureFilesOf), each kept in the order it came in (main first, then its place in the gallery). A draft's never: `revision` is
 * never a draft (pairRevisionsOf), and a picture of any other revision is left out.
 */
export function pairPictureRows<R extends { readonly revisionId?: string | null }>(rows: readonly R[], revision: string | null): R[] {
  const ofRevision = (row: R): string | null => row.revisionId ?? null
  return rows.filter((row) => ofRevision(row) === null || ofRevision(row) === revision).sort((a, b) => Number(ofRevision(b) !== null) - Number(ofRevision(a) !== null))
}
