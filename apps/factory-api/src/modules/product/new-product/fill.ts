import { ConflictError, DomainError } from '@nexus/factory-domain/core/errors'
import { FILL_REFUSALS, fillRefusal, matchColours, partsToCopy, type NewProductPart } from '@nexus/factory-domain/product/new-product/rules'
import { copyNoteWords, type CopyNote } from '@nexus/factory-domain/product/styles/copy'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { coverAsInCommand } from '../../compliance/certificates/cover-as'
import { coverWaits } from './cover'
import { assertMayEditDraft } from '../drafts/may-edit'
import { chosenRevision, copyPartsInCommand, partOffers, revisionsOf } from '../styles/duplicate'
import { copyPicturesOfCopy } from '../styles/duplicate-pictures'
import { createRevisionInCommand } from '../styles/revisions'
import { contextOf, findStyleRow, lockStyle, otherCustomers, readStyle } from '../styles/store'
import { askInTheSamePress, type ProductAsk } from './ask'
import { assertMayCover } from './make'
import { mayReleaseOpen, releaseOpenInCommand } from './release'

/**
 * POST /product/new-product/:styleId/fill — "From a customer's design": the draft that a Confirm or the portal made (its name, its customer,
 * the sizes and colours asked, its files) takes the route, the materials, the label and the made-to-measure set-up of a product like it, and
 * goes into use in the same press when the person may release. Never one more product: the order's line keeps naming the one it has.
 *
 *   only an empty draft   never in use, no material and no step of its own (factory-domain new-product fillRefusal): what somebody typed is
 *                         never written over
 *   its own stay          its name, customer, sizes, colours and pictures; a source's colour is matched to one of its own by the words, and
 *                         a material line of a colour it does not have is left out and said
 *   the wall              the source is one the person reaches; a colour the source has for another customer never comes along
 */
