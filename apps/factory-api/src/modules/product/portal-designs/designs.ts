import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ConflictError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { NEW_DESIGN_FACTS } from '@nexus/factory-domain/product/portal-designs/rules'
import { CODE_TRIES, codeFromName, codeTry } from '@nexus/factory-domain/product/styles/code'
import type { CreateStyleBody } from '@nexus/factory-domain/product/styles/contracts'
import { command } from '../../../core/command'
import { systemCallerOf } from '../../../platform/files/files'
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
 *                                   kind; a code made from the name (the office's rule, factory-domain product/styles/code: taken, the
 *                                   next try); revision 1 DRAFT ("Asked from the portal."). The answer names it; its page opens next.
 *
 * Who: a person who keeps the customer's drafts (portal.orderDrafts.edit over its own party: the manifest and isDraftKeeper), never in an
 * office preview. The partner role writes no style (ownership/product.json): the tenant's system writes it after these checks, so it has
 * no office creator; the audit names the portal person. One press, one design: the Idempotency-Key. WALL: the draft is the customer's
 * own design (brandPartyId); its "Your designs" and product page show it to that customer only (sales/portal-ordering/browse.ts
 * ownDesignsOf), never to another customer, and the office reads it in Products › Drafts ("Made for …").
 */
export async function askNewDesign(app: FastifyInstance, request: FastifyRequest, body: NewDesignBody, idempotencyKey: string | undefined): Promise<NewDesignView> {
  const reader = portalReader(app, request)
  const it = reader.session.person.locale === 'it'
  if (reader.session.preview === true) throw new ForbiddenError(it ? 'In un’anteprima non si chiede un nuovo design.' : 'A preview asks for no new design.')
  if (!isDraftKeeper(reader)) throw new ForbiddenError(it ? 'Il tuo ruolo non chiede nuovi design.' : 'Your role does not ask for new designs.')
  const facts = NEW_DESIGN_FACTS[body.kind]
  const name = body.name.trim()
  const companyId = reader.session.company.id
  const partyId = reader.session.partyId
  const caller = systemCallerOf(request)(reader.session.tenantId)

  // The factory's own type of the kind's name (its size scale), else the first size scale the company may use: a draft's sizes come later.
  const { typeId, scaleId } = await caller.withClient(async (client) => {
    const type = await client.productTypeProfile.findFirst({
      where: { status: 'ACTIVE', productType: facts.productType, name: { equals: facts.typeName, mode: 'insensitive' }, OR: [{ companyId: null }, { companyId }] },
      select: { id: true, defaultSizeScaleId: true },
      orderBy: { code: 'asc' },
    })
    const scale = type?.defaultSizeScaleId
      ? { id: type.defaultSizeScaleId }
      : await client.sizeScale.findFirst({ where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId }] }, select: { id: true }, orderBy: { code: 'asc' } })
    return { typeId: type?.id ?? null, scaleId: scale?.id ?? null }
  })
  if (scaleId === null) throw new InvalidStateError(it ? 'La fabbrica non ha ancora una scala taglie: chiedi alla fabbrica.' : 'The factory has no size scale yet: ask the factory.')

  const base = codeFromName(name) || 'DESIGN'
  for (let attempt = 1; ; attempt += 1) {
    const code = codeTry(base, attempt)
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
      ppeCategory: facts.ppeCategory,
      mtmAllowed: facts.mtmAllowed,
    }
    try {
      const prepared = await prepareStyleFacts(caller, style)
      const { result } = await command(
        caller,
        { name: 'portal.product.newDesign', idempotencyKey: idempotencyKey === undefined ? undefined : attempt === 1 ? idempotencyKey : `${idempotencyKey}:${attempt}`, input: { partyId, personId: reader.session.userId, name, kind: body.kind } },
        async (tools) => {
          const made = await makeStyleInCommand(tools, style, prepared)
          await createRevisionInCommand(tools, made.id, { changeNote: 'Asked from the portal.' })
          tools.audit({ recordType: 'Style', recordId: made.id, companyId, after: { raisedFrom: 'PORTAL', partyId, personId: reader.session.userId, kind: body.kind } })
          return { styleId: made.id, code: made.code }
        },
      )
      return result
    } catch (error) {
      const taken = isUniqueViolation(error) || (error instanceof ConflictError && error.message === `The style code ${code} is taken.`)
      if (taken && attempt < CODE_TRIES) continue
      throw error
    }
  }
}
