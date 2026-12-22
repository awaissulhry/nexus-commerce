import { DomainError } from '@nexus/factory-domain/core/errors'
import { PARTNER_WORDS } from '@nexus/factory-domain/auth/partners/rules'
import type { CommandTools } from '../../../core/command'
import { lockParty, peopleOf, settingsOf, type PartnerParty, type PortalSettingsView } from './store'

/**
 * The portal of a party switched on together with an invitation: an invited person whose organisation's portal is off could only be
 * refused at the door. An office person invites; the portal of a party where nobody ever signed in goes on by itself. A portal the
 * office switched off while it had people opens for ALL of them, so that is asked and said first (`reopen`).
 */

/**
 * The settings event's fields after a change (partner_portal.settings_changed): the portal switch and the production limits
 * (B-PR-40: the level says what the customer sees; the old progress switch is gone) — never the supervisor, the backup or the
 * approver (PW-15).
 */
export function settingsEventFields(settings: PortalSettingsView) {
  return {
    portalOn: settings.portalOn,
    productionLevel: settings.productionLevel,
    productionUrgencyOn: settings.productionUrgencyOn,
    productionUrgentMax: settings.productionUrgentMax,
    productionAskKinds: [...settings.productionAskKinds],
  }
}

/** The people of a switched-off portal who would come back with it (they have or had access). */
export const comesBack = (people: readonly { readonly status: string; readonly lastSignInAt: Date | null }[]): number =>
  people.filter((person) => person.status === 'ACTIVE' || (person.status === 'SUSPENDED' && person.lastSignInAt !== null)).length

/**
 * Inside a command: the party's portal is on after this. Answers whether it was switched on here. `mayManage`: the caller also holds
 * the right to change the portal's settings (partners.manage); without it, or without `reopen` where people would come back, a 409 in
 * words names the switch (`portal/off`).
 */
export async function portalOnInCommand(
  tools: CommandTools,
  party: PartnerParty,
  input: { readonly actorId: string; readonly mayManage: boolean; readonly reopen: boolean; readonly why: string },
): Promise<boolean> {
  const { tx, now, audit, emit } = tools
  await lockParty(tx, party.id)
  const before = await settingsOf(tx, party.id)
  if (before.portalOn) return false
  const refuse = (message: string, path: string): never => {
    throw new DomainError('conflict', message, [{ path, message }])
  }
  if (!input.mayManage) refuse(PARTNER_WORDS.portalOffNoRight(party.name), 'portal/offNoRight')
  if (!input.reopen && before.exists) {
    const back = comesBack(await peopleOf(tx, party.id, now))
    if (back > 0) refuse(PARTNER_WORDS.portalOffPeople(party.name, back), 'portal/off')
  }
  if (before.exists) await tx.portalSettings.update({ where: { id: party.id }, data: { portalOn: true, version: { increment: 1 } }, select: { id: true } })
  // One row per party, its id the party's (B-W2b-152).
  else await tx.portalSettings.create({ data: { id: party.id, partyId: party.id, portalOn: true, createdAt: now, createdById: input.actorId }, select: { id: true } })
  audit({ recordType: 'PortalSettings', recordId: party.id, companyId: party.companyId, before: before.exists ? { portalOn: false } : null, after: { portalOn: true, for: input.why } })
  emit({ type: 'partner_portal.settings_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, fields: ['portalOn'], ...settingsEventFields({ ...before, portalOn: true }) } })
  return true
}
