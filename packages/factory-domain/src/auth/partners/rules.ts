import { saidAlways, said, inWords, type Issue } from '../../core/errors'
import type { Permission } from '../../core/permissions'
import { FACTORY_PERMISSIONS } from '../permissions/catalogue'
import { PARTNER_ROLE_TEMPLATES, partnerTemplateOf } from '../roles/templates'
import type { PartnerRoleTemplate } from '../roles/partner-templates'
import { CAPABILITIES, CAPABILITY_ROLE_KEYS, capabilityOfKey, sortedCapabilities, type Capability, type PartnerKind } from './kinds'
import { NEVER_PREVIEWED } from '../../brand-book/permissions' // owr- (base settle 5)

/**
 * Partner people within the factory's limits (B-W2b-162; PLT-006, PLT-021, PLT-022, SAL-060, SCM-092). Pure: the API
 * reads the party, its PortalSettings and its people, and asks here.
 *
 *   a choice      ONE main role of the person's kind (a partner template) and the capabilities it allows (COL-062), an
 *                 end of access (PLT-022: always for a GUEST, in the future);
 *   the limits    PortalSettings.allowedRoleKeys (empty: every role of the kind) and maxUsers (null: no limit), counted
 *                 over the people who hold a seat: ACTIVE, SUSPENDED, or INVITED with an open invitation;
 *   who chooses   the office within these limits; the partner's own admin also only for colleagues of its kind and no
 *                 later end of access than its own (a colleague never outlives the admin who invited them).
 * The invitation carries the choice as role keys (main + `partner-<capability>`); the first sign-in gives those roles
 * (B-W2b-159).
 */

export const PARTNER_PEOPLE = Object.freeze({
  /** An invitation to the portal works this long (design admin.users invite: "The invite works for 7 days"). */
  invitationTtlMs: 7 * 24 * 60 * 60_000,
  /** "Access ends soon": the notice goes this long before an end of access (PLT-022). */
  accessEndingNoticeMs: 7 * 24 * 60 * 60_000,
  /** An office preview of a portal lasts at most this long (a support look, not a working session). */
  previewMs: 60 * 60_000,
})

/** The main roles a person of this kind may hold (the capabilities are given beside them). */
export const mainTemplatesOf = (kind: PartnerKind): readonly PartnerRoleTemplate[] => PARTNER_ROLE_TEMPLATES.filter((template) => template.kind === kind)

/** The main roles a party's portal offers for this kind: its allowed list (empty: all of the kind). */
export function offeredTemplates(kind: PartnerKind, allowedRoleKeys: readonly string[]): readonly PartnerRoleTemplate[] {
  const all = mainTemplatesOf(kind)
  return allowedRoleKeys.length === 0 ? all : all.filter((template) => allowedRoleKeys.includes(template.key))
}

/** The role keys of a choice, as the invitation stores them: the main role first, then the capabilities in order. */
export const roleKeysOf = (roleKey: string, capabilities: readonly Capability[]): string[] => [roleKey, ...sortedCapabilities(capabilities).map((capability) => CAPABILITY_ROLE_KEYS[capability])]

/** Role keys read back: the main role (the first key of a main template), the capabilities, the keys that are neither. */
export function splitRoleKeys(keys: readonly string[]): { readonly roleKey: string | null; readonly capabilities: Capability[]; readonly unknown: string[] } {
  let roleKey: string | null = null
  const capabilities: Capability[] = []
  const unknown: string[] = []
  for (const key of keys) {
    const capability = capabilityOfKey(key)
    if (capability) capabilities.push(capability)
    else if (roleKey === null && partnerTemplateOf(key)?.kind) roleKey = key
    else unknown.push(key)
  }
  return { roleKey, capabilities: sortedCapabilities(capabilities), unknown }
}

export interface AccessChoice {
  readonly kind: PartnerKind
  readonly roleKey: string
  readonly capabilities: readonly Capability[]
  /** The end of access (PLT-022); null: none. */
  readonly accessUntil: Date | null
}

export interface PortalLimits {
  readonly maxUsers: number | null
  readonly allowedRoleKeys: readonly string[]
}

