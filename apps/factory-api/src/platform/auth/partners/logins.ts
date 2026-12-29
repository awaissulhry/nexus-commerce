import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { linkWay, loginState } from '@nexus/factory-domain/auth/partners/logins'
import { PARTNERS_VIEW } from '@nexus/factory-domain/auth/partners/permissions'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { languageOfCountry } from '@nexus/factory-domain/parties/new-customer'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { mayWrite } from '../../../modules/parties/store'
import { actorOf } from '../../../core/context'
import { portalRulesState, type PortalRulesState } from '../portal/rules-state'
import { officeSessionOf } from '../sessions/authenticator'
import { stepUpUntil } from '../office/account'
import { suppressedAmong } from '../../email-out/outbound'
import type { OfficeAuth } from '../sessions/office-auth'
import { buysFrom } from './gets-orders'
import { mayChange, officeContextOf } from './office'
import { heldByOf, PARTY_SELECT, partyView, PERSON_SELECT, withAccess, type PartnerPerson } from './store'

/**
 * GET /partners/logins[?partyId=] — who can sign in to the portals, for every organisation the reader may see (partners.view on it): each
 * customer, also one where nobody can sign in (with the contact to invite); a supplier, a workshop or an adviser only while it has a
 * login. Per person ONE state in words (factory-domain auth/partners/logins), the last time in with the device and the place, who sent
 * the open link and until when, since when it is paused and by whom, and which link the office can give now. While the portal terms of a
 * company are not published nobody can be invited: who gives logins there hears so here, before anything is typed. No secret: never a link, a
 * token, a password's hash or an address hash.
 */

const iso = (value: Date | null | undefined): string | null => (value ? toUtcIso(value) : null)
const newestBy = <T>(rows: readonly T[], key: (row: T) => string): Map<string, T> => {
  const map = new Map<string, T>()
  for (const row of rows) if (!map.has(key(row))) map.set(key(row), row)
  return map
}

