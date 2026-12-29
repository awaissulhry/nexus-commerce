import { randomInt } from 'node:crypto'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { partsToCopy, type NewProductPart } from '@nexus/factory-domain/product/new-product/rules'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import { copyNoteWords, leftOutNote } from '@nexus/factory-domain/product/styles/copy'
import { PRODUCT_CODE_DIGITS, productCode } from '@nexus/factory-domain/sales/other-products/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { coverAsInCommand } from '../../compliance/certificates/cover-as'
import { coverWaits } from './cover'
import { freeCode } from '../../sales/other-products/make'
import { assertMayEditDraft } from '../drafts/may-edit'
import { mayWrite } from '../materials/store'
import { chosenRevision, duplicateInCommand, partOffers, revisionsOf } from '../styles/duplicate'
import { copyPicturesOfCopy } from '../styles/duplicate-pictures'
import { createRevisionInCommand } from '../styles/revisions'
import { contextOf, findStyleRow, otherCustomers, readStyle } from '../styles/store'
import { codeTaken } from '../styles/styles'
import { askInTheSamePress, type ProductAsk } from './ask'
import { mayReleaseOpen, releaseOpenInCommand } from './release'

/**
 * POST /product/new-product — "Like one we make": the copy of a product (../styles/duplicate.ts: its sizes, its colours, the parts that are
 * ticked, its SKUs), released in the SAME command when the person may release, so it can be ordered at once. The app makes the code. One
 * press, one command: a copy that cannot be made leaves nothing behind.
 *
 * Who: whoever may make a product or write a draft of one (product.styles.manage, or the designer's product.drafts.edit: a copy is a draft
 * with a product's own frozen parts, as "Start revision" is). A designer releases nothing: the product waits for the production manager.
 * "The certificate covers it too" needs compliance.certificates.manage; nobody else's tick is taken.
 */
export interface LikeBody {
  readonly fromStyleId: string
  readonly name: string
  readonly brandPartyId: string | null
  readonly ownCustomer?: true | undefined
  /** The factory's own kind; absent: the source's. */
  readonly kindId?: string | undefined
  readonly parts: readonly NewProductPart[]
  readonly certificate?: boolean | undefined
  /** The cards for who may do what this person may not, written right after the product is made. */
  readonly asks?: readonly ProductAsk[] | undefined
}

export function assertMayCover(context: ReturnType<typeof contextOf>, companyId: string | null): void {
  if (!mayWrite(actorOf(context), CERTIFICATES_MANAGE, companyId)) throw new ForbiddenError('Only the Owner and Quality say that a certificate covers a product: ask them.', 'Che un certificato copre un prodotto lo dicono solo il titolare e la Qualità: chiedi a loro.')
}

export async function makeLike(caller: CommandCaller, body: LikeBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const source = await readStyle(caller, body.fromStyleId)
  assertMayEditDraft(context, source.companyId, null)
  if (body.certificate) assertMayCover(context, source.companyId)
  const wanted = partsToCopy(body.parts)
  const { result } = await command(caller, { name: 'product.makeLike', idempotencyKey, input: body }, async (tools) => {
    const kind = body.kindId === undefined ? undefined : await tools.tx.productTypeProfile.findFirst({ where: { id: body.kindId, status: 'ACTIVE' }, select: { id: true, name: true, productType: true } })
    if (kind === null) throw new ValidationError('The kind is not valid.', [{ path: 'body/kindId', ...inWords('No such kind of product.', 'Questo tipo di prodotto non c’è.') }], 'Questo tipo così non va bene.')
    // A part the source does not have is no error: it stays empty.
    const from = await findStyleRow(tools.tx, source.id)
    const offers = from ? await partOffers(tools.tx, actorOf(context), from, chosenRevision(await revisionsOf(tools.tx, source.id), undefined), true) : []
    const parts = wanted.filter((part) => offers.find((offer) => offer.part === part)?.available === true)
    const code = await freeCode(() => productCode(body.name, randomInt(10 ** PRODUCT_CODE_DIGITS)), (drawn) => codeTaken(tools.tx, drawn))
    const made = await duplicateInCommand(tools, context, source.id, { code, name: body.name, brandPartyId: body.brandPartyId, parts, generateSkus: true }, { asDraft: true, ...(body.ownCustomer ? { ownCustomer: true } : {}), colours: body.parts.includes('COLOURS'), ...(kind ? { kind: { id: kind.id, name: kind.name, productType: kind.productType as ProductType } } : {}) })
    // No part that needs one was ticked: it still gets its first draft, so it can go into use.
    const revisionId = made.revision?.id ?? (await createRevisionInCommand(tools, made.style.id, { changeNote: otherCustomers(source, body.brandPartyId) ? 'Made like another product.' : `Made like ${source.code}.` })).id
    const use = mayReleaseOpen(context, source.companyId) ? await releaseOpenInCommand(tools, made.style.id, revisionId) : { released: false, stops: [] }
    // Said of the thing as it goes into use, and only when it is the same thing (./cover).
    const certificateWaits = body.certificate ? await coverWaits(tools.tx, { released: use.released, fromRevisionId: made.copied.from.revisionId, toRevisionId: revisionId }) : null
    const certificates = body.certificate && certificateWaits === null ? await coverAsInCommand(tools, { from: source, to: { id: made.style.id, companyId: source.companyId, brandPartyId: body.brandPartyId, sizes: made.style.sizes }, colourwayMap: await colourwaysByCode(tools.tx, source.id, made.style.id) }) : []
    const { version } = await tools.tx.style.findUniqueOrThrow({ where: { id: made.style.id }, select: { version: true } })
    return {
      product: { id: made.style.id, code: made.style.code, name: made.style.name, version },
      revisionId,
      from: made.copied.from,
      ...use,
      copied: { steps: made.copied.routingSteps, materials: made.copied.bomLines, colours: made.copied.colourways, label: made.copied.label, pictures: 0, certificates },
      certificateWaits,
      notes: [...made.notes],
    }
  })
  const asked = await askInTheSamePress(caller, result.product.id, (body.asks ?? []).filter((one) => one.what !== 'RELEASE' || !result.released), idempotencyKey)
  const answer = { ...result, ...asked, mayUndo: true }
  if (!body.parts.includes('PICTURES')) return answer
  // The files move in the store first, so the pictures come after the command; what stays behind is said.
  const pictures = await copyPicturesOfCopy(caller, { sourceStyleId: source.id, copyStyleId: result.product.id, copyCode: result.product.code, companyId: source.companyId, sourceRevisionId: result.from.revisionId, copyRevisionId: result.revisionId }, idempotencyKey)
  return { ...answer, copied: { ...answer.copied, pictures: pictures.copied }, notes: [...answer.notes, ...(pictures.left > 0 ? [copyNoteWords(leftOutNote('PICTURES_LEFT_OUT', { count: pictures.left }))] : [])] }
}

/** A copy's colours keep their codes: each of the source's onto the copy's. */
async function colourwaysByCode(tx: { colourway: { findMany(args: { where: { styleId: string }; select: { id: true; code: true } }): Promise<{ id: string; code: string }[]> } }, fromStyleId: string, toStyleId: string): Promise<Map<string, string>> {
  const own = new Map((await tx.colourway.findMany({ where: { styleId: toStyleId }, select: { id: true, code: true } })).map((row) => [row.code, row.id]))
  return new Map((await tx.colourway.findMany({ where: { styleId: fromStyleId }, select: { id: true, code: true } })).flatMap((row) => (own.has(row.code) ? [[row.id, own.get(row.code)!] as const] : [])))
}
