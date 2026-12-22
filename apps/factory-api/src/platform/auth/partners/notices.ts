import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { CUSTOMER_ROLES } from '@nexus/factory-domain/parties/rules'
import { events as partnerEvents } from '@nexus/factory-domain/partners/events'
import { events as privacyEvents } from '@nexus/factory-domain/privacy/events'
import type { Draft, FanOutRule, RuleContext } from '../../notifications/fan-out'

/**
 * Who hears of the logins of our customers, suppliers and workshops, quiet as every rule of the fan-out:
 *
 *   partner_user.signed_in, the first visit   SYSTEM to the office person who MADE the link that was used: who came in, on which
 *                                             device and from where — so a link in the wrong hands is noticed the same day. An
 *                                             invitation of the organisation's own admin tells nobody in the office.
 *   partner_user.link_asked                   SYSTEM to who looks after the person's login (who invited them, else who made the
 *                                             organisation): "Paolo Prova asks for a new link".
 *   partner_user.tries_ended                  SYSTEM to the same person: wrong passwords in a row on an open portal; that device is out.
 *   privacy.notice_published, the FIRST portal terms of a company
 *                                             SYSTEM to who made a customer before the terms were there, one for each customer whose
 *                                             contact has an e-mail and where nobody has a login: "give Paolo Prova a login".
 * Each reader must still reach the organisation (partners.view, or partners.invite to act). The record is the organisation; the anchor
 * opens its people.
 */

const signedIn = partnerEvents.find((event) => event.type === 'partner_user.signed_in')!.payload
const linkAsked = partnerEvents.find((event) => event.type === 'partner_user.link_asked')!.payload
const triesEnded = partnerEvents.find((event) => event.type === 'partner_user.tries_ended')!.payload
const published = privacyEvents.find((event) => event.type === 'privacy.notice_published')!.payload

/** The place of the people on an organisation's page. */
export const peopleAnchor = (userId: string): string => `people:${userId}`

const nameOf = (party: { readonly legalName: string; readonly tradeName: string | null }): string => party.tradeName ?? party.legalName
const PARTY = { id: true, companyId: true, legalName: true, tradeName: true } as const

/** "iPhone · Safari, Milan (IT)": what the session says of where it runs; null: it says nothing. */
export function whereOf(session: { readonly deviceLabel: string | null; readonly browser: string | null; readonly ipCity: string | null; readonly ipCountry: string | null } | null): string | null {
  if (!session) return null
  const device = [session.deviceLabel, session.browser].filter((part): part is string => !!part).join(' · ')
  const place = session.ipCity ? (session.ipCountry ? `${session.ipCity} (${session.ipCountry})` : session.ipCity) : session.ipCountry
  return [device, place].filter((part): part is string => !!part).join(', ') || null
}

/** Customers made this long before the first portal terms are remembered. */
const REMEMBERED_MS = 90 * 24 * 60 * 60_000

interface AboutLogin {
  readonly userId: string
  readonly partyId: string
}

/** Tells the office person who looks after a login: the first of them who may still act on it — the last inviter, an earlier one, who made the organisation. */
async function toCaretaker(context: RuleContext, payload: AboutLogin, messageKey: 'notifications.partners.linkAsked' | 'notifications.partners.triesEnded'): Promise<Draft[]> {
  const party = await context.tx.party.findUnique({ where: { id: payload.partyId }, select: { ...PARTY, createdById: true } })
  const person = await context.tx.user.findUnique({ where: { id: payload.userId }, select: { displayName: true } })
  const invitations = await context.tx.invitation.findMany({ where: { userId: payload.userId, audience: 'PARTNER' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { invitedById: true }, take: 5 })
  if (!party || !person) return []
  const asked = [...new Set([...invitations.map((row) => row.invitedById), party.createdById].filter((id): id is string => id !== null))]
  for (const id of asked) {
    const reader = await context.reader(id)
    if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, 'partners.invite', { companyId: party.companyId, partyId: party.id })) continue
    return [{ userId: reader.personId, category: 'SYSTEM', record: { type: 'Party', id: party.id, label: nameOf(party) }, companyId: party.companyId, anchor: peopleAnchor(payload.userId), messageKey, params: { title: person.displayName }, actorId: null }]
  }
  return []
}

