import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ReleaseBody } from '@nexus/factory-domain/product/bom/contracts'
import { PRODUCT_RELEASE_OVERRIDE } from '@nexus/factory-domain/product/bom/permissions'
import { NOTHING_STOPS } from '@nexus/factory-domain/product/new-product/rules'
import type { CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { releaseRevisionInCommand } from '../bom/revisions'
import { mayWrite } from '../materials/store'
import { takeNewVersion } from './orders'

/** What a version has empty may stay empty (new-product NOTHING_STOPS: the page says each on "What is still open"); any other stop asks as the release does. */
export function overrideFor(context: RequestContext, companyId: string | null, asked: OverrideInput | null | undefined): ReleaseBody['override'] {
  if (!mayWrite(actorOf(context), PRODUCT_RELEASE_OVERRIDE, companyId)) return asked ? { reason: asked.reason, codes: [...asked.codes], ...(asked.ticked ? { ticked: [...asked.ticked] } : {}) } : undefined
  // Without words the person ticked every code they sent.
  const ticked = asked ? (asked.ticked ?? (asked.reason === '' ? asked.codes : [])) : []
  return { reason: asked?.reason ?? '', codes: [...new Set([...NOTHING_STOPS, ...(asked?.codes ?? [])])], ticked: [...new Set([...NOTHING_STOPS, ...ticked])] }
}

/** A draft goes into use, and the orders that are not printed yet take it. */
export async function putIntoUse(tools: CommandTools, styleId: string, revisionId: string, override: ReleaseBody['override']): Promise<{ readonly ordersMoved: number }> {
  const { tx } = tools
  const was = await tx.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true, revision: true } })
  const draft = await tx.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { id: true, revision: true, version: true } })
  await releaseRevisionInCommand(tools, styleId, revisionId, { version: draft.version, ...(override ? { override } : {}) })
  return { ordersMoved: was ? (await takeNewVersion(tools, styleId, was, draft)).length : 0 }
}