/** What is wrong with a choice (paths name the body fields). */
export function choiceProblems(choice: AccessChoice, limits: PortalLimits, now: Date): Issue[] {
  const issues: Issue[] = []
  const template = partnerTemplateOf(choice.roleKey)
  if (!template || template.kind !== choice.kind) {
    issues.push({ path: 'roleKey', ...inWords(`Choose one of the roles of the ${KIND_WORDS[choice.kind]} portal: ${mainTemplatesOf(choice.kind).map((entry) => entry.name).join(', ')}.`, 'Serve uno dei ruoli di questo portale.') })
  } else if (limits.allowedRoleKeys.length > 0 && !limits.allowedRoleKeys.includes(choice.roleKey)) {
    issues.push({ path: 'roleKey', ...inWords(`This organisation's portal offers only: ${offeredTemplates(choice.kind, limits.allowedRoleKeys).map((entry) => entry.name).join(', ') || 'no role of this kind'}.`, 'Il portale di questa azienda non offre questo ruolo.') })
  }
  if (new Set(choice.capabilities).size !== choice.capabilities.length) issues.push({ path: 'capabilities', ...inWords('A capability is listed twice.', 'Lo stesso permesso c’è due volte.') })
  choice.capabilities.forEach((capability, index) => {
    if (!(CAPABILITIES as readonly string[]).includes(capability)) issues.push({ path: `capabilities/${index}`, ...inWords(`Expected one of ${CAPABILITIES.join(', ')}.`, 'Questo permesso non esiste.') })
    else if (template && !template.capabilities.allowed.includes(capability)) issues.push({ path: `capabilities/${index}`, ...inWords(`A ${template.name} cannot ${CAPABILITY_WORDS[capability]}.`, 'Questo ruolo non può avere questo permesso.') })
  })
  if (choice.accessUntil === null) {
    if (choice.kind === 'GUEST') issues.push({ path: 'accessUntil', ...inWords("An adviser's access always ends: give the date.", 'L’accesso di un consulente finisce sempre: serve il giorno.') })
  } else if (choice.accessUntil.getTime() <= now.getTime()) {
    issues.push({ path: 'accessUntil', ...inWords('The end of access must be in the future.', 'Scegli una fine dell’accesso che deve ancora venire.') })
  }
  return issues
}

/** The roles' allowed list of a party's portal settings: main templates only, each once (any kind the party may have). */
export function allowedRoleKeysProblems(keys: readonly string[]): Issue[] {
  const issues: Issue[] = []
  if (new Set(keys).size !== keys.length) issues.push({ path: 'allowedRoleKeys', ...inWords('A role is listed twice.', 'Lo stesso ruolo c’è due volte.') })
  keys.forEach((key, index) => {
    if (!partnerTemplateOf(key)?.kind) issues.push({ path: `allowedRoleKeys/${index}`, ...inWords(`${key} is not a portal role.`, `${key} non è un ruolo del portale.`) })
  })
  return issues
}

/** A person of a party who holds one of its seats (maxUsers). */
export const holdsSeat = (person: { readonly status: string; readonly invitationOpen: boolean }): boolean =>
  person.status === 'ACTIVE' || person.status === 'SUSPENDED' || (person.status === 'INVITED' && person.invitationOpen)

/** The refusal when no seat is left for one more person, or null. `taken` leaves out the person the change is for. */
export function seatProblem(limits: Pick<PortalLimits, 'maxUsers'>, taken: number, organisation: string): string | null {
  if (limits.maxUsers === null || taken < limits.maxUsers) return null
  return said(`The portal of ${organisation} holds at most ${limits.maxUsers} ${limits.maxUsers === 1 ? 'person' : 'people'}, and ${taken} ${taken === 1 ? 'is' : 'are'} invited or active. Deactivate someone first, or ask for more.`, `Il portale di ${organisation} ha posto per ${limits.maxUsers === 1 ? '1 persona' : `${limits.maxUsers} persone`}, e i posti sono pieni. Prima va tolto l’accesso a qualcuno, oppure servono più posti.`)
}

/** The access ends within the notice window (7 days) and has not ended yet. */
export function accessEndsSoon(accessUntil: Date | null, now: Date): boolean {
  if (accessUntil === null) return false
  const left = accessUntil.getTime() - now.getTime()
  return left > 0 && left <= PARTNER_PEOPLE.accessEndingNoticeMs
}

/**
 * What an office preview of a party's portal may read: the read permissions every main role of the party's kinds holds
 * (what its people could read), never a write and never money (a preview is support: prices stay on the office's own
 * screens). The authenticator gives them over the session's company and the party. owr- (base settle 5, plan.md § 3 D10): never
 * the brand's own customer book either (NEVER_PREVIEWED): the factory reads nothing of it, not even in a preview.
 */
export function previewPermissions(kinds: readonly PartnerKind[]): Permission[] {
  const names = PARTNER_ROLE_TEMPLATES.filter((template) => template.kind !== null && kinds.includes(template.kind)).flatMap((template) => template.permissions)
  return [...new Set(names)].filter((name) => FACTORY_PERMISSIONS.get(name)?.risk === 'read' && !NEVER_PREVIEWED.includes(name)).sort()
}

const KIND_WORDS: Readonly<Record<PartnerKind, string>> = { CUSTOMER: 'customer', SUPPLIER: 'supplier', SUBCONTRACTOR: 'workshop', GUEST: 'adviser' }
const CAPABILITY_WORDS: Readonly<Record<Capability, string>> = { comment: 'write messages', upload: 'send files', approve: 'approve or sign' }

