import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ReleaseBody } from '@nexus/factory-domain/product/bom/contracts'
import { PRODUCT_RELEASE_OVERRIDE } from '@nexus/factory-domain/product/bom/permissions'
import { NOTHING_STOPS } from '@nexus/factory-domain/product/new-product/rules'
import type { CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { releaseRevisionInCommand } from '../bom/revisions'
import { mayWrite } from '../materials/store'
import { takeNewVersion, type OrderPlan, type OrderTicks } from './orders'

/** What a version has empty may stay empty (new-product NOTHING_STOPS: the page says each on "What is still open"); any other stop asks as the release does. */
export function overrideFor(context: RequestContext, companyId: string | null, asked: OverrideInput | null | undefined): ReleaseBody['override'] {
  if (!mayWrite(actorOf(context), PRODUCT_RELEASE_OVERRIDE, companyId)) return asked ? { reason: asked.reason, codes: [...asked.codes], ...(asked.ticked ? { ticked: [...asked.ticked] } : {}) } : undefined
  // Without words the person ticked every code they sent.
  const ticked = asked ? (asked.ticked ?? (asked.reason === '' ? asked.codes : [])) : []
  return { reason: asked?.reason ?? '', codes: [...new Set([...NOTHING_STOPS, ...(asked?.codes ?? [])])], ticked: [...new Set([...NOTHING_STOPS, ...ticked])] }
}

export interface PutIntoUse {
  /** Every order that waited, on whatever version: it took the new one, or why not. */
  readonly orders: readonly OrderPlan[]
  /** The certificates that the change touches: a check of each is open now (compliance/type-changes), by number. */
  readonly certificates: readonly string[]
}

/** A draft goes into use, and the orders that are not printed yet take it (./orders says which). */
export async function putIntoUse(tools: CommandTools, styleId: string, revisionId: string, override: ReleaseBody['override'], ticks?: OrderTicks): Promise<PutIntoUse> {
  const { tx } = tools
  const draft = await tx.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { id: true, revision: true, version: true } })
  await releaseRevisionInCommand(tools, styleId, revisionId, { version: draft.version, ...(override ? { override } : {}) })
  const reviews = await tx.typeChangeReview.findMany({ where: { revisionId, status: 'OPEN' }, select: { certificate: { select: { number: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return { orders: await takeNewVersion(tools, styleId, draft, ticks), certificates: [...new Set(reviews.map((review) => review.certificate.number))] }
}
