import { randomInt } from 'node:crypto'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import type { NewProductPart } from '@nexus/factory-domain/product/new-product/rules'
import { copyNoteWords, leftOutNote } from '@nexus/factory-domain/product/styles/copy'
import { PRODUCT_CODE_DIGITS, productCode } from '@nexus/factory-domain/sales/other-products/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { coverAsInCommand } from '../../compliance/certificates/cover-as'
import { freeCode } from '../../sales/other-products/make'
import { assertMayEditDraft } from '../drafts/may-edit'
import { mayWrite } from '../materials/store'
import { duplicateInCommand } from '../styles/duplicate'
import { copyPicturesOfCopy } from '../styles/duplicate-pictures'
import { createRevisionInCommand } from '../styles/revisions'
import { contextOf, readStyle } from '../styles/store'
import { codeTaken } from '../styles/styles'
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
  readonly parts: readonly NewProductPart[]
  readonly certificate?: boolean | undefined
}

export function assertMayCover(context: ReturnType<typeof contextOf>, companyId: string | null): void {
  if (!mayWrite(actorOf(context), CERTIFICATES_MANAGE, companyId)) throw new ForbiddenError('Only the Owner and Quality say that a certificate covers a product: ask them.')
}

export async function makeLike(caller: CommandCaller, body: LikeBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const source = await readStyle(caller, body.fromStyleId)
  assertMayEditDraft(context, source.companyId, null)
  if (body.certificate) assertMayCover(context, source.companyId)
  const inCommand = body.parts.filter((part) => part !== 'PICTURES')
  const { result } = await command(caller, { name: 'product.makeLike', idempotencyKey, input: body }, async (tools) => {
    const code = await freeCode(() => productCode(body.name, randomInt(10 ** PRODUCT_CODE_DIGITS)), (drawn) => codeTaken(tools.tx, drawn))
    const made = await duplicateInCommand(tools, context, source.id, { code, name: body.name, brandPartyId: body.brandPartyId, parts: [...inCommand], generateSkus: true }, { asDraft: true })
    // No part that needs one was ticked: it still gets its first draft, so it can go into use.
    const revisionId = made.revision?.id ?? (await createRevisionInCommand(tools, made.style.id, { changeNote: `Made like ${source.code}.` })).id
    const certificates = body.certificate ? await coverAsInCommand(tools, { from: source, to: { id: made.style.id, companyId: source.companyId, sizes: made.style.sizes }, colourwayMap: await colourwaysByCode(tools.tx, source.id, made.style.id) }) : []
    const use = mayReleaseOpen(context, source.companyId) ? await releaseOpenInCommand(tools, made.style.id, revisionId) : { released: false, stops: [] }
    const { version } = await tools.tx.style.findUniqueOrThrow({ where: { id: made.style.id }, select: { version: true } })
    return {
      product: { id: made.style.id, code: made.style.code, name: made.style.name, version },
      revisionId,
      from: made.copied.from,
      ...use,
      copied: { steps: made.copied.routingSteps, materials: made.copied.bomLines, colours: made.copied.colourways, label: made.copied.label, pictures: 0, certificates },
      notes: [...made.notes],
    }
  })
  if (!body.parts.includes('PICTURES')) return result
  // The files move in the store first, so the pictures come after the command; what stays behind is said.
  const pictures = await copyPicturesOfCopy(caller, { sourceStyleId: source.id, copyStyleId: result.product.id, copyCode: result.product.code, companyId: source.companyId, sourceRevisionId: result.from.revisionId, copyRevisionId: result.revisionId }, idempotencyKey)
  return { ...result, copied: { ...result.copied, pictures: pictures.copied }, notes: [...result.notes, ...(pictures.left > 0 ? [copyNoteWords(leftOutNote('PICTURES_LEFT_OUT', { count: pictures.left }))] : [])] }
}

/** A copy's colours keep their codes: each of the source's onto the copy's. */
async function colourwaysByCode(tx: { colourway: { findMany(args: { where: { styleId: string }; select: { id: true; code: true } }): Promise<{ id: string; code: string }[]> } }, fromStyleId: string, toStyleId: string): Promise<Map<string, string>> {
  const own = new Map((await tx.colourway.findMany({ where: { styleId: toStyleId }, select: { id: true, code: true } })).map((row) => [row.code, row.id]))
  return new Map((await tx.colourway.findMany({ where: { styleId: fromStyleId }, select: { id: true, code: true } })).flatMap((row) => (own.has(row.code) ? [[row.id, own.get(row.code)!] as const] : [])))
}
