import { inWords, ConflictError, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { PRODUCT_BOM_MANAGE, PRODUCT_BOM_RELEASE, PRODUCT_RELEASE_OVERRIDE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_CHANGES_OVERRIDE } from '@nexus/factory-domain/product/changes/permissions'
import { CHANGE_ORDER_RELEASE_CODES } from '@nexus/factory-domain/product/release/gate'
import { PRODUCT_ROUTING_MANAGE } from '@nexus/factory-domain/product/routing/permissions'
import { EDIT_RULE_OVERRIDABLE } from '@nexus/factory-domain/product/lifecycle/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { addLineInCommand, changeLineInCommand, removeLineInCommand } from '../bom/lines'
import { copyRevisionInCommand } from '../bom/revisions'
import { assertMayWrite, contextOf, isUniqueViolation, lockStyleRow, readRevisionFor } from '../bom/store'
import { assertMayEditDraft } from '../drafts/may-edit'
import { assertMayOverrideEditRule } from '../lifecycle/edit-rule'
import { saveRouteStepsInCommand } from '../routing/save'
import { askInTheSamePress } from '../new-product/ask'
import type { SaveBody, SavedView } from './contract'
import { overrideFor, putIntoUse } from './use'
import type { OrderPlan } from './orders'
import { maySeeOrder } from './who'

/**
 * POST /product/styles/:styleId/save-and-use — a product is changed where it stands: its route and its materials, in ONE press. Of the version
 * in use the app makes the next one itself (a copy: ../bom/revisions), writes the changes into it and puts it into use; a started version
 * takes the changes and goes into use as it is. `use: false` keeps it started, for somebody else to look at (a designer's only way: who may
 * put a version into use holds product.bom.release), and `ask` writes them a card. All or nothing: a refusal leaves the version in use as it was, and the page keeps what
 * the person typed. Orders with pieces still to print take the new version in the same press; what is in work keeps its own, and so does an
 * order whose customer said yes to something else (./orders.ts; the page shows them before the press: ./look.ts). A change of what a
 * certificate covers opens its check, and who does it gets a card.
 *
 * Stops: what is empty may stay empty (./use.ts); every other stop of the release asks as the release asks (409 `override/<CODE>`), and so
 * does the full way of a factory that lets products change only by a change order. A version somebody started stands in the way: 409
 * `refusal/VERSION_STARTED`; the page opens it.
 */
export async function saveAndUse(caller: CommandCaller, styleId: string, body: SaveBody, idempotencyKey?: string): Promise<SavedView> {
  const context = contextOf(caller)
  const { style, revision } = await readRevisionFor(caller, styleId, body.revisionId)
  assertMaySave(context, style.companyId, revision.status, body)

  const { result } = await command(caller, { name: 'product.saveAndUse', idempotencyKey, input: { styleId, ...body } }, async (tools) => {
    const { tx } = tools
    const seen = await versionSeen(tools, styleId, body)
    const was = await tx.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true, revision: true } })

    const target = await writeVersion(tools, styleId, seen, body)
    const used = body.use ? await putIntoUse(tools, styleId, target, overrideFor(context, style.companyId, body.override), body.orders) : { orders: [], certificates: [] }

    const version = await tx.styleRevision.findUniqueOrThrow({ where: { id: target }, select: { id: true, revision: true, version: true } })
    return { version, used: body.use, made: target !== seen.id, was: was && was.id !== target ? was : null, ...ordersFor(context, used.orders), certificates: used.certificates.map((number) => ({ number })) }
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('Somebody changed this product at the same time: load it again.', 'Qualcuno ha cambiato questo prodotto nello stesso momento: rileggilo.')
    throw error
  })
  // The card for who puts it into use, in the same press.
  const { asked, askFailed } = await askInTheSamePress(caller, styleId, !body.use && body.ask ? [{ what: 'RELEASE', title: body.ask }] : [], idempotencyKey)
  const check = await askForTheCheck(caller, styleId, result.certificates.length > 0 ? (body.checkAsk ?? null) : undefined, result.version.revision, idempotencyKey)
  return { ...result, asked: asked[0]?.name ?? null, askFailed, check }
}

/** The version on the person's screen, locked, as they saw it. */
export async function versionSeen({ tx }: CommandTools, styleId: string, body: Pick<SaveBody, 'revisionId' | 'version'>): Promise<{ readonly id: string; readonly revision: number; readonly status: string }> {
  await lockStyleRow(tx, styleId)
  const seen = await tx.styleRevision.findUniqueOrThrow({ where: { id: body.revisionId }, select: { id: true, revision: true, version: true, status: true } })
  if (seen.status === 'OBSOLETE') throw new ConflictError(`Version ${seen.revision} is not in use any more: load the product again.`, `La versione ${seen.revision} non è più in uso: rileggi il prodotto.`)
  if (seen.version !== body.version) throw new ConflictError('Somebody changed this product at the same time: load it again.', 'Qualcuno ha cambiato questo prodotto nello stesso momento: rileggilo.')
  return seen
}

