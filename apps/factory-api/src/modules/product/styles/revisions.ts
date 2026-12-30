import { ConflictError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CreateRevisionBody, RevisionView } from '@nexus/factory-domain/product/styles/contracts'
import { newRevisionRefusal, nextRevisionNumber } from '@nexus/factory-domain/product/styles/revisions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { contextOf, isUniqueViolation, lockStyle, readStyle, REVISION_COLUMNS, revisionViewOf } from './store'
import { assertMayOverrideEditRule, editRuleCheck } from '../lifecycle/edit-rule'
import { passChecks } from '../../../platform/overrides/overrides'
import { assertMayEditDraft } from '../drafts/may-edit' // owb-pd1 1.4

/**
 * A style's revisions (plan A1 §2.5): the list, and the DRAFT shell of the next one (number and change note), which the
 * BOM and routing steps (B-W1-13, B-W1-14) fill, copy a released revision into, and release. One open DRAFT per style;
 * none on an archived style. The style row is locked first, so two starts number their revisions one after the other.
 */

/** The style's revisions, newest first. */
export async function listRevisions(caller: CommandCaller, styleId: string): Promise<RevisionView[]> {
  await readStyle(caller, styleId)
  const rows = await caller.withClient((client) => client.styleRevision.findMany({ where: { styleId }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } }))
  return rows.map(revisionViewOf)
}

/** product.styles.createRevision: the next revision, DRAFT, empty. */
export async function createRevision(caller: CommandCaller, styleId: string, body: CreateRevisionBody, idempotencyKey?: string): Promise<RevisionView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  // owb-pd1 1.4: "Start revision n" — product.styles.manage, or the designer (the revision written is a new DRAFT).
  assertMayEditDraft(context, seen.companyId, 'DRAFT')
  assertMayOverrideEditRule(context, seen.companyId, body.override) // owr-s4-eb (E12)

  const { result } = await command(caller, { name: 'product.styles.createRevision', idempotencyKey, input: { styleId, ...body } }, async (tools) => createRevisionInCommand(tools, styleId, body)).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('Another version was started at the same time: load the style again.', 'Un’altra versione è cominciata nello stesso momento: rileggi il modello.')
    throw error
  })
  return result
}

/**
 * A new DRAFT revision of a style inside the caller's command: the style locked, the lifecycle's edit rule, the next number, its audit
 * rows and its event. owr-s4-f8: "Start revision n" here, and revision 1 of a design the portal asks for (product/portal-designs).
 */
export async function createRevisionInCommand(tools: CommandTools, styleId: string, body: CreateRevisionBody): Promise<RevisionView> {
  const { tx, now } = tools
  const style = await lockStyle(tx, styleId)
  const revisions = await tx.styleRevision.findMany({ where: { styleId }, select: { revision: true, status: true } })
  const refusal = newRevisionRefusal(style.status, revisions)
  if (refusal) throw new ConflictError(refusal)
  // B-W2b-221: a new revision under the edit rule of the style's lifecycle state. owr-s4-eb (BLOCKS.md E12): "Start anyway" past its
  // CHANGE_ORDER / BLOCKED stop with a reason (the override kit; the right is checked before the command).
  const rule = await editRuleCheck(tx, styleId, 'NEW_REVISION')
  await passChecks(tools, rule ? [rule] : [], body.override)
  const id = newId()
  const revision = nextRevisionNumber(revisions)
  const row = await tx.styleRevision.create({
    data: { id, styleId, revision, status: 'DRAFT', changeNote: body.changeNote ?? null, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
    select: REVISION_COLUMNS,
  })
  tools.audit({ recordType: 'StyleRevision', recordId: id, companyId: style.companyId, after: { styleId, revision, status: 'DRAFT', changeNote: row.changeNote } })
  tools.audit({ recordType: 'Style', recordId: styleId, companyId: style.companyId, after: { revision: { id, revision, status: 'DRAFT' } } })
  tools.emit({ type: 'style.revision_created', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, revisionId: id, revision } })
  return revisionViewOf(row)
}