/**
 * The refusals in words, said by the office and the portal alike — but officeAddress and otherOrganisation(Ended): the office's alone. The
 * portal is never refused for them (the brand wall: api platform/auth/partners/people.ts inviteInCommand).
 */
export const PARTNER_WORDS = Object.freeze({
  noKind: saidAlways('This organisation has no portal: it is neither a customer, a brand, a supplier, a workshop nor an adviser (its roles).', 'Questa azienda non ha un portale: non è cliente, marca, fornitore, laboratorio né consulente. Controlla i suoi ruoli.'),
  kindNeeded: (kinds: readonly PartnerKind[]) => said(`This organisation has more than one portal (${kinds.map((kind) => KIND_WORDS[kind]).join(', ')}): say which one the person is for.`, 'Questa azienda ha più di un portale: scegli per quale è la persona.'),
  kindDoesNotFit: (kind: PartnerKind) => said(`This organisation is not a ${KIND_WORDS[kind]} (its roles): it has no ${KIND_WORDS[kind]} portal.`, 'Questa azienda non ha un portale di questo tipo. Controlla i suoi ruoli.'),
  accountantAlone: saidAlways('This organisation is our customer or our supplier too, and its people would read what the accountant asks us. Give the access with the name of the firm: the accountant then has a firm of its own.', 'Questa azienda è anche nostra cliente o fornitrice, e le sue persone leggerebbero le domande del commercialista. Dai l’accesso scrivendo il nome dello studio: così il commercialista ha uno studio suo.'),
  accountantThere: saidAlways('The accountant asks us about our books on the record of this firm, and this person would read it. Make a second organisation for what they buy or sell, and invite them there.', 'Su questa azienda il commercialista ci fa le sue domande sui conti, e questa persona le leggerebbe. Crea una seconda azienda per ciò che compra o vende, e invita lì la persona.'),
  blocked: saidAlways('This organisation is blocked or archived: unblock it before its people get access.', 'Questa azienda è bloccata o archiviata: prima sbloccala, poi le sue persone possono entrare.'),
  officeAddress: saidAlways('This address belongs to a person of the Office. A portal account is a different address.', 'Questo indirizzo è di una persona dell’ufficio. Per il portale serve un altro indirizzo.'),
  /** Their login there was taken away already; the address stays with what they did there. */
  otherOrganisationEnded: saidAlways('This address was the login of a person of another organisation, whose login was taken away. One address is one account: use another address.', 'Con questo indirizzo entrava una persona di un’altra azienda, e il suo accesso è stato tolto. Un indirizzo vale per un accesso solo: ne serve un altro.'),
  otherOrganisation: saidAlways('This address belongs to a person of another organisation: one address is one account. Deactivate that one first, or use another address.', 'Questo indirizzo è di una persona di un’altra azienda: un indirizzo vale per un accesso solo. Prima togli quell’accesso, oppure usa un altro indirizzo.'),
  alreadyIn: saidAlways('This person already has access to the portal (or is suspended): change their role instead.', 'Questa persona ha già l’accesso al portale, o è sospesa: si cambia il suo ruolo.'),
  rolesNotReady: saidAlways('The portal roles are not set up in this tenant yet: an administrator brings the role templates up to date (Admin › Roles).', 'I ruoli del portale non sono ancora pronti: un amministratore li aggiorna in Sistema › Ruoli e permessi.'),
  ownAccess: saidAlways('You cannot change your own access; ask another admin of your organisation, or the factory.', 'Il vostro accesso non lo potete cambiare voi: chiedete a un altro amministratore della vostra azienda, oppure a noi.'),
  notInvited: saidAlways('This person has no open invitation.', 'Questa persona non ha un invito aperto.'),
  stillInvited: saidAlways('This person was invited already, and their link still works: send it again, or take it back and invite them anew.', 'Questa persona è già stata invitata e il suo link vale ancora: si può mandare di nuovo, oppure ritirare e invitare da capo.'),
  portalOffPeople: (organisation: string, people: number) =>
    said(`The portal of ${organisation} is switched off. An invitation switches it on again for everybody there: ${people} ${people === 1 ? 'person comes' : 'people come'} back too.`, `Il portale di ${organisation} è spento. Un invito lo accende di nuovo per tutti: ${people === 1 ? 'torna anche 1 persona' : `tornano anche ${people} persone`}.`),
  portalOffNoRight: (organisation: string) => said(`The portal of ${organisation} is switched off, and you may not switch it on: ask someone who may.`, `Il portale di ${organisation} è spento, e tu non puoi accenderlo: chiedi a chi può.`),
  noPortalCompany: saidAlways('Say which company this portal is for: the organisation works with every company of the factory.', 'Scegli per quale società è questo portale: l’azienda lavora con tutte le società della fabbrica.'),
  wrongCompany: saidAlways('This organisation belongs to another company: its portal is that company\'s.', 'Questa azienda è di un’altra società: il suo portale è di quella società.'),
})