/** The changes written: into a copy of the version in use, or into the started one as it stands. Answers the version that holds them. */
export async function writeVersion(tools: CommandTools, styleId: string, seen: { readonly id: string; readonly status: string }, body: SaveBody): Promise<string> {
  let target = seen.id
  let same: SameParts = { step: (id) => id, line: (id) => id }
  if (seen.status === 'RELEASED') {
    const started = await tools.tx.styleRevision.findFirst({ where: { styleId, status: 'DRAFT' }, select: { revision: true } })
    if (started) throw versionStarted(started.revision)
    const editRule = editRulePart(body.override)
    target = await copyRevisionInCommand(tools, styleId, seen.id, { ...(body.note ? { changeNote: body.note } : {}), ...(editRule ? { override: editRule } : {}) })
    same = await partsOf(tools, seen.id, target)
  }
  if (body.materials) await writeMaterials(tools, styleId, target, body.materials, same)
  if (body.route) await writeRoute(tools, styleId, target, body.route, same)
  return target
}

/** The orders as this person may see them: another brand's order moves with the product all the same, and is not counted here. */
export function ordersFor(context: RequestContext, orders: readonly OrderPlan[]): Pick<SavedView, 'ordersMoved' | 'ordersStayed'> {
  const actor = actorOf(context)
  const mine = orders.filter((order) => maySeeOrder(actor, order))
  return {
    ordersMoved: mine.filter((order) => order.why === null).length,
    ordersStayed: mine.flatMap((order) => (order.why === null ? [] : [{ id: order.id, number: order.number, version: order.version, yesTo: order.yesTo, why: order.why }])),
  }
}

/** A card for who checks the certificate, in the same press. `title` undefined: nothing to check; null: the page sent no words of its own. */
export async function askForTheCheck(caller: CommandCaller, styleId: string, title: string | null | undefined, revision: number, idempotencyKey?: string): Promise<SavedView['check']> {
  if (title === undefined) return null
  const { asked, askFailed } = await askInTheSamePress(caller, styleId, [{ what: 'CERTIFICATE', title: title ?? `Version ${revision} changes what the certificate covers: check it` }], idempotencyKey ? `${idempotencyKey}.check` : undefined)
  return { asked: asked[0]?.name ?? null, failed: askFailed }
}

/** The rights of the press, each asked before anything is written. */
export function assertMaySave(context: RequestContext, companyId: string | null, status: 'DRAFT' | 'RELEASED' | 'OBSOLETE', body: SaveBody): void {
  const materials = body.materials !== undefined
  if (!materials && body.route === undefined && status !== 'DRAFT') throw new ValidationError('Nothing is changed.', [{ path: 'body', ...inWords('Change the route or a material first.', 'Prima cambia il percorso o un materiale.') }], 'Non è cambiato niente.')
  if (body.route !== undefined) assertMayWrite(context, PRODUCT_ROUTING_MANAGE, companyId)
  // The version written is a new one, or a started one: nobody works with it yet.
  if (materials || status !== 'DRAFT') assertMayEditDraft(context, companyId, 'DRAFT', PRODUCT_BOM_MANAGE)
  if (body.use) assertMayWrite(context, PRODUCT_BOM_RELEASE, companyId)
  assertMayPass(context, companyId, body.override)
}

/** Going on past a stop is a right of its own, as at the release itself. */
export function assertMayPass(context: RequestContext, companyId: string | null, override: SaveBody['override']): void {
  const codes = override?.codes ?? []
  assertMayOverrideEditRule(context, companyId, editRulePart(override))
  if (codes.some((code) => CHANGE_ORDER_RELEASE_CODES.has(code))) assertMayWrite(context, PRODUCT_CHANGES_OVERRIDE, companyId)
  if (codes.some((code) => !CHANGE_ORDER_RELEASE_CODES.has(code) && !EDIT_RULE_OVERRIDABLE.has(code))) assertMayWrite(context, PRODUCT_RELEASE_OVERRIDE, companyId)
}

/** The part of the person's "do it anyway" that a new version asks; the rest is the release's. */
export function editRulePart(override: SaveBody['override']): SaveBody['override'] {
  const codes = (override?.codes ?? []).filter((code) => EDIT_RULE_OVERRIDABLE.has(code))
  return override && codes.length > 0 ? { ...override, codes, ...(override.ticked ? { ticked: override.ticked.filter((code) => codes.includes(code)) } : {}) } : undefined
}

