import { randomInt } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ConflictError, DomainError, ForbiddenError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { isPictureType } from '@nexus/factory-domain/product/images/rules'
import { designFactsOfType, NEW_DESIGN_FACTS, NEW_DESIGN_PICTURE_WORDS, saidProtection } from '@nexus/factory-domain/product/portal-designs/rules'
import type { CreateStyleBody } from '@nexus/factory-domain/product/styles/contracts'
import { CODE_DRAWS, productCode } from '@nexus/factory-domain/sales/other-products/rules' // s2-lines-tabs: the brand's letters and random digits
import { command, type CommandCaller } from '../../../core/command'
import { ApiError } from '../../../core/errors'
import { prepareFileCopy, recordGeneratedFile, systemCallerOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { isDraftKeeper, portalReader } from '../../sales/portal-orders/access'
import { createRevisionInCommand } from '../styles/revisions'
import { makeStyleInCommand, prepareStyleFacts } from '../styles/styles'
import { isUniqueViolation } from '../styles/store'
import type { NewDesignBody, NewDesignView } from './contract'

/**
 * owr-s4-f8 (finish audit PORTAL H10, the lead's yes of 2026-12-04; prototype prod.js:153-167 `prodNew`): the customer's "A new design… →
 * Ask the factory" makes a DRAFT PRODUCT of the customer — not a draft order (New order keeps its own draft start).
 *
 *   POST /portal/catalogue/designs  {name, kind} → a Style DRAFT: the name; the kind's product type (and the factory's own type of the
 *                                   kind's name, when it has one: its defaults); the brand = the session's OWN party (never from the
 *                                   body); the portal's company; no size yet (a suit made to measure); PPE category II for a protective
 *                                   kind; a code of the brand's letters and random digits (s2-lines-tabs, plan review 6: a code made
 *                                   from the name got "-2" when ANOTHER brand had that name, and so told of it); revision 1 DRAFT ("Asked from the portal."). The answer names it; its page opens next.
 *
 * s2-grid (session 2 PR 1, the Owner's plan item 3: "New… (name + kind + picture if you want)"): the kind may instead be one of the
 * factory's OWN product types (`productTypeId`, GET /portal/catalogue/design-kinds: its product type, PPE category and size scale), and
 * `pictureFileId` a picture of one of the customer's own drafts — copied onto the design as its main picture after it is made (the
 * design stands when the copy fails: `pictureWords` says why).
 *
 * Who: a person who keeps the customer's drafts (portal.orderDrafts.edit over its own party: the manifest and isDraftKeeper), never in an
 * office preview. The partner role writes no style (ownership/product.json): the tenant's system writes it after these checks, so it has
 * no office creator; the audit names the portal person. One press, one design: the Idempotency-Key. WALL: the draft is the customer's
 * own design (brandPartyId); its "Your designs" and product page show it to that customer only (sales/portal-ordering/browse.ts
 * ownDesignsOf), never to another customer, and the office reads it in Products › Drafts ("Made for …").
 *
 * D1 = A (next round PR-12, C1; the Owner's answer of 2026-12-18): EVERY customer may make its own design — a brand or a plain
 * customer (a shop, a club, a single person): the style is made for the session's own party with any customer role
 * (`ownCustomer`, product/styles/store.ts brandProblems), so a customer without the BRAND role is no longer refused. The wall stays:
 * the brand is still the session's own party, never one the body names.
 */
export async function askNewDesign(app: FastifyInstance, request: FastifyRequest, body: NewDesignBody, idempotencyKey: string | undefined): Promise<NewDesignView> {
  const reader = portalReader(app, request)
  const it = reader.session.person.locale === 'it'
  const locale = it ? 'it' : 'en'
  if (reader.session.preview === true) throw new ForbiddenError(it ? 'In un’anteprima non si chiede un nuovo design.' : 'A preview asks for no new design.', 'In un’anteprima non si chiede un nuovo design.')
  if (!isDraftKeeper(reader)) throw new ForbiddenError(it ? 'Il vostro ruolo non chiede nuovi design.' : 'Your role does not ask for new designs.', 'Il vostro ruolo non chiede nuovi design.')
  const name = body.name.trim()
  const companyId = reader.session.company.id
  const partyId = reader.session.partyId
  const caller = systemCallerOf(request)(reader.session.tenantId)

  // s2-grid (the Owner's plan item 3): the kind is one of the window's six, or one of the factory's OWN product types (its defaults).
  if ((body.kind === undefined) === (body.productTypeId === undefined)) throw new ValidationError(NEW_DESIGN_PICTURE_WORDS.NO_KIND[locale], [{ path: 'body/kind', message: NEW_DESIGN_PICTURE_WORDS.NO_KIND[locale] }])
  // s2-grid: the picture asked is one of the customer's own drafts' pictures (checked before anything is made: 400, nothing written).
  const picture = body.pictureFileId === undefined ? null : await draftPictureOf(request, { partyId, companyId, seesPrices: reader.seesPrices }, body.pictureFileId)
  if (body.pictureFileId !== undefined && picture === null) throw new ValidationError(NEW_DESIGN_PICTURE_WORDS.NOT_A_DRAFT_PICTURE[locale], [{ path: 'body/pictureFileId', message: NEW_DESIGN_PICTURE_WORDS.NOT_A_DRAFT_PICTURE[locale] }])

  // The factory's own type of the kind (its size scale), else the first size scale the company may use: a draft's sizes come later.
  const { facts, said, kind, typeId, scaleId } = await caller.withClient(async (client) => {
    const fixed = body.kind !== undefined ? NEW_DESIGN_FACTS[body.kind] : null
    const type = await client.productTypeProfile.findFirst({
      where: fixed ? { status: 'ACTIVE', productType: fixed.productType, name: { equals: fixed.typeName, mode: 'insensitive' }, OR: [{ companyId: null }, { companyId }] } : { id: body.productTypeId!, status: 'ACTIVE', OR: [{ companyId: null }, { companyId }] },
      select: { id: true, name: true, productType: true, defaultPpeCategory: true, defaultSizeScaleId: true },
      orderBy: { code: 'asc' },
    })
    if (!fixed && !type) throw new ValidationError(NEW_DESIGN_PICTURE_WORDS.KIND_NOT_FOUND[locale], [{ path: 'body/productTypeId', message: NEW_DESIGN_PICTURE_WORDS.KIND_NOT_FOUND[locale] }])
    const scale = type?.defaultSizeScaleId
      ? { id: type.defaultSizeScaleId }
      : await client.sizeScale.findFirst({ where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId }] }, select: { id: true }, orderBy: { code: 'asc' } })
    return { facts: fixed ?? designFactsOfType(type!), said: saidProtection(name, fixed, type), kind: type?.name ?? fixed!.typeName, typeId: type?.id ?? null, scaleId: scale?.id ?? null }
  })
  if (scaleId === null) throw new InvalidStateError(it ? 'La fabbrica non ha ancora una scala taglie: chiedete alla fabbrica.' : 'The factory has no size scale yet: ask the factory.', 'La fabbrica non ha ancora una scala taglie: chiedete alla fabbrica.')

  const party = await caller.withClient((client) => client.party.findUniqueOrThrow({ where: { id: partyId }, select: { legalName: true, tradeName: true } }))
  for (let attempt = 1; ; attempt += 1) {
    const code = productCode(party.tradeName ?? party.legalName, randomInt(1_000_000))
    const style: CreateStyleBody = {
      companyId,
      code,
      name,
      productType: facts.productType,
      productTypeProfileId: typeId,
      brandPartyId: partyId,
      sizeScaleId: scaleId,
      sizes: [],
      baseSize: null,
      // A guess by its kind is no word of ours: nobody said it yet (the factory answers once, before its first print).
      ...(said ? { ppeCategory: said } : {}),
      mtmAllowed: facts.mtmAllowed,
    }
    try {
      const prepared = await prepareStyleFacts(caller, style)
      const { result } = await command(
        caller,
        { name: 'portal.product.newDesign', idempotencyKey: idempotencyKey === undefined ? undefined : attempt === 1 ? idempotencyKey : `${idempotencyKey}:${attempt}`, input: { partyId, personId: reader.session.userId, name, kind: body.kind ?? null, productTypeId: body.productTypeId ?? null, pictureFileId: body.pictureFileId ?? null } },
        async (tools) => {
          const made = await makeStyleInCommand(tools, style, prepared, { ownCustomer: true, kind }) // D1 = A: any customer's own design
          await createRevisionInCommand(tools, made.id, { changeNote: 'Asked from the portal.' })
          tools.audit({ recordType: 'Style', recordId: made.id, companyId, after: { raisedFrom: 'PORTAL', partyId, personId: reader.session.userId, kind: body.kind ?? null, productTypeId: typeId } })
          return { styleId: made.id, code: made.code }
        },
      )
      if (picture === null) return result
      return { ...result, ...(await carryDesignPicture(caller, result, companyId, partyId, picture, idempotencyKey)) }
    } catch (error) {
      const taken = isUniqueViolation(error) || (error instanceof ConflictError && error.message === `The style code ${code} is taken.`)
      if (taken && attempt < CODE_DRAWS) continue
      throw error
    }
  }
}

