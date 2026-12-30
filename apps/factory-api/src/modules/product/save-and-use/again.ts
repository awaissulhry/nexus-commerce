import { ConflictError } from '@nexus/factory-domain/core/errors'
import { PRODUCT_BOM_MANAGE, PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { copyRevisionInCommand } from '../bom/revisions'
import { assertMayWrite, contextOf, isUniqueViolation, lockStyleRow, readRevisionFor } from '../bom/store'
import { assertMayEditDraft } from '../drafts/may-edit'
import type { AgainBody, SavedView } from './contract'
import { changedSince } from './since'
import { askForTheCheck, assertMayPass, editRulePart, ordersFor, versionStarted } from './save'
import { overrideFor, putIntoUse } from './use'

/**
 * POST /product/styles/:styleId/revisions/:revisionId/use-again — "Go back to this one", and the Undo of "Save and use it": an old version is
 * in use again, in ONE press. No version is deleted and none changes: the old one is copied into the next number, and that one goes into use;
 * the orders that are not printed yet take it. An Undo names the version it takes back: when somebody saved after it, theirs is never wiped out;
 * the answer says who and when. Who: who may change a product and put a version into use.
 */
export async function useAgain(caller: CommandCaller, target: { readonly styleId: string; readonly revisionId: string }, body: AgainBody, idempotencyKey?: string): Promise<SavedView> {
  const context = contextOf(caller)
  const { styleId, revisionId } = target
  const { style } = await readRevisionFor(caller, styleId, revisionId)
  assertMayEditDraft(context, style.companyId, 'DRAFT', PRODUCT_BOM_MANAGE)
  assertMayWrite(context, PRODUCT_BOM_RELEASE, style.companyId)
  assertMayPass(context, style.companyId, body.override)

  const { result } = await command(caller, { name: 'product.useAgain', idempotencyKey, input: { styleId, revisionId, ...body } }, async (tools) => {
    const { tx } = tools
    await lockStyleRow(tx, styleId)
    const old = await tx.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { status: true, revision: true } })
    if (old.status !== 'OBSOLETE') throw new ConflictError(old.status === 'RELEASED' ? `Version ${old.revision} is the one in use.` : `Version ${old.revision} was never in use: put it into use.`, old.status === 'RELEASED' ? `La versione ${old.revision} è quella in uso.` : `La versione ${old.revision} non è mai stata in uso: mettila in uso.`)
    const started = await tx.styleRevision.findFirst({ where: { styleId, status: 'DRAFT' }, select: { revision: true } })
    if (started) throw versionStarted(started.revision)
    const was = await tx.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true, revision: true } })
    if (body.instead && was?.id !== body.instead) throw await changedSince(tools, was)
    const editRule = editRulePart(body.override)
    const id = await copyRevisionInCommand(tools, styleId, revisionId, { ...(body.note ? { changeNote: body.note } : {}), ...(editRule ? { override: editRule } : {}) })
    const used = await putIntoUse(tools, styleId, id, overrideFor(context, style.companyId, body.override))
    return { version: await tx.styleRevision.findUniqueOrThrow({ where: { id }, select: { id: true, revision: true, version: true } }), used: true, made: true, was, ...ordersFor(context, used.orders), certificates: used.certificates.map((number) => ({ number })) }
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('Somebody changed this product at the same time: load it again.', 'Qualcuno ha cambiato questo prodotto nello stesso momento: rileggilo.')
    throw error
  })
  return { ...result, asked: null, askFailed: false, check: await askForTheCheck(caller, styleId, result.certificates.length > 0 ? (body.checkAsk ?? null) : undefined, result.version.revision, idempotencyKey) }
}
