import { ConflictError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { styleMachine } from '@nexus/factory-domain/product/styles/rules'
import { command, type CommandCaller } from '../../../core/command'
import { mayDesign, mayManage } from '../drafts/may-edit'
import { contextOf, readStyle } from '../styles/store'

/**
 * POST /product/new-product/:styleId/undo — "Undo" of "Make it": the product goes to the archive, as long as nobody ordered it. Nothing is
 * deleted; its page brings it back. Who: whoever may archive a product, or the person who made this one and may make drafts (their own press
 * taken back, nothing more). A product an order, a quote, a work order or the portal names already stays: 409 in words.
 */
export async function undoLike(caller: CommandCaller, styleId: string, idempotencyKey?: string): Promise<{ readonly product: { readonly id: string; readonly version: number } }> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  const made = await caller.withClient((db) => db.style.findUniqueOrThrow({ where: { id: styleId }, select: { createdById: true } }))
  if (!mayManage(context, seen.companyId, PRODUCT_STYLES_MANAGE) && !(mayDesign(context, seen.companyId) && context.audience === 'office' && made.createdById === context.actorId)) throw new ForbiddenError('Only the person who made it, or the production manager, takes a new product back.', 'Un prodotto nuovo lo annulla solo chi l’ha fatto, o il responsabile della produzione.')
  const { result } = await command(
    caller,
    { name: 'product.undoLike', idempotencyKey, input: { styleId }, record: { type: 'Style', id: styleId, transition: { machine: styleMachine, to: 'ARCHIVED', facts: async () => ({ releasedRevision: false }) } } },
    async (tools) => {
      const { tx, record } = tools
      const used = (await tx.salesOrderLine.count({ where: { styleId } })) + (await tx.portalOrderRequestLine.count({ where: { styleId } })) + (await tx.quoteLine.count({ where: { styleId } })) + (await tx.workOrder.count({ where: { styleId } }))
      if (used > 0) throw new ConflictError('An order names this product already: it stays. Archive it on its page when nobody needs it.', 'Un ordine usa già questo prodotto: resta. Quando non serve più a nessuno, archivialo nella sua pagina.')
      tools.audit({ recordType: 'Style', recordId: styleId, companyId: seen.companyId, before: { status: record!.from }, after: { status: 'ARCHIVED', undone: 'product.makeLike' } })
      tools.emit({ type: 'style.status_changed', subject: styleId, companyId: seen.companyId, payload: { styleId, code: seen.code, status: 'ARCHIVED' } })
      return { product: { id: styleId, version: (await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { version: true } })).version } }
    },
  )
  return result
}
