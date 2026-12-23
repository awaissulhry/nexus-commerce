import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { isPartnerKind, partnerKindsOf, type PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { actorOf, type PartnerContext } from '../../../core/context'
import { portalSessionOf, type PortalSession } from '../../auth/portal/authenticator'
// ---- B-TH-069: the reader a partner view reads for.
import { officeAuthOf } from '../../auth/sessions/office-auth'
import type { PartnerReader } from './view'
// ---- end B-TH-069

/**
 * The portal session a partner route of B-W2b-168 works for: the context (audience partner, the person, the party), the
 * portal session (the company whose portal it is, the person's name, kind and language, an office preview) and the actor
 * for can(). A link session is not a portal session: these routes are the portal's.
 */
export interface PartnerCaller {
  readonly context: PartnerContext
  readonly session: PortalSession
  readonly actor: Actor
}

export function partnerCallerOf(request: FastifyRequest): PartnerCaller {
  const context = request.factoryContext
  if (!context || context.audience !== 'partner') throw new ForbiddenError()
  return { context, session: portalSessionOf(request), actor: actorOf(context) }
}

/**
 * The partner kinds whose portal the session shows: the person's own kind; an office preview (no person kind) shows every
 * kind the party's roles fit. Read in the partner scope (the party's own row).
 */
export async function kindsOfSession(client: FactoryClient, caller: PartnerCaller): Promise<PartnerKind[]> {
  const kind = caller.session.person.partnerKind
  if (isPartnerKind(kind)) return [kind]
  const party = await client.party.findUnique({ where: { id: caller.context.partyId }, select: { roles: true } })
  return party ? partnerKindsOf(party.roles) : []
}

// ---- B-TH-069 / B-TH-073: the portal person every partner view reads for (./view PartnerReader): the person, their actor, and a
// read in the tenant's scope (a view uses it only for rows that name the session's own party).
export function partnerReaderOf(request: FastifyRequest, caller: PartnerCaller): PartnerReader {
  const auth = officeAuthOf(request.server)
  // As the portal pages read the tenant's rows (modules/sales/portal-orders/access.ts portalReader): the office scope, as the person.
  return { userId: caller.context.actorId, locale: partnerLocaleOf(caller.session.person.locale), actor: caller.actor, inTenant: (work) => auth.inTenant(caller.context.tenantId, caller.context.actorId, work) }
}
// ---- end B-TH-069 / B-TH-073