// ---- s2-grid (session 2 PR 1, the Owner's plan item 3) ----------------------------------------------------------------------------

/**
 * A picture of one of the customer's own drafts: its file AVAILABLE, of its party, on one of its draft orders or their lines, a JPEG, PNG
 * or WebP, never a measurement sheet (body data), never one that shows prices to who sees none. Read in the portal's own scope (another customer's file is not found). Null: not one.
 */
async function draftPictureOf(request: FastifyRequest, reader: { readonly partyId: string; readonly companyId: string; readonly seesPrices: boolean }, fileId: string): Promise<{ id: string; originalName: string; visibility: string[] } | null> {
  if (!isUuid(fileId)) return null
  const { partyId, companyId } = reader
  const file = await request.withClient((client) =>
    client.storedFile.findFirst({ where: { id: fileId, partyId, companyId, ...(reader.seesPrices ? {} : { priced: false }), status: 'AVAILABLE', recordType: { in: ['PortalOrderRequest', 'PortalOrderRequestLine'] }, OR: [{ category: null }, { category: { not: 'MEASUREMENTS' } }] }, select: { id: true, originalName: true, visibility: true, contentType: true, recordType: true, recordId: true } }),
  )
  if (!file || !isPictureType(file.contentType)) return null
  const own =
    file.recordType === 'PortalOrderRequest'
      ? await request.withClient((client) => client.portalOrderRequest.count({ where: { id: file.recordId, partyId } }))
      : await request.withClient((client) => client.portalOrderRequestLine.count({ where: { id: file.recordId, partyId } }))
  return own > 0 ? { id: file.id, originalName: file.originalName ?? '', visibility: [...file.visibility] } : null
}