export const PARTNER_NOTICE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'partners.cameIn',
    events: ['partner_user.signed_in'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = signedIn.parse(raw) as { userId: string; partyId: string; firstSignIn: boolean }
      if (!payload.firstSignIn) return []
      const invitation = await context.tx.invitation.findFirst({ where: { userId: payload.userId, audience: 'PARTNER', acceptedAt: { not: null } }, orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }], select: { invitedById: true } })
      const reader = invitation?.invitedById ? await context.reader(invitation.invitedById) : null
      const party = await context.tx.party.findUnique({ where: { id: payload.partyId }, select: PARTY })
      const person = await context.tx.user.findUnique({ where: { id: payload.userId }, select: { displayName: true } })
      if (!reader || !party || !person || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, 'partners.view', { companyId: party.companyId, partyId: party.id })) return []
      const session = await context.tx.session.findFirst({ where: { userId: payload.userId, audience: 'PARTNER' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { deviceLabel: true, browser: true, ipCity: true, ipCountry: true } })
      const what = whereOf(session)
      return [
        {
          userId: reader.personId,
          category: 'SYSTEM',
          record: { type: 'Party', id: party.id, label: nameOf(party) },
          companyId: party.companyId,
          anchor: peopleAnchor(payload.userId),
          messageKey: what ? 'notifications.partners.cameInFrom' : 'notifications.partners.cameIn',
          params: { title: person.displayName, ...(what ? { what } : {}) },
          actorId: null,
        },
      ]
    },
  },
  {
    name: 'partners.linkAsked',
    events: ['partner_user.link_asked'],
    drafts: (context: RuleContext, raw: unknown): Promise<Draft[]> => toCaretaker(context, linkAsked.parse(raw) as AboutLogin, 'notifications.partners.linkAsked'),
  },
  {
    name: 'partners.triesEnded',
    events: ['partner_user.tries_ended'],
    drafts: (context: RuleContext, raw: unknown): Promise<Draft[]> => toCaretaker(context, triesEnded.parse(raw) as AboutLogin, 'notifications.partners.triesEnded'),
  },
  {
    name: 'partners.loginNowPossible',
    events: ['privacy.notice_published'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = published.parse(raw) as { companyId: string; kind: string; supersededId: string | null }
      // Only the first ones: with terms in force before, a login could be given from the start.
      if (payload.kind !== 'PORTAL_TERMS' || payload.supersededId !== null) return []
      const parties = await context.tx.party.findMany({
        where: {
          roles: { hasSome: [...CUSTOMER_ROLES] },
          status: { in: ['PROSPECT', 'ACTIVE'] },
          OR: [{ companyId: payload.companyId }, { companyId: null }],
          createdById: { not: null },
          createdAt: { gt: new Date(context.now.getTime() - REMEMBERED_MS) },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select: { ...PARTY, createdById: true },
      })
      const ids = parties.map((party) => party.id)
      const withPeople = new Set((await context.tx.user.findMany({ where: { audience: 'PARTNER', partyId: { in: ids } }, select: { partyId: true } })).map((user) => user.partyId))
      const contacts = await context.tx.partyContact.findMany({ where: { partyId: { in: ids }, status: 'ACTIVE', email: { not: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { partyId: true, name: true } })
      const drafts: Draft[] = []
      for (const party of parties) {
        const contact = contacts.find((entry) => entry.partyId === party.id)
        const reader = withPeople.has(party.id) || !contact ? null : await context.reader(party.createdById!)
        if (!reader || !contact || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, 'partners.invite', { companyId: party.companyId, partyId: party.id })) continue
        drafts.push({
          userId: reader.personId,
          category: 'SYSTEM',
          record: { type: 'Party', id: party.id, label: nameOf(party) },
          companyId: party.companyId,
          anchor: 'people:',
          messageKey: 'notifications.partners.loginNowPossible',
          params: { title: contact.name },
          actorId: null,
        })
      }
      return drafts
    },
  },
])
