import type { FastifyRequest } from 'fastify'
import { mintPortalToken, portalTokenHash } from '@nexus/factory-domain/auth/portal/token'
import { saidAlways, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { mayHavePassword } from '../portal/password-set'
import { WELCOME_PATH } from '../portal/welcome-link'
import { requireFreshStepUp, requireStepUp } from '../office/account'
import type { OfficeAuth } from '../sessions/office-auth'
import { HAND_LINK_WORDS, officeContextOf, portalCompanyOf, reachParty, reachPerson } from './office'
import type { PartnerPerson } from './store'

/**
 * "New link…" for a customer's person who was here before (POST /partners/:partyId/people/:userId/password-link; partners.invite and a fresh
 * code): while no mail can go they cannot help themselves with a code, so the office gives a link by hand for a NEW password — answered
 * once, 7 days, one use (portal/password-link.ts). The office thus never opens the account as it stands: the old password dies with the
 * link's use, every device is signed out, and the person reads who helped. With mail there is no such link (409): "I forgot my password"
 * sends the person their own code. A new link stops the older one and answers the person's ask ("asks for a new link").
 *   POST …/password-link/stop   the open link is dead; the person's old password still works.
 */

export const PASSWORD_LINK_TTL_MS = 7 * 24 * 60 * 60_000

const WORDS = {
  mailWorks: saidAlways('Mail works here: they press "I forgot my password" on the sign-in page and get a code by e-mail.', 'Qui le e-mail partono: la persona preme «Ho dimenticato la password» nella pagina di accesso e riceve un codice per e-mail.'),
  onlyCustomers: saidAlways('Only a customer’s people have a password: this person signs in with a code or a sign-in link.', 'Solo le persone di un cliente hanno una password: questa persona entra con un codice o con un link.'),
  noLink: saidAlways('There is no open link to stop.', 'Non c’è un link aperto da fermare.'),
} as const

const active = (person: PartnerPerson): boolean => person.status === 'ACTIVE' && !person.held

export async function passwordLink(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: { readonly companyId?: string | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  const person = await reachPerson(auth, request, party, userId)
  if (!mayHavePassword({ partnerKind: person.kind })) throw new InvalidStateError(WORDS.onlyCustomers)
  if (await auth.mailReady(context.tenantId, person.email)) throw new InvalidStateError(WORDS.mailWorks)
  requireFreshStepUp(auth, request)
  if (!active(person)) throw new InvalidStateError(HAND_LINK_WORDS.notNow)
  const company = await request.withClient((client) => portalCompanyOf(client, context, party, body.companyId))
  const token = mintPortalToken('reset', { tenantId: context.tenantId, scopeId: company.id, userId })
  const hash = portalTokenHash(token.value)
  const outcome = await auth.command(context, { name: 'partners.passwordLink', idempotencyKey, input: { partyId, userId, companyId: company.id } }, async ({ tx, now, audit, emit }) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`
    // Read again under the lock: paused, ended or moved meanwhile → nothing is written.
    const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true, partyId: true, partnerKind: true } })
    if (current?.partyId !== party.id || current.status !== 'ACTIVE' || !mayHavePassword(current)) throw new InvalidStateError(HAND_LINK_WORDS.notNow)
    const { count: replaced } = await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } })
    const id = newId()
    const expiresAt = new Date(now.getTime() + PASSWORD_LINK_TTL_MS)
    await tx.passwordReset.create({ data: { id, userId, tokenHash: hash, kind: 'REQUIRED', createdAt: now, expiresAt }, select: { id: true } })
    audit({ action: 'partners.passwordLink', recordType: 'PasswordReset', recordId: id, companyId: company.id, after: { userId, partyId: party.id, expiresAt: toUtcIso(expiresAt), replaced } })
    emit({ type: 'partner_user.changed', subject: userId, companyId: party.companyId, payload: { userId, partyId: party.id, changes: ['LINK'], status: 'ACTIVE', byPartner: false } })
    return { userId, expiresAt: toUtcIso(expiresAt) }
  })
  if (outcome.replayed) return { ...outcome.result, delivery: 'link_given' as const }
  return { ...outcome.result, delivery: 'link' as const, link: auth.link(WELCOME_PATH, token.value) }
}

export async function stopPasswordLink(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  const person = await reachPerson(auth, request, party, userId)
  const { result } = await auth.command(context, { name: 'partners.stopPasswordLink', input: { partyId, userId } }, async ({ tx, now, audit, emit }) => {
    const open = await tx.passwordReset.findMany({ where: { userId, kind: 'REQUIRED', usedAt: null, expiresAt: { gt: now } }, select: { id: true } })
    if (open.length === 0) throw new InvalidStateError(WORDS.noLink)
    await tx.passwordReset.updateMany({ where: { id: { in: open.map((row) => row.id) }, usedAt: null }, data: { usedAt: now } })
    for (const row of open) audit({ recordType: 'PasswordReset', recordId: row.id, companyId: party.companyId, after: { userId, partyId: party.id, stoppedAt: toUtcIso(now) } })
    emit({ type: 'partner_user.changed', subject: userId, companyId: party.companyId, payload: { userId, partyId: party.id, changes: ['LINK'], status: person.status, byPartner: false } })
    return { stopped: open.length }
  })
  return result
}
