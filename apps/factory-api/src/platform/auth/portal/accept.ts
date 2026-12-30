import { saidAlways, ConflictError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTools, CommandTx } from '../../../core/command'
import { openInvitation } from './store'
import { portalTermsInForce } from './terms'

/**
 * What every first visit writes inside its ONE command, by whatever door the person came (a code by e-mail: sign-in.ts; the
 * invitation's own link: welcome.ts): the invitation accepted once, its roles and end of access given, and the yes to the portal
 * terms in force.
 */

export const INVITATION_GONE = saidAlways('Your invitation is no longer valid. Ask for a new one.', 'Il vostro invito non vale più. Chiedetene uno nuovo.')

export interface AcceptedInvitation {
  readonly invitationId: string
  readonly roleKeysGiven: string[]
  readonly roleKeysMissing: string[]
}

/**
 * Accepts the person's open invitation (`invitationId`: this one and no other): claimed by compare-and-set, its end of access, the
 * partner roles it names that exist and the person does not hold yet. The person's status moved INVITED → ACTIVE by the command's own
 * record guard.
 */
export async function acceptInvitationInCommand(
  { tx, now, audit }: CommandTools,
  input: { readonly userId: string; readonly partyId: string; readonly companyId: string; readonly invitationId?: string | undefined },
): Promise<AcceptedInvitation> {
  const invitation = await openInvitation(tx, input.userId, now)
  if (!invitation || (input.invitationId !== undefined && invitation.id !== input.invitationId)) throw new ForbiddenError(INVITATION_GONE)
  const { count } = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now } })
  if (count !== 1) throw new ForbiddenError(INVITATION_GONE)
  if (invitation.accessUntil) await tx.user.update({ where: { id: input.userId }, data: { accessUntil: invitation.accessUntil }, select: { id: true } })
  const roles = await tx.role.findMany({ where: { key: { in: invitation.partnerRoleKeys }, audience: 'PARTNER' }, select: { id: true, key: true } })
  const held = await tx.roleAssignment.findMany({ where: { userId: input.userId, endedAt: null, roleId: { in: roles.map((role) => role.id) } }, select: { roleId: true } })
  const given: string[] = []
  for (const role of roles) {
    if (held.some((entry) => entry.roleId === role.id)) continue
    await tx.roleAssignment.create({
      data: { id: newId(), userId: input.userId, roleId: role.id, allCompanies: true, companyIds: [], siteIds: [], partyIds: [input.partyId], validFrom: now, grantedById: null, createdAt: now, updatedAt: now },
      select: { id: true },
    })
    given.push(role.key)
  }
  const accepted = { invitationId: invitation.id, roleKeysGiven: given, roleKeysMissing: invitation.partnerRoleKeys.filter((key) => !roles.some((role) => role.key === key)) }
  audit({ recordType: 'Invitation', recordId: invitation.id, companyId: input.companyId, after: { acceptedAt: toUtcIso(now), ...accepted } })
  audit({ recordType: 'User', recordId: input.userId, companyId: input.companyId, before: { status: 'INVITED' }, after: { status: 'ACTIVE', accessUntil: invitation.accessUntil ? toUtcIso(invitation.accessUntil) : null } })
  return accepted
}

/** The version shown (its id), the language it was shown in and that text's SHA-256. */
export interface TermsShown {
  readonly noticeId: string
  readonly noticeLocale: string
  readonly sha256: string
}

/** The company's portal terms in force are the ones the person read (this version, this text), else a 409 in words. */
export async function termsAsShown(tx: CommandTx, companyId: string, shown: TermsShown): Promise<{ readonly id: string; readonly label: string }> {
  const inForce = await portalTermsInForce(tx, companyId)
  if (!inForce) throw new ConflictError('No portal terms are in force to acknowledge.', 'Ora non ci sono regole del portale da accettare.')
  if (inForce.id !== shown.noticeId) throw new ConflictError(`A newer version (${inForce.label}) of the portal terms is in force: read it first.`, `C’è una versione più nuova delle regole del portale (${inForce.label}): prima leggetela.`)
  const text = await tx.privacyNoticeText.findFirst({ where: { noticeId: inForce.id, locale: shown.noticeLocale }, select: { sha256: true } })
  if (!text || text.sha256 !== shown.sha256) throw new ConflictError(`The text shown is not version ${inForce.label} in that language: reload it and read it again.`, `Il testo che vedete non è la versione ${inForce.label} in quella lingua: ricaricate la pagina e rileggetelo.`)
  return { id: inForce.id, label: inForce.label }
}

/** The person's yes to that version, once (GDPR arts. 7(1), 13): the version, the language, the text's fingerprint, the session. */
export async function acknowledgeTermsInCommand(
  { tx, now, audit }: CommandTools,
  notice: { readonly id: string; readonly label: string },
  input: { readonly companyId: string; readonly userId: string; readonly partyId: string; readonly sessionId: string; readonly shown: TermsShown },
): Promise<{ readonly id: string; readonly made: boolean }> {
  const existing = await tx.partnerNoticeAck.findFirst({ where: { companyId: input.companyId, noticeId: notice.id, userId: input.userId }, select: { id: true } })
  if (existing) return { id: existing.id, made: false }
  const id = newId()
  await tx.partnerNoticeAck.create({
    data: {
      id,
      companyId: input.companyId,
      noticeId: notice.id,
      userId: input.userId,
      partyId: input.partyId,
      noticeVersion: notice.label,
      locale: input.shown.noticeLocale,
      noticeSha256: input.shown.sha256,
      sessionId: input.sessionId,
      serverTime: now,
      createdById: input.userId,
    },
    select: { id: true },
  })
  audit({ recordType: 'PartnerNoticeAck', recordId: id, companyId: input.companyId, after: { noticeId: notice.id, label: notice.label, locale: input.shown.noticeLocale, sha256: input.shown.sha256, partyId: input.partyId } })
  return { id, made: true }
}
