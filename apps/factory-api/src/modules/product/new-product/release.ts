import { ConflictError } from '@nexus/factory-domain/core/errors'
import { PRODUCT_BOM_RELEASE, PRODUCT_RELEASE_OVERRIDE } from '@nexus/factory-domain/product/bom/permissions'
import { NOTHING_STOPS, mayStayEmpty } from '@nexus/factory-domain/product/new-product/rules'
import { releaseGate } from '@nexus/factory-domain/product/release/gate'
import type { CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { ownDay } from '../../../core/today'
import { findRevision, STYLE_COLUMNS } from '../bom/store'
import { releaseRevisionInCommand } from '../bom/revisions'
import { mayWrite } from '../materials/store'
import { loadGate, type Reader } from '../release/facts'

/** Who may put a product into use with something still empty: the release, and going on past an empty part. */
export const mayReleaseOpen = (context: RequestContext, companyId: string | null): boolean => mayWrite(actorOf(context), PRODUCT_BOM_RELEASE, companyId) && mayWrite(actorOf(context), PRODUCT_RELEASE_OVERRIDE, companyId)

/**
 * The draft goes into use in the press that made or filled it. What is empty may stay empty (factory-domain new-product NOTHING_STOPS: a tick
 * passes each). Anything else that stops a release (the law's class or leather, a blocked material, nothing to make) leaves it a DRAFT, and
 * the answer says why: the product is made all the same. The gate is read first, so a release that would be refused writes nothing.
 */
export async function releaseOpenInCommand(tools: CommandTools, styleId: string, revisionId: string): Promise<{ readonly released: boolean; readonly stops: { readonly code: string; readonly words: string }[] }> {
  const style = await tools.tx.style.findUniqueOrThrow({ where: { id: styleId }, select: STYLE_COLUMNS })
  const revision = await findRevision(tools.tx, styleId, revisionId)
  const gate = releaseGate((await loadGate(tools.tx as Reader, style, revision, { today: await ownDay(tools.tx, style.companyId, tools.now), actor: null })).facts)
  const stops = gate.blockers.filter((blocker) => !mayStayEmpty(blocker.code)).map((blocker) => ({ code: blocker.code as string, words: blocker.message }))
  if (stops.length > 0) return { released: false, stops: stops.filter((stop, index) => stops.findIndex((one) => one.code === stop.code) === index) }
  const view = await releaseRevisionInCommand(tools, styleId, revisionId, { version: revision.version, override: { reason: '', codes: [...NOTHING_STOPS], ticked: [...NOTHING_STOPS] } })
  if (view.revision.status !== 'RELEASED') throw new ConflictError('The product was changed at the same time: load it again.', 'Il prodotto è cambiato nello stesso momento: rileggilo.')
  return { released: true, stops: [] }
}