/**
 * After the design is made: the draft's picture copied onto it and made its main picture (a PHOTO of the style itself), written by the tenant's
 * system, which holds no rights of a person: the walls are asked before (draftPictureOf: this customer's own file, on their own draft; the design is
 * theirs too). A retried call finds its copy again. The design stands when the picture cannot be copied: the answer says why in words.
 */
async function carryDesignPicture(caller: CommandCaller, made: { readonly styleId: string; readonly code: string }, companyId: string, partyId: string, picture: { id: string; visibility: string[] }, idempotencyKey: string | undefined): Promise<Pick<NewDesignView, 'picture' | 'pictureWords'>> {
  const { styleId } = made
  const before = await caller.withClient((client) => client.storedFile.findFirst({ where: { recordType: 'Style', recordId: styleId, sourceFileId: picture.id }, select: { id: true } }))
  if (before) return { picture: { fileId: before.id }, pictureWords: null }
  try {
    const shared = picture.visibility.includes('PARTNER')
    const prepared = await prepareFileCopy(processFiles(), caller, picture.id, { companyId, recordType: 'Style', recordId: styleId, visibility: shared ? ['OFFICE', 'PARTNER'] : ['OFFICE'], partyId: shared ? partyId : null })
    const { result } = await command(caller, { name: 'product.pictures.add', idempotencyKey: idempotencyKey === undefined ? undefined : `${idempotencyKey}:picture`, input: { styleId, fromDraftFileId: picture.id } }, async (tools) => {
      const { tx, now } = tools
      const { id: fileId } = await recordGeneratedFile(tools, prepared, { details: { fromDraftFileId: picture.id } })
      const pictures = await tx.styleImage.count({ where: { styleId } })
      const id = newId()
      await tx.styleImage.create({ data: { id, styleId, revisionId: null, colourwayId: null, fileId, kind: 'PHOTO', seq: pictures, isMain: pictures === 0, caption: null, createdAt: now, updatedAt: now, createdById: null }, select: { id: true } })
      tools.audit({ recordType: 'StyleImage', recordId: id, companyId, after: { styleId, kind: 'PHOTO', fileId, isMain: pictures === 0, fromDraftFileId: picture.id, raisedFrom: 'PORTAL' } })
      tools.emit({ type: 'style.pictures_changed', subject: styleId, companyId, payload: { styleId, code: made.code, change: 'ADDED', pictureIds: [id] } })
      return { fileId }
    })
    return { picture: { fileId: result.fileId }, pictureWords: null }
  } catch (error) {
    if (!(error instanceof DomainError) && !(error instanceof ApiError)) throw error
    return { picture: null, pictureWords: { it: `Il design è fatto; l’immagine non è stata copiata: ${error.message}`, en: `The design is made; the picture was not copied: ${error.message}` } }
  }
}

/** GET /portal/catalogue/design-kinds: the factory's own product types (ACTIVE; tenant-wide or of the portal's company), by name. */
export async function designKinds(app: FastifyInstance, request: FastifyRequest) {
  const reader = portalReader(app, request)
  const companyId = reader.session.company.id
  const caller = systemCallerOf(request)(reader.session.tenantId)
  const rows = await caller.withClient((client) =>
    client.productTypeProfile.findMany({ where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId }] }, select: { id: true, code: true, name: true, nameI18n: true, productType: true }, orderBy: [{ name: 'asc' }, { code: 'asc' }] }),
  )
  return { kinds: rows.map((row) => ({ id: row.id, code: row.code, name: row.name, nameI18n: (row.nameI18n ?? null) as { it?: string; en?: string } | null, productType: row.productType })) }
}