/** What stands beside the people of these rows, one query after the other (one connection), newest first. */
async function factsOf(client: FactoryClient, people: readonly PartnerPerson[], now: Date) {
  const ids = people.map((person) => person.id)
  const invitations = await client.invitation.findMany({ where: { userId: { in: ids }, audience: 'PARTNER' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, userId: true, createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true, invitedById: true } })
  const resets = await client.passwordReset.findMany({ where: { userId: { in: ids }, usedAt: null, expiresAt: { gt: now } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, userId: true, kind: true, createdAt: true, expiresAt: true } })
  const lastIn = people.filter((person) => person.lastSignInAt !== null).map((person) => person.id)
  // The session of the last sign-in only (its device and place), never one per session a person ever had.
  const sessions = lastIn.length > 0 ? await client.session.findMany({ where: { userId: { in: lastIn }, audience: 'PARTNER', previewOfPartyId: null }, orderBy: [{ userId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }], distinct: ['userId'], select: { userId: true, deviceLabel: true, browser: true, ipCity: true, ipCountry: true } }) : []
  const paused = people.filter((person) => person.status === 'SUSPENDED').map((person) => person.id)
  const pauses = paused.length > 0 ? await client.auditLog.findMany({ where: { recordType: 'User', recordId: { in: paused }, action: { in: ['partners.suspend', 'portal.suspendColleague'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { recordId: true, actorId: true, at: true } }) : []
  const given = resets.filter((row) => row.kind === 'REQUIRED')
  const givers = given.length > 0 ? await client.auditLog.findMany({ where: { recordType: 'PasswordReset', recordId: { in: given.map((row) => row.id) }, action: 'partners.passwordLink' }, select: { recordId: true, actorId: true } }) : []
  const names = [...new Set([...invitations.map((row) => row.invitedById), ...pauses.map((row) => row.actorId), ...givers.map((row) => row.actorId)].filter((id): id is string => id !== null))]
  const users = names.length > 0 ? await client.user.findMany({ where: { id: { in: names } }, select: { id: true, displayName: true } }) : []
  return {
    openInvitation: newestBy(invitations.filter((row) => row.acceptedAt === null && row.revokedAt === null && row.expiresAt.getTime() > now.getTime()), (row) => row.userId),
    invited: newestBy(invitations, (row) => row.userId),
    // The first visit: the oldest invitation that was used.
    since: newestBy([...invitations].reverse().filter((row) => row.acceptedAt !== null), (row) => row.userId),
    password: newestBy(given, (row) => row.userId),
    asks: newestBy(resets.filter((row) => row.kind === 'REQUESTED'), (row) => row.userId),
    session: newestBy(sessions, (row) => row.userId),
    pause: newestBy(pauses, (row) => row.recordId),
    giver: newestBy(givers, (row) => row.recordId),
    nameOf: (id: string | null | undefined) => (id ? (users.find((user) => user.id === id)?.displayName ?? null) : null),
  }
}

export async function logins(auth: OfficeAuth, request: FastifyRequest, query: { readonly partyId?: string | undefined }) {
  const context = officeContextOf(request)
  const actor = actorOf(context)
  const now = auth.clock.now()
  const mailReady = await auth.mailReady(context.tenantId)
  const { brands, rulesMissing } = await request.withClient(async (client) => {
    const people = await client.user.findMany({ where: { audience: 'PARTNER', ...(query.partyId ? { partyId: query.partyId } : {}) }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: PERSON_SELECT })
    const blocked = await suppressedAmong(client, people.map((row) => row.email.toLowerCase()))
    const withLogin = [...new Set(people.map((row) => row.partyId).filter((id): id is string => id !== null))]
    const rows = await client.party.findMany({
      where: query.partyId ? { id: query.partyId } : { OR: [{ roles: { hasSome: ['CUSTOMER', 'BRAND'] }, status: { in: ['PROSPECT', 'ACTIVE'] } }, { id: { in: withLogin }, status: { not: 'ARCHIVED' } }] },
      select: PARTY_SELECT,
    })
    const parties = rows.map(partyView).filter((party) => can(actor, PARTNERS_VIEW, { companyId: party.companyId, partyId: party.id }))
    if (query.partyId && parties.length === 0) throw new NotFoundError('Organisation not found.', 'L’azienda non si trova.')
    const reach = new Set(parties.map((party) => party.id))
    const persons = await withAccess(client, people.filter((row) => row.partyId !== null && reach.has(row.partyId)) as Parameters<typeof withAccess>[1], now)
    const facts = await factsOf(client, persons, now)
    const held = await heldByOf(client, persons)
    const ids = [...reach]
    const settings = await client.portalSettings.findMany({ where: { partyId: { in: ids } }, select: { partyId: true, portalOn: true, version: true } })
    const contacts = await client.partyContact.findMany({ where: { partyId: { in: ids }, status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { partyId: true, name: true, email: true, roles: true, phone: true, language: true } })

    // Whose portal an organisation signs in to: its own company's, else the one on the screen, else the only one there is.
    const active = await client.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true, legalName: true, tradeName: true }, orderBy: { code: 'asc' } })
    const here = context.companyId ?? (active.length === 1 ? active[0]!.id : null)
    const rulesMissing: { company: { id: string; name: string }; mayPublish: boolean; ask: PortalRulesState['ask'] }[] = []
    for (const company of active) {
      const asked = parties.some((party) => (party.companyId ?? here) === company.id && mayChange(actor, party, 'partners.invite')) || (query.partyId === undefined && company.id === here && can(actor, 'partners.invite', { companyId: company.id }))
      if (!asked) continue
      const rules = await portalRulesState(client, context, company.id, now)
      if (!rules.published) rulesMissing.push({ company: { id: company.id, name: company.tradeName ?? company.legalName }, mayPublish: rules.mayPublish, ask: rules.ask })
    }

    const brands = parties
      .map((party) => {
        const own = settings.find((row) => row.partyId === party.id)
        const closed = party.status === 'BLOCKED' || party.status === 'ARCHIVED'
        const door = closed ? ('BLOCKED' as const) : own?.portalOn === true ? ('OPEN' as const) : ('OFF' as const)
        const may = { invite: mayChange(actor, party, 'partners.invite'), manage: mayChange(actor, party, 'partners.manage'), preview: mayChange(actor, party, 'partners.preview') }
        // Where somebody signed in from, and their number, are for who looks after logins; who only reads the list does not get them.
        const caresFor = may.invite || may.manage
        const theirs = contacts.filter((row) => row.partyId === party.id)
        const list = persons
          .filter((person) => person.partyId === party.id)
          .flatMap((person) => {
            const everCameIn = person.lastSignInAt !== null
            const open = facts.openInvitation.get(person.id)
            const password = facts.password.get(person.id)
            // They came in after they asked (the old password, a code): the ask is over, whoever made it.
            const asked = facts.asks.get(person.id)
            const asks = asked && (person.lastSignInAt === null || asked.createdAt.getTime() >= person.lastSignInAt.getTime()) ? asked : undefined
            const state = loginState({ status: person.status, everCameIn, linkOpen: open !== undefined || password !== undefined, asks: asks !== undefined, accessUntil: person.accessUntil, door }, now)
            if (state === null) return []
            const template = person.roleKey ? partnerTemplateOf(person.roleKey) : undefined
            const session = facts.session.get(person.id)
            const pause = facts.pause.get(person.id)
            return [
              {
                id: person.id,
                displayName: person.displayName,
                email: person.email,
                phone: caresFor ? (theirs.find((contact) => contact.email?.toLowerCase() === person.email.toLowerCase())?.phone ?? null) : null,
                locale: person.locale === 'en' ? ('en' as const) : ('it' as const),
                kind: person.kind,
                status: person.status,
                state,
                roleKey: person.roleKey,
                seesPrices: template?.grains.includes('price') === true,
                admin: template?.admin === true,
                capabilities: [...person.capabilities],
                since: iso(facts.since.get(person.id)?.acceptedAt),
                invitedAt: iso(facts.invited.get(person.id)?.createdAt),
                last: person.lastSignInAt ? { at: toUtcIso(person.lastSignInAt), device: caresFor ? (session?.deviceLabel ?? session?.browser ?? null) : null, place: caresFor ? (session?.ipCity ?? session?.ipCountry ?? null) : null } : null,
                link: open
                  ? { kind: 'INVITATION' as const, sentAt: toUtcIso(open.createdAt), by: facts.nameOf(open.invitedById), expiresAt: toUtcIso(open.expiresAt) }
                  : password
                    ? { kind: 'PASSWORD' as const, sentAt: toUtcIso(password.createdAt), by: facts.nameOf(facts.giver.get(password.id)?.actorId), expiresAt: toUtcIso(password.expiresAt) }
                    : null,
                askedAt: iso(asks?.createdAt),
                paused: person.status === 'SUSPENDED' ? { since: iso(pause?.at), by: facts.nameOf(pause?.actorId) } : null,
                accessUntil: iso(person.accessUntil),
                heldBy: held.get(person.id) ?? null,
                /** The link that fits them now; null: none. */
                way: linkWay({ status: person.status, everCameIn, kind: person.kind, state, door }, mailReady && !blocked.has(person.email.toLowerCase())), // a blocked address: by hand, as without mail
                version: person.version,
              },
            ]
          })
        const known = new Set(persons.filter((person) => person.partyId === party.id).map((person) => person.email.toLowerCase()))
        const contact = theirs.find((row) => row.email !== null && !known.has(row.email.toLowerCase()))
        return {
          party: { id: party.id, code: party.code, name: party.name, country: party.country },
          kinds: [...party.kinds],
          customer: party.kinds.includes('CUSTOMER'),
          closed,
          portalOn: own?.portalOn === true,
          settingsVersion: own?.version ?? 0,
          may,
          rulesMissingAt: may.invite ? (rulesMissing.find((entry) => entry.company.id === (party.companyId ?? here))?.company.id ?? null) : null,
          contact: contact ? { name: contact.name, email: contact.email!, phone: caresFor ? contact.phone : null, language: contact.language === null ? languageOfCountry(party.country) : contact.language === 'it' ? ('it' as const) : ('en' as const) } : null,
          nobodyGetsOrders: buysFrom(party.kinds) && mayWrite(actor, PARTIES_MANAGE, { id: party.id, companyId: party.companyId }) && !theirs.some((row) => row.email !== null && row.roles.includes('ORDERS')),
          people: list,
        }
      })
      // A supplier, a workshop or an adviser stands here only while somebody of it has a login; asked for by itself it always does.
      .filter((brand) => brand.customer || brand.people.length > 0 || query.partyId !== undefined)
      .sort((a, b) => Number(b.customer) - Number(a.customer) || a.party.name.localeCompare(b.party.name) || a.party.id.localeCompare(b.party.id))
    return { brands, rulesMissing }
  })
  const until = stepUpUntil(officeSessionOf(request))
  return { mailReady, codeUntil: until && until.getTime() > now.getTime() ? toUtcIso(until) : null, rulesMissing, brands }
}