export async function fillFrom(caller: CommandCaller, styleId: string, body: { readonly fromStyleId: string; readonly parts: readonly NewProductPart[]; readonly certificate?: boolean | undefined; readonly asks?: readonly ProductAsk[] | undefined }, idempotencyKey?: string) {
  const context = contextOf(caller)
  const target = await readStyle(caller, styleId)
  const source = await readStyle(caller, body.fromStyleId)
  assertMayEditDraft(context, target.companyId, 'DRAFT')
  if (body.certificate) assertMayCover(context, target.companyId)
  const wanted = partsToCopy(body.parts)
  const { result } = await command(caller, { name: 'product.fillFrom', idempotencyKey, input: { styleId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const locked = await lockStyle(tx, styleId)
    const revisions = await tx.styleRevision.findMany({ where: { styleId }, select: { id: true, status: true, revision: true }, orderBy: { revision: 'desc' } })
    const refusal = fillRefusal({
      status: locked.status,
      revisions,
      lines: await tx.bomLine.count({ where: { styleId } }),
      steps: await tx.routingOperation.count({ where: { styleId } }),
      sameProduct: source.id === styleId,
      sameCompany: source.companyId === null || target.companyId === null || source.companyId === target.companyId,
    })
    if (refusal) throw new DomainError('conflict', FILL_REFUSALS[refusal].en, [{ path: `refusal/${refusal}`, message: FILL_REFUSALS[refusal].en, words: FILL_REFUSALS[refusal] }], { en: FILL_REFUSALS[refusal].en, it: FILL_REFUSALS[refusal].it })
    const revisionId = revisions[0]?.id ?? (await createRevisionInCommand(tools, styleId, { changeNote: otherCustomers(source, target.brandPartyId) ? 'Filled from another product.' : `Filled from ${source.code}.` })).id
    const from = await findStyleRow(tx, source.id)
    const own = await findStyleRow(tx, styleId)
    if (!from || !own) throw new ConflictError('The product was changed at the same time: load it again.', 'Il prodotto è cambiato nello stesso momento: rileggilo.')
    const revision = chosenRevision(await revisionsOf(tx, source.id), undefined)
    // A part the source does not have is not an error here: it stays empty.
    const offers = await partOffers(tx, actorOf(context), from, revision, true)
    const parts = wanted.filter((part) => offers.find((offer) => offer.part === part)?.available === true)

    const colours = { select: { id: true, name: true, colourId: true }, orderBy: [{ createdAt: 'asc' as const }, { code: 'asc' as const }] }
    const sourceColours = await tx.colourway.findMany({ where: { styleId: source.id, status: 'ACTIVE', OR: [{ brandPartyId: null }, ...(own.brandPartyId ? [{ brandPartyId: own.brandPartyId }] : [])] }, ...colours })
    const colourwayMap = matchColours(sourceColours, await tx.colourway.findMany({ where: { styleId, status: 'ACTIVE' }, ...colours }))
    const stamp = { createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null }
    const notes: CopyNote[] = []
    // The label and the planned yield stand on the revision itself; the version moves with them.
    const label = parts.includes('LABELS') ? (revision?.labelTemplateId ?? null) : null
    await tx.styleRevision.update({ where: { id: revisionId }, data: { ...(label ? { labelTemplateId: label } : {}), ...(parts.includes('BOM') ? { plannedHideYieldPct: revision?.plannedHideYieldPct ?? null } : {}), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const copied = await copyPartsInCommand(tools, { sourceStyleId: source.id, revision, parts, target: { styleId, revisionId, companyId: own.companyId }, colourwayMap, sizes: own.sizes, notes, stamp })
    const measured = parts.includes('MEASUREMENTS')
    await tx.style.update({
      where: { id: styleId },
      data: { copiedFromStyleId: source.id, copiedFromRevisionId: revision?.id ?? null, ...(measured ? { mtmAllowed: true, measurementTemplateId: own.measurementTemplateId ?? from.measurementTemplateId } : {}), version: { increment: 1 }, updatedAt: now },
      select: { id: true },
    })
    const like = { styleId: source.id, code: from.code, revisionId: revision?.id ?? null, revision: revision?.revision ?? null }
    const written = otherCustomers(source, own.brandPartyId) ? { styleId: source.id, revisionId: like.revisionId } : like
    tools.audit({ recordType: 'Style', recordId: styleId, companyId: own.companyId, before: { copiedFrom: null }, after: { filledFrom: written, parts, madeToMeasure: measured || own.mtmAllowed } })
    tools.audit({ recordType: 'StyleRevision', recordId: revisionId, companyId: own.companyId, after: { styleId, filledFrom: written, lines: copied.bomLines, routingSteps: copied.routingSteps, ...(copied.pieces ? { pieces: copied.pieces } : {}), labelTemplateId: label } })
    const use = mayReleaseOpen(context, own.companyId) ? await releaseOpenInCommand(tools, styleId, revisionId) : { released: false, stops: [] }
    const certificateWaits = body.certificate ? await coverWaits(tx, { released: use.released, fromRevisionId: revision?.id ?? null, toRevisionId: revisionId }) : null
    const certificates = body.certificate && certificateWaits === null ? await coverAsInCommand(tools, { from, to: own, colourwayMap }) : []
    const { version } = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { version: true } })
    return {
      product: { id: styleId, code: own.code, name: own.name, version },
      revisionId,
      from: like,
      ...use,
      copied: { steps: copied.routingSteps, materials: copied.bomLines, colours: colourwayMap.size, label: label !== null, pictures: 0, certificates },
      certificateWaits,
      notes: notes.map(copyNoteWords),
    }
  })
  const asked = await askInTheSamePress(caller, styleId, (body.asks ?? []).filter((one) => one.what !== 'RELEASE' || !result.released), idempotencyKey)
  // What was filled into the customer's draft is changed on its own page: there is no one press that empties it again.
  const answer = { ...result, ...asked, mayUndo: false }
  if (!body.parts.includes('PICTURES')) return answer
  // Its own pictures stay; the source's come only when it has none (copyPicturesOfCopy).
  const pictures = await copyPicturesOfCopy(caller, { sourceStyleId: source.id, copyStyleId: styleId, copyCode: result.product.code, companyId: target.companyId, sourceRevisionId: result.from.revisionId, copyRevisionId: result.revisionId }, idempotencyKey)
  return { ...answer, copied: { ...answer.copied, pictures: pictures.copied } }
}