export const versionStarted = (revision: number): DomainError => {
  const words = { en: `Version ${revision} is started already: change that one, or take it out first.`, it: `La versione ${revision} è già iniziata: modifica quella, o toglila prima.` }
  return new DomainError('conflict', words.en, [{ path: 'refusal/VERSION_STARTED', message: words.en, words }], { en: words.en, it: words.it })
}

/** The steps and materials the page named, as the new version has them. */
interface SameParts {
  readonly step: (id: string) => string | undefined
  readonly line: (id: string) => string | undefined
}

/** A copy keeps every place: a step and a material of the old version are the ones at the same place in the new one. */
async function partsOf({ tx }: CommandTools, from: string, to: string): Promise<SameParts> {
  const places = async (model: 'step' | 'line') => {
    const read = (revisionId: string) => (model === 'step' ? tx.routingOperation.findMany({ where: { revisionId }, select: { id: true, seq: true } }) : tx.bomLine.findMany({ where: { revisionId }, select: { id: true, seq: true } }))
    const next = new Map((await read(to)).map((row) => [row.seq, row.id]))
    return new Map((await read(from)).map((row) => [row.id, next.get(row.seq)]))
  }
  const steps = await places('step')
  const lines = await places('line')
  return { step: (id) => steps.get(id), line: (id) => lines.get(id) }
}

const countOf = async (tools: CommandTools, revisionId: string): Promise<number> => (await tools.tx.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { version: true } })).version

/** One change of the list: its refusal names its place in the list, so the page marks the row. */
async function each<Row>(rows: readonly Row[] | undefined, at: string, write: (row: Row) => Promise<void>): Promise<void> {
  for (const [index, row] of (rows ?? []).entries()) {
    await write(row).catch((error: unknown) => {
      if (error instanceof ValidationError) throw new ValidationError(error.message, (error.issues ?? []).map((issue) => ({ ...issue, path: `${at}/${index}/${issue.path.replace(/^body\/?/, '')}`.replace(/\/$/, '') })))
      throw error
    })
  }
}

async function writeMaterials(tools: CommandTools, styleId: string, revisionId: string, materials: NonNullable<SaveBody['materials']>, same: SameParts): Promise<void> {
  const lineOf = (id: string): string => {
    const line = same.line(id)
    if (!line) throw new ConflictError('A material on the page is gone: load the product again.', 'Un materiale della pagina non c’è più: rileggi il prodotto.')
    return line
  }
  await each(materials.remove, 'body/materials/remove', async (id) => removeLineInCommand(tools, styleId, revisionId, lineOf(id), await countOf(tools, revisionId)))
  await each(materials.change, 'body/materials/change', async ({ lineId, isMain, ...change }) => changeLineInCommand(tools, { styleId, revisionId, lineId: lineOf(lineId) }, await countOf(tools, revisionId), change, isMain))
  await each(materials.add, 'body/materials/add', async (line) => void (await addLineInCommand(tools, styleId, revisionId, { ...line, version: await countOf(tools, revisionId) })))
}

/** The whole route. A material that a removed department was to use is for no department then: it stays in the product. */
async function writeRoute(tools: CommandTools, styleId: string, revisionId: string, route: NonNullable<SaveBody['route']>, same: SameParts): Promise<void> {
  const steps = route.map((entry) => {
    const stepId = entry.stepId === undefined ? undefined : same.step(entry.stepId)
    if (entry.stepId !== undefined && !stepId) throw new ConflictError('A department on the page is gone: load the product again.', 'Un reparto della pagina non c’è più: rileggi il prodotto.')
    return { departmentId: entry.departmentId, ...(stepId ? { stepId } : {}), ...(entry.minutes === undefined ? {} : { minutes: entry.minutes }) }
  })
  const kept = new Set(steps.flatMap((step) => (step.stepId ? [step.stepId] : [])))
  const removed = (await tools.tx.routingOperation.findMany({ where: { revisionId }, select: { id: true, seq: true } })).filter((step) => !kept.has(step.id)).map((step) => step.seq)
  if (removed.length > 0) {
    const loose = await tools.tx.bomLine.findMany({ where: { revisionId, routingSeq: { in: removed } }, select: { id: true }, orderBy: { seq: 'asc' } })
    for (const line of loose) await changeLineInCommand(tools, { styleId, revisionId, lineId: line.id }, await countOf(tools, revisionId), { routingSeq: null })
  }
  await saveRouteStepsInCommand(tools, styleId, revisionId, { version: await countOf(tools, revisionId), steps })
}
